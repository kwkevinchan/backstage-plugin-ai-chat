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

import type { LoggerService } from '@backstage/backend-plugin-api';
import type { JsonObject, ToolOutput } from '@kwkevinchan/ai-chat-harness';
import type { McpServerConfig } from '../../config/mcp';
import { toolError } from '../tools/toolGuard';
import {
  credentialHashOf,
  hasCredentialExtras,
  hasUsablePersonalCredentials,
  type McpCredentialExtras,
} from './mcpCredentials';
import { McpEndpoint, type ListToolsResult } from './McpEndpoint';
import {
  emptyMcpToolHistory,
  type McpToolHistory,
  type McpToolIntegrityEvent,
} from './mcpToolIntegrity';

/** Default maximum number of per-user connections one server keeps. */
export const MAX_ENDPOINTS = 32;
/** Users whose tool baselines a personal server keeps. */
export const MAX_TOOL_HISTORIES = 1000;
/** Default idle duration (ms) before an unused per-user connection is closed. */
export const ENDPOINT_IDLE_MS = 15 * 60_000;

export type McpServerConnectionOptions = {
  /** Maximum number of pooled connections kept for this server. Default `MAX_ENDPOINTS` (32). */
  maxEndpoints?: number;
  /** Idle duration (ms) before an unused per-user connection is closed. Default `ENDPOINT_IDLE_MS` (15 min). */
  endpointIdleMs?: number;
  /**
   * When true, the server operates in strict personal (fail-closed) mode:
   * - `start()` does not pre-connect a shared endpoint.
   * - Missing or empty per-user credentials fail closed and never fall back
   *   to shared static `headers` or `env`.
   * - Connections are isolated per `userRef`.
   */
  personal?: boolean;
  /**
   * Optional reactive HTTP 401 refresh hook for per-user OAuth connections.
   */
  onUnauthorized?: (
    userRef: string,
    failedAccessToken: string | undefined,
  ) => Promise<McpCredentialExtras | undefined>;
};

type EndpointEntry = {
  endpoint: McpEndpoint;
  lastUsed: number;
  busy: number;
  /** Resolves once any replaced prior endpoint has finished closing. */
  ready?: Promise<void>;
};

/**
 * The pooled connections to one configured MCP server. Per-user credentials
 * are keyed by `userRef` so rotating tokens reuse the user's slot (dynamically
 * updating headers on Streamable HTTP, or cleanly closing and reopening on
 * Stdio/SSE) instead of creating unbounded connections.
 */
export class McpServerConnection {
  private readonly endpoints = new Map<string, EndpointEntry>();
  /**
   * The tool baselines, kept while the process lives: one for a shared server,
   * one for each user of a personal server, whose tool lists can differ.
   */
  private readonly histories = new Map<string, McpToolHistory>();
  private readonly maxEndpoints: number;
  private readonly endpointIdleMs: number;
  private readonly personal: boolean;
  private readonly onUnauthorized:
    | ((
        userRef: string,
        failedAccessToken: string | undefined,
      ) => Promise<McpCredentialExtras | undefined>)
    | undefined;
  private closed = false;

  constructor(
    readonly server: McpServerConfig,
    private readonly logger: LoggerService,
    private readonly now: () => number,
    private readonly listCacheMs: number,
    private readonly onIntegrity: (
      event: McpToolIntegrityEvent,
    ) => void = () => {},
    options: McpServerConnectionOptions = {},
  ) {
    this.maxEndpoints = Math.max(1, options.maxEndpoints ?? MAX_ENDPOINTS);
    this.endpointIdleMs = Math.max(
      0,
      options.endpointIdleMs ?? ENDPOINT_IDLE_MS,
    );
    this.personal = options.personal ?? false;
    this.onUnauthorized = options.onUnauthorized;
  }

  /** Connects the shared credential in the background. Skipped in personal mode. */
  start(): void {
    if (this.personal) return;
    this.entryFor('', undefined, undefined).endpoint.start();
  }

  async close(): Promise<void> {
    this.closed = true;
    const entries = [...this.endpoints.values()];
    this.endpoints.clear();
    await Promise.all(entries.map(entry => entry.endpoint.close()));
  }

  /** Closes and removes the pooled connection for one user, if present. */
  async closeForUser(userRef: string): Promise<void> {
    if (!userRef) return;
    const entry = this.endpoints.get(userRef);
    if (!entry) return;
    this.endpoints.delete(userRef);
    await entry.endpoint.close();
  }

  listTools(
    extras: McpCredentialExtras | undefined,
    signal?: AbortSignal,
    userRef?: string,
  ): Promise<ListToolsResult> {
    if (this.closed) return Promise.resolve({ ok: false });
    if (this.isMissingPersonalCredentials(extras, userRef)) {
      return Promise.resolve({ ok: false, authRequired: true });
    }
    return this.using(extras, userRef, endpoint => endpoint.listTools(signal));
  }

