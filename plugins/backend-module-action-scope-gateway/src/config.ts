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

import type { Config } from '@backstage/config';

/**
 * Scope category derived from a Backstage action's declared attributes.
 *
 * @public
 */
export type ActionScopeCategory = 'read' | 'write' | 'destructive';

/**
 * Mapping from action attribute category to allowed OAuth2 scope names.
 *
 * @public
 */
export interface ActionScopeMapping {
  read: string[];
  write: string[];
  destructive: string[];
}

/**
 * Resolved configuration of the action scope gateway.
 *
 * @public
 */
export interface ActionScopeGatewayConfig {
  enabled: boolean;
  enforceDelegatedScope: boolean;
  mcpPathPrefix: string;
  actionCacheTtlMs: number;
  scopes: ActionScopeMapping;
  /** Optional per-action scope overrides keyed by full action id (`<pluginId>:<name>`). */
  actionScopes?: Record<string, string[]>;
  /** Full action ids denied on MCP `tools/call` requests (regardless of token scope). */
  mcpDeniedActions: string[];
  /**
   * Full action ids denied on MCP `tools/call` requests of delegated and
   * scoped tokens only. An interactive token is not affected.
   */
  delegatedMcpDeniedActions?: string[];
  pluginSources: string[];
}

/**
 * Default mapping from Backstage action attribute category to OAuth2 scopes.
 *
 * @public
 */
export const DEFAULT_ACTION_SCOPES: ActionScopeMapping = {
  read: ['backstage-actions:read'],
  write: ['backstage-actions:write'],
  destructive: ['backstage-actions:destructive'],
};

/**
 * Actions blocked on MCP `tools/call` by default (still callable via direct
 * invoke when the caller holds the required scope).
 *
 * @public
 */
export const DEFAULT_MCP_DENIED_ACTIONS: readonly string[] = [
  'ai-chat:deliver-delegation-result',
  'ai-chat:memory.save',
  'ai-chat:memory.update',
  'ai-chat:memory.delete',
];

/**
 * Actions blocked on MCP `tools/call` by default for delegated and scoped
 * tokens, such as those of a delegation sandbox: the actions on AI chat
 * conversations.
 *
 * @public
 */
export const DEFAULT_DELEGATED_MCP_DENIED_ACTIONS: readonly string[] = [
  'ai-chat:list-sessions',
  'ai-chat:get-session',
  'ai-chat:ask-session',
  'ai-chat:get-run',
  'ai-chat:cancel-run',
];

const DEFAULT_MCP_PATH_PREFIX = '/api/mcp-actions';
const DEFAULT_ACTION_CACHE_TTL_MS = 30_000;

function readScopeList(
  config: Config,
  key: string,
  fallback: string[],
): string[] {
  if (!config.has(key)) {
    return [...fallback];
  }
  const raw = config.get(key);
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed ? [trimmed] : [];
  }
  if (Array.isArray(raw)) {
    return raw
      .filter((v): v is string => typeof v === 'string')
      .map(v => v.trim())
      .filter(Boolean);
  }
  throw new Error(`Invalid ${key}: expected a string or array of strings`);
}

function readActionScopes(config: Config): Record<string, string[]> {
  const section = config.getOptionalConfig('actionScopeGateway.actionScopes');
  if (!section) {
    return {};
  }
  const result: Record<string, string[]> = {};
  for (const actionId of section.keys()) {
    const trimmedId = actionId.trim();
    if (!trimmedId) continue;
    const raw = section.get(actionId);
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      result[trimmedId] = trimmed ? [trimmed] : [];
    } else if (Array.isArray(raw)) {
      result[trimmedId] = raw
        .filter((v): v is string => typeof v === 'string')
        .map(v => v.trim())
        .filter(Boolean);
    } else {
      throw new Error(
        `Invalid actionScopeGateway.actionScopes.${actionId}: expected a string or array of strings`,
      );
    }
  }
  return result;
}

/**
 * Reads {@link ActionScopeGatewayConfig} from Backstage root config.
 *
 * @public
 */
export function readActionScopeGatewayConfig(
  config: Config,
): ActionScopeGatewayConfig {
  const enabled =
    config.getOptionalBoolean('actionScopeGateway.enabled') ?? true;
  const enforceDelegatedScope =
    config.getOptionalBoolean('actionScopeGateway.enforceDelegatedScope') ??
    false;

  const rawPrefix =
    config.getOptionalString('actionScopeGateway.mcpPathPrefix')?.trim() ||
    DEFAULT_MCP_PATH_PREFIX;
  const mcpPathPrefix =
    rawPrefix.replace(/\/+$/, '') || DEFAULT_MCP_PATH_PREFIX;

  const actionCacheTtlMs =
    config.getOptionalNumber('actionScopeGateway.actionCacheTtlMs') ??
    DEFAULT_ACTION_CACHE_TTL_MS;
  if (!Number.isFinite(actionCacheTtlMs) || actionCacheTtlMs < 0) {
    throw new Error(
      `Invalid actionScopeGateway.actionCacheTtlMs: expected a non-negative number`,
    );
  }

  const pluginSources =
    config.getOptionalStringArray('backend.actions.pluginSources') ?? [];

  const mcpDeniedActions = config.has('actionScopeGateway.mcpDeniedActions')
    ? readScopeList(config, 'actionScopeGateway.mcpDeniedActions', [])
    : [...DEFAULT_MCP_DENIED_ACTIONS];

  const delegatedMcpDeniedActions = config.has(
    'actionScopeGateway.delegatedMcpDeniedActions',
  )
    ? readScopeList(config, 'actionScopeGateway.delegatedMcpDeniedActions', [])
    : [...DEFAULT_DELEGATED_MCP_DENIED_ACTIONS];

  return {
    enabled,
    enforceDelegatedScope,
    mcpPathPrefix,
    actionCacheTtlMs,
    scopes: {
      read: readScopeList(
        config,
        'actionScopeGateway.scopes.read',
        DEFAULT_ACTION_SCOPES.read,
      ),
      write: readScopeList(
        config,
        'actionScopeGateway.scopes.write',
        DEFAULT_ACTION_SCOPES.write,
      ),
      destructive: readScopeList(
        config,
        'actionScopeGateway.scopes.destructive',
        DEFAULT_ACTION_SCOPES.destructive,
      ),
    },
    actionScopes: readActionScopes(config),
    mcpDeniedActions,
    delegatedMcpDeniedActions,
    pluginSources,
  };
}
