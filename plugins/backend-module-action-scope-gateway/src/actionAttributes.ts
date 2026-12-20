/*
 * Copyright 2026 The backstage-plugin-ai-chat Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { DiscoveryService } from '@backstage/backend-plugin-api';
import type { ActionScopeCategory } from './config';

/**
 * Attributes declared by a Backstage action in the Actions Registry.
 *
 * @public
 */
export interface DeclaredActionAttributes {
  readOnly?: boolean;
  destructive?: boolean;
  idempotent?: boolean;
}

/**
 * Classifies a Backstage action's attributes into `'read'`, `'write'`, or
 * `'destructive'`.
 *
 * Matches Backstage's Actions Registry defaults: `readOnly` defaults to
 * `false`, and an omitted `destructive` flag defaults to `!readOnly` (`true`
 * for non-read-only actions).
 *
 * @public
 */
export function classifyActionAttributes(
  attributes?: DeclaredActionAttributes,
): ActionScopeCategory {
  const readOnly = attributes?.readOnly === true;
  const destructive =
    attributes?.destructive !== undefined
      ? attributes.destructive === true
      : !readOnly;
  if (destructive) {
    return 'destructive';
  }
  if (readOnly) {
    return 'read';
  }
  return 'write';
}

export interface ActionMetadataEntry {
  id: string;
  name: string;
  attributes?: DeclaredActionAttributes;
}

/**
 * Result of resolving declared action attributes for an invoke or MCP tool call.
 *
 * @public
 */
export type ActionLookupResult =
  | { status: 'found'; actionId: string; attributes?: DeclaredActionAttributes }
  | { status: 'not-found' }
  | { status: 'unauthenticated' }
  | { status: 'error'; message: string };

/**
 * Resolves declared action attributes for an invoke API or MCP `tools/call`
 * target.
 *
 * @public
 */
export interface ActionAttributesResolver {
  resolveInvokeAction(params: {
    pluginId: string;
    actionId: string;
    authorizationHeader: string;
  }): Promise<ActionLookupResult>;

  resolveMcpTool(params: {
    toolName: string;
    authorizationHeader: string;
  }): Promise<ActionLookupResult>;
}

interface CacheEntry {
  expiresAt: number;
  byId: Map<string, ActionMetadataEntry>;
  byName: Map<string, ActionMetadataEntry>;
}

function parseActionsResponse(body: unknown): ActionMetadataEntry[] {
  if (!body || typeof body !== 'object') return [];
  const actions = (body as { actions?: unknown }).actions;
  if (!Array.isArray(actions)) return [];
  const entries: ActionMetadataEntry[] = [];
  for (const raw of actions) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    if (typeof rec.id !== 'string' || !rec.id) continue;
    const name = typeof rec.name === 'string' ? rec.name : rec.id;
    const attrs =
      rec.attributes && typeof rec.attributes === 'object'
        ? (rec.attributes as DeclaredActionAttributes)
        : undefined;
    entries.push({ id: rec.id, name, attributes: attrs });
  }
  return entries;
}

/**
 * Default {@link ActionAttributesResolver} that resolves each plugin's base
 * URL through Backstage's `DiscoveryService`, fetches action metadata from
 * `<pluginBaseUrl>/.backstage/actions/v1/actions`, and caches results for
 * `cacheTtlMs`.
 */
export class HttpActionAttributesResolver implements ActionAttributesResolver {
  readonly #discovery: DiscoveryService;
  readonly #cacheTtlMs: number;
  readonly #pluginSources: string[];
  readonly #fetchImpl: typeof fetch;
  readonly #cache = new Map<string, CacheEntry>();

  constructor(options: {
    discovery: DiscoveryService;
    cacheTtlMs: number;
    pluginSources: string[];
    fetchImpl?: typeof fetch;
  }) {
    this.#discovery = options.discovery;
    this.#cacheTtlMs = options.cacheTtlMs;
    this.#pluginSources = options.pluginSources;
    this.#fetchImpl = options.fetchImpl ?? fetch;
  }

  async resolveInvokeAction(params: {
    pluginId: string;
    actionId: string;
    authorizationHeader: string;
  }): Promise<ActionLookupResult> {
    const first = await this.#loadPluginActions(
      params.pluginId,
      params.authorizationHeader,
      false,
    );
    if (first.status !== 'ok') return first;
    const match = first.entry.byId.get(params.actionId);
    if (match) {
      return {
        status: 'found',
        actionId: match.id,
        attributes: match.attributes,
      };
    }