  callTool(
    name: string,
    input: JsonObject,
    extras: McpCredentialExtras | undefined,
    signal: AbortSignal,
    userRef?: string,
  ): Promise<ToolOutput> {
    if (this.closed) {
      return Promise.resolve(
        toolError(`The MCP server ${this.server.id} is not available.`),
      );
    }
    if (this.isMissingPersonalCredentials(extras, userRef)) {
      return Promise.resolve(
        toolError(
          `Authentication is required for MCP server ${this.server.id}.`,
        ),
      );
    }
    return this.using(extras, userRef, endpoint =>
      endpoint.callTool(name, input, signal),
    );
  }

  private isMissingPersonalCredentials(
    extras: McpCredentialExtras | undefined,
    userRef: string | undefined,
  ): boolean {
    if (!this.personal) return false;
    if (!userRef) return true;
    return !hasUsablePersonalCredentials(this.server, extras);
  }

  /**
   * Runs `use` on the connection for `(userRef, extras)`, and keeps it from
   * being closed for idleness or LRU eviction while `use` is running.
   */
  private async using<T>(
    extras: McpCredentialExtras | undefined,
    userRef: string | undefined,
    use: (endpoint: McpEndpoint) => Promise<T>,
  ): Promise<T> {
    const key = this.slotKeyFor(extras, userRef);
    const entry = this.entryFor(key, extras, userRef);
    entry.busy += 1;
    try {
      if (entry.ready) {
        await entry.ready;
      }
      return await use(entry.endpoint);
    } finally {
      entry.busy -= 1;
      entry.lastUsed = this.now();
    }
  }

  private slotKeyFor(
    extras: McpCredentialExtras | undefined,
    userRef: string | undefined,
  ): string {
    if (this.personal) {
      return userRef!;
    }
    if (!hasCredentialExtras(extras)) {
      return '';
    }
    return userRef && userRef.length > 0 ? userRef : credentialHashOf(extras);
  }

  private entryFor(
    key: string,
    extras: McpCredentialExtras | undefined,
    userRef: string | undefined,
  ): EndpointEntry {
    this.evict(key);
    let entry = this.endpoints.get(key);
    if (entry) {
      if (entry.endpoint.needsReconnectFor(extras)) {
        const previous = entry;
        const closePrevious = previous.endpoint.close().catch(() => {});
        const replacement = this.createEndpoint(extras, userRef);
        entry = {
          endpoint: replacement,
          lastUsed: this.now(),
          busy: 0,
          ready: closePrevious,
        };
        this.endpoints.set(key, entry);
      } else {
        entry.endpoint.updateExtras(extras);
      }
    } else {
      entry = {
        endpoint: this.createEndpoint(extras, userRef),
        lastUsed: this.now(),
        busy: 0,
      };
      this.endpoints.set(key, entry);
    }
    entry.lastUsed = this.now();
    return entry;
  }

  private createEndpoint(
    extras: McpCredentialExtras | undefined,
    userRef: string | undefined,
  ): McpEndpoint {
    const refreshHook =
      userRef && this.onUnauthorized
        ? (failedAuthorization: string | undefined) => {
            const match = failedAuthorization?.match(/^Bearer\s+(.+)$/i);
            return this.onUnauthorized!(userRef, match?.[1]);
          }
        : undefined;
    return new McpEndpoint(
      this.server,
      extras,
      this.logger,
      this.now,
      this.listCacheMs,
      () => this.closed,
      this.onIntegrity,
      refreshHook,
      this.historyFor(userRef),
    );
  }

  private historyFor(userRef: string | undefined): McpToolHistory {
    const key = this.personal ? userRef! : '';
    const history = this.histories.get(key) ?? emptyMcpToolHistory();
    // Back to the end of the map: the first key is the least recently used.
    this.histories.delete(key);
    this.histories.set(key, history);
    if (this.histories.size > MAX_TOOL_HISTORIES) {
      this.histories.delete(this.histories.keys().next().value!);
    }
    return history;
  }

  /**
   * Closes per-user connections that sat idle past `endpointIdleMs`, and the
   * least recently used ones when the pool would exceed `maxEndpoints`. The
   * shared connection (key `''`), the requested key, and busy entries stay.
   */
  private evict(keep: string): void {
    const now = this.now();
    const candidates = [...this.endpoints.entries()]
      .filter(([key, entry]) => key !== '' && key !== keep && entry.busy === 0)
      .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    const drop = new Set<string>();
    for (const [key, entry] of candidates) {
      if (now - entry.lastUsed >= this.endpointIdleMs) drop.add(key);
    }
    const limit = this.endpoints.has(keep)
      ? this.maxEndpoints
      : this.maxEndpoints - 1;
    let size = this.endpoints.size - drop.size;
    for (const [key] of candidates) {
      if (size <= limit) break;
      if (drop.has(key)) continue;
      drop.add(key);
      size -= 1;
    }
    for (const key of drop) {
      const entry = this.endpoints.get(key);
      this.endpoints.delete(key);
      void entry?.endpoint.close().catch(() => {});
    }
  }
}
