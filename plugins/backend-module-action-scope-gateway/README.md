# `@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway`

[![npm version](https://img.shields.io/npm/v/@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway.svg)](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/LICENSE)

Root HTTP router scope gateway middleware for Backstage. It intercepts both direct Backstage Actions Invoke API requests (`POST /api/<pluginId>/.backstage/actions/v1|v2/actions/:actionId/invoke`) and MCP Actions tool calls (`POST /api/mcp-actions/...` JSON-RPC `tools/call`), checks the `scope` claim copied onto delegated Backstage user tokens by `@kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider`, and enforces an administrator-configured scope-to-attribute mapping before requests reach any plugin handler.

After a request passes the scope gateway, Backstage's own `PermissionPolicy` still evaluates the user principal as usual, so an agent's effective permissions are `user permissions ∩ token scopes`. Any caller presenting a scoped Backstage user token is covered, regardless of which orchestrator or MCP client initiated the request.

## Installation

```bash
yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-backend-module-action-scope-gateway
```

Register the root HTTP router service factory in `packages/backend/src/index.ts`:

```ts
backend.add(
  import('@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway'),
);
```

If your backend already registers a custom `rootHttpRouterServiceFactory({ configure })`, mount `createActionScopeGatewayMiddleware` inside your `configure` callback before `applyDefaults()` instead of replacing the service factory.

## Configuration

```yaml
actionScopeGateway:
  enabled: true
  # Default false: delegated tokens without a `scope` claim log a warning and pass through.
  # Set to true once your IdP issues scoped tokens for all delegated callers.
  enforceDelegatedScope: false
  mcpPathPrefix: /api/mcp-actions
  actionCacheTtlMs: 30000
  scopes:
    read: backstage-actions:read
    write: backstage-actions:write
    destructive: backstage-actions:destructive
  actionScopes:
    'ai-chat:deliver-delegation-result': backstage-actions:deliver
  mcpDeniedActions:
    - 'ai-chat:deliver-delegation-result'
    - 'ai-chat:memory.save'
    - 'ai-chat:memory.update'
    - 'ai-chat:memory.delete'
  delegatedMcpDeniedActions:
    - 'ai-chat:list-sessions'
    - 'ai-chat:get-session'
    - 'ai-chat:ask-session'
    - 'ai-chat:get-run'
    - 'ai-chat:cancel-run'
```

| Key                                            | Default                                                                                                            | Description                                                                                                                                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `actionScopeGateway.enabled`                   | `true`                                                                                                             | Enable scope checks in the middleware.                                                                                                                                                            |
| `actionScopeGateway.enforceDelegatedScope`     | `false`                                                                                                            | Reject `delegated: true` user tokens missing a `scope` claim with HTTP `403` (when `false`, logs a warning and allows).                                                                           |
| `actionScopeGateway.mcpPathPrefix`             | `/api/mcp-actions`                                                                                                 | Mount prefix of `@backstage/plugin-mcp-actions-backend`.                                                                                                                                          |
| `actionScopeGateway.actionCacheTtlMs`          | `30000`                                                                                                            | Cache TTL in milliseconds for action attribute lookups from `GET /api/<pluginId>/.backstage/actions/v1/actions`.                                                                                  |
| `actionScopeGateway.scopes.read`               | `backstage-actions:read`                                                                                           | Scope (or list of scopes) permitting `readOnly: true` actions.                                                                                                                                    |
| `actionScopeGateway.scopes.write`              | `backstage-actions:write`                                                                                          | Scope (or list of scopes) permitting non-`readOnly` actions with explicit `destructive: false`.                                                                                                   |
| `actionScopeGateway.scopes.destructive`        | `backstage-actions:destructive`                                                                                    | Scope (or list of scopes) permitting `destructive: true` actions (including non-`readOnly` actions that omit `destructive`).                                                                      |
| `actionScopeGateway.actionScopes`              | `{}`                                                                                                               | Per-action scope overrides keyed by full Backstage action id, checked instead of the default attribute-based scope mapping.                                                                       |
| `actionScopeGateway.mcpDeniedActions`          | `['ai-chat:deliver-delegation-result', 'ai-chat:memory.save', 'ai-chat:memory.update', 'ai-chat:memory.delete']`   | Full Backstage action ids blocked on MCP `tools/call` requests regardless of token scope (including interactive sessions).                                                                        |
| `actionScopeGateway.delegatedMcpDeniedActions` | `['ai-chat:list-sessions', 'ai-chat:get-session', 'ai-chat:ask-session', 'ai-chat:get-run', 'ai-chat:cancel-run']` | Action ids blocked on MCP `tools/call` for delegated and scoped tokens only, such as those of a delegation sandbox. An interactive token is not affected. A configured list replaces the default. |

## Important behaviors and security boundaries

- **Interactive user tokens pass through**: Backstage user tokens (`typ: vnd.backstage.user`) without `scope` and without `delegated: true` are interactive browser sessions and bypass the scope gateway untouched.
- **Default value of `destructive`**: Backstage's Actions Registry treats any non-`readOnly` action that omits `attributes.destructive` as `destructive: true`. Non-destructive write actions intended for delegated callers (such as result delivery or non-destructive updates) **must** explicitly declare `attributes: { readOnly: false, destructive: false }`; otherwise `backstage-actions:write` is not sufficient and `backstage-actions:destructive` is required.
- **MCP `isError: true` on permission denials**: When the scope gateway itself rejects an MCP `tools/call` request, it returns HTTP `403`. However, once a call passes the scope gateway and is subsequently denied inside an action by Backstage's `PermissionPolicy`, `@backstage/plugin-mcp-actions-backend` returns HTTP `200` with a JSON-RPC result containing `isError: true` rather than HTTP `403`. MCP clients, orchestrators, tests, and audit tooling must treat `isError: true` as an authorization failure.
- **Plugin-to-plugin calls do not check scope**: `@backstage/plugin-mcp-actions-backend` invokes downstream plugin actions over HTTP using an internal `vnd.backstage.plugin` service token after authenticating the user at the MCP entrypoint. The gateway only inspects `vnd.backstage.user` tokens and passes internal service-to-service tokens (`vnd.backstage.plugin` and static `externalAccess`) through untouched. Similarly, if an allowed action internally calls another Backstage plugin on behalf of the user, that internal plugin-to-plugin call runs under the user's normal Backstage permissions and is not re-checked against token scopes; the enforcement boundary of this gateway is the action entrypoint.