    // Refresh once on cache miss in case the action was registered recently.
    if (first.fromCache) {
      const refreshed = await this.#loadPluginActions(
        params.pluginId,
        params.authorizationHeader,
        true,
      );
      if (refreshed.status !== 'ok') return refreshed;
      const refreshedMatch = refreshed.entry.byId.get(params.actionId);
      if (refreshedMatch) {
        return {
          status: 'found',
          actionId: refreshedMatch.id,
          attributes: refreshedMatch.attributes,
        };
      }
    }

    return { status: 'not-found' };
  }

  async resolveMcpTool(params: {
    toolName: string;
    authorizationHeader: string;
  }): Promise<ActionLookupResult> {
    const toolName = params.toolName.trim();
    if (!toolName) {
      return { status: 'not-found' };
    }

    // Standard mcp-actions namespaced tool format: `<pluginId>.<actionName>`
    // (or direct action id `<pluginId>:<actionName>`).
    const dotIndex = toolName.indexOf('.');
    const colonIndex = toolName.indexOf(':');
    if (dotIndex > 0) {
      const pluginId = toolName.slice(0, dotIndex);
      const actionName = toolName.slice(dotIndex + 1);
      const actionId = `${pluginId}:${actionName}`;
      const found = await this.resolveInvokeAction({
        pluginId,
        actionId,
        authorizationHeader: params.authorizationHeader,
      });
      if (found.status !== 'not-found') {
        return found;
      }
    } else if (colonIndex > 0) {
      const pluginId = toolName.slice(0, colonIndex);
      const found = await this.resolveInvokeAction({
        pluginId,
        actionId: toolName,
        authorizationHeader: params.authorizationHeader,
      });
      if (found.status !== 'not-found') {
        return found;
      }
    }

    // Fallback for unnamespaced MCP tool names: search configured pluginSources.
    for (const pluginId of this.#pluginSources) {
      const loaded = await this.#loadPluginActions(
        pluginId,
        params.authorizationHeader,
        false,
      );
      if (loaded.status === 'unauthenticated') {
        return loaded;
      }
      if (loaded.status !== 'ok') {
        continue;
      }
      const match =
        loaded.entry.byId.get(toolName) ?? loaded.entry.byName.get(toolName);
      if (match) {
        return {
          status: 'found',
          actionId: match.id,
          attributes: match.attributes,
        };
      }
    }

    return { status: 'not-found' };
  }

  async #loadPluginActions(
    pluginId: string,
    authorizationHeader: string,
    forceRefresh: boolean,
  ): Promise<
    | { status: 'ok'; entry: CacheEntry; fromCache: boolean }
    | { status: 'not-found' }
    | { status: 'unauthenticated' }
    | { status: 'error'; message: string }
  > {
    let pluginBaseUrl: string;
    try {
      pluginBaseUrl = (await this.#discovery.getBaseUrl(pluginId)).replace(
        /\/+$/,
        '',
      );
    } catch (err) {
      return {
        status: 'error',
        message: `Failed to resolve discovery URL for plugin ${pluginId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      };
    }

    const cacheKey = `${pluginBaseUrl}|${pluginId}`;
    const now = Date.now();
    if (!forceRefresh && this.#cacheTtlMs > 0) {
      const cached = this.#cache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        return { status: 'ok', entry: cached, fromCache: true };
      }
    }

    const url = `${pluginBaseUrl}/.backstage/actions/v1/actions`;
    let res: Response;
    try {
      res = await this.#fetchImpl(url, {
        method: 'GET',
        headers: {
          Authorization: authorizationHeader,
          Accept: 'application/json',
        },
      });
    } catch (err) {
      return {
        status: 'error',
        message: `Failed to fetch action metadata from ${pluginId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      };
    }

    if (res.status === 401) {
      return { status: 'unauthenticated' };
    }
    if (res.status === 404) {
      return { status: 'not-found' };
    }
    if (!res.ok) {
      return {
        status: 'error',
        message: `Plugin ${pluginId} actions metadata endpoint returned HTTP ${res.status}`,
      };
    }

    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return {
        status: 'error',
        message: `Plugin ${pluginId} actions metadata endpoint returned non-JSON response`,
      };
    }

    const entries = parseActionsResponse(body);
    const byId = new Map<string, ActionMetadataEntry>();
    const byName = new Map<string, ActionMetadataEntry>();
    for (const item of entries) {
      byId.set(item.id, item);
      byName.set(item.name, item);
    }
    const cacheEntry: CacheEntry = {
      expiresAt: now + this.#cacheTtlMs,
      byId,
      byName,
    };
    if (this.#cacheTtlMs > 0) {
      this.#cache.set(cacheKey, cacheEntry);
    }
    return { status: 'ok', entry: cacheEntry, fromCache: false };
  }
}
