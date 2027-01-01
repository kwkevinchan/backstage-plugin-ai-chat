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

export interface Config {
  /**
   * Configuration for the root HTTP router action scope gateway that enforces
   * OAuth2 scopes carried on delegated Backstage user tokens across both MCP
   * actions and direct Backstage actions invoke APIs (v1 and v2).
   */
  actionScopeGateway?: {
    /**
     * Enable scope enforcement in the root HTTP router gateway.
     * Defaults to `true` when the gateway service factory is installed.
     */
    enabled?: boolean;
    /**
     * When `true`, delegated user tokens (`delegated: true`) that carry no
     * `scope` claim are rejected with HTTP 403. Defaults to `false` (logs a
     * warning and allows the request so existing token-exchange flows continue
     * working until scopes are enabled).
     */
    enforceDelegatedScope?: boolean;
    /**
     * Path prefix where `@backstage/plugin-mcp-actions-backend` is mounted.
     * Defaults to `'/api/mcp-actions'`.
     */
    mcpPathPrefix?: string;
    /**
     * Cache TTL in milliseconds for action attribute metadata retrieved from
     * plugin `/.backstage/actions/v1/actions` endpoints. Defaults to `30000`.
     */
    actionCacheTtlMs?: number;
    /**
     * Mapping from Backstage action attribute category to required OAuth2
     * scope(s) in the token's `scope` claim.
     *
     * Backstage actions that do not explicitly set `destructive` default to
     * `destructive: true` unless `readOnly: true`.
     */
    scopes?: {
      /**
       * Scope(s) allowing `readOnly: true` actions.
       * Defaults to `'backstage-actions:read'`.
       */
      read?: string | string[];
      /**
       * Scope(s) allowing non-readOnly actions with `destructive: false`.
       * Defaults to `'backstage-actions:write'`.
       */
      write?: string | string[];
      /**
       * Scope(s) allowing `destructive: true` (or undeclared `destructive`) actions.
       * Defaults to `'backstage-actions:destructive'`.
       */
      destructive?: string | string[];
    };
    /**
     * Optional per-action scope overrides keyed by full Backstage action id
     * (for example `'ai-chat:deliver-delegation-result'`). When an invoked
     * action matches an entry here, those scope(s) are checked instead of the
     * default attribute-based `scopes.{read,write,destructive}` mapping.
     */
    actionScopes?: Record<string, string | string[]>;
    /**
     * Full Backstage action ids blocked on MCP `tools/call` requests regardless
     * of caller token scopes. Defaults to `ai-chat:deliver-delegation-result`
     * and the actions that change personal memory (`ai-chat:memory.save`,
     * `ai-chat:memory.update`, `ai-chat:memory.delete`).
     */
    mcpDeniedActions?: string | string[];
    /**
     * Full Backstage action ids blocked on MCP `tools/call` requests of
     * delegated and scoped tokens only; an interactive token is not
     * affected. Defaults to the actions on AI chat conversations
     * (`ai-chat:list-sessions`, `ai-chat:get-session`, `ai-chat:ask-session`,
     * `ai-chat:get-run`, `ai-chat:cancel-run`).
     */
    delegatedMcpDeniedActions?: string | string[];
  };
}
