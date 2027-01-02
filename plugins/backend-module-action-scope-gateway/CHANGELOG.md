# @kwkevinchan/backstage-plugin-backend-module-action-scope-gateway

## 0.1.1

### Patch Changes

- 83e03cd: External callers can read personal memory but not change it by default. The
  `/memories` routes refuse changes from a delegated credential, and
  `actionScopeGateway.mcpDeniedActions` now also blocks `ai-chat:memory.save`,
  `ai-chat:memory.update` and `ai-chat:memory.delete` on MCP. A deployment that
  sets `mcpDeniedActions` itself keeps its own list.
- 0a33ab5: An MCP client can list, read and continue your own chat sessions through the
  actions `ai-chat:list-sessions`, `get-session`, `ask-session`, `get-run` and
  `cancel-run`, off until `aiChat.conversations.mcpActions.enabled` is true. A
  call that changes something waits for you in the chat page. The new
  `actionScopeGateway.delegatedMcpDeniedActions` blocks these actions for
  delegated and scoped tokens by default.

## 0.1.0

### Minor Changes

- 809ddfa: Copy the verified Keycloak `scope` claim onto Backstage user tokens issued by `keycloak-bearer` (`/refresh`), and add `@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway` to enforce OAuth2 scopes against declared action attributes (`readOnly`, `write`, `destructive`) at the Backstage root HTTP router across both direct actions invoke APIs (v1/v2) and MCP Actions (`tools/call`).
- 59dcc4a: Migrate delegated runs to external Temporal delegation workflows via the new optional `@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation` module and `aiChatDelegationExtensionPoint`:

  - Add signed `delegated: true` claim handling in `@kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider` and `principalFromRequest` handling in `ai-chat-backend` so OBO, limited-user, or ownership-missing bearer tokens are treated as delegated principals.
  - Add `actionScopeGateway.actionScopes` per-action scope overrides so read-only delegation tokens carrying `backstage-actions:deliver` can deliver finalized delegation results without receiving write scopes, and `actionScopeGateway.mcpDeniedActions` (defaulting to `['ai-chat:deliver-delegation-result']`) to block direct MCP invocation of internal delivery actions; also exclude `ai-chat:deliver-delegation-result` from `ActionsToolGateway`.
  - Add `aiChatDelegationExtensionPoint` and `DelegationWorkflowClient` in `@kwkevinchan/backstage-plugin-ai-chat-node`, implemented by `@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation` with workflow `describe()` fallback reconciliation for closed workflows lacking finalized results.
  - Replace the unpublished in-process delegation engine and async-task polling watchdog with OAuth 2.0 Authorization Code + PKCE offline refresh-token sealing (direct JWE), `TemporalWorkflow` catalog target resolution, the idempotent `ai-chat:deliver-delegation-result` Backstage Action, fallback report reconciliation on `GET /sessions/:id` (and `reconcileFallbackReports`, while read/stop routes remain non-delivering), and workflow Update routes (`approve-step`, `messages`, `stop`).
  - Require `offlineAuth.enabled` for active delegation (removing token-exchange fallback) and disable delegation when DCR/CIMD is enabled.
  - Add the `ai-chat.delegation.auto-approve` permission, `sessions.auto_approve_delegation`, and 5-condition automatic approval that returns a PKCE `authorizationUrl` directly without a confirmation card (the chat renders it as an Authorize & start button from the tool result) and starts the workflow with `approvalMode: 'auto_approved'` after OAuth callback.
  - Add `sessions.forked_copied_up_to_seq` so forked sessions isolate copied history cleanly, and verify owner identity strictly on OAuth callbacks (failing closed on missing or mismatched `sub`/`preferred_username` claims).
  - Remove unused async-task completion signal helpers (`parseAsyncTaskSignal`, `notifyAsyncTask`, `AsyncTaskSignalsProvider`, `useAsyncTaskToasts`) while keeping session-activity signals intact.
  - Update `DelegationPlanCard` and `DelegationsPanel` to display workspace selection, frozen `denyEntities`, step approval controls, follow-up message input, and optional Temporal UI workflow links, and change `SessionView` delegation polling to 5 seconds paused while `document.visibilityState === 'hidden'` (skipping `queued` and `waiting_approval`).
