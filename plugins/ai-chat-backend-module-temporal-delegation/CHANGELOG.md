# @kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation

## 0.2.1

### Patch Changes

- b208409: The approval of a delegation step shows the input of a workflow step and says when the agent added the step. The decision sends back `inputHash`, so that a workflow that supports it rejects a decision for other input.
- Updated dependencies [f610514]
- Updated dependencies [b208409]
- Updated dependencies [f610514]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.7.1

## 0.2.0

### Minor Changes

- e6a53f7: Show on the delegation card that a child workflow waits for approval. When a running delegation has a pending child workflow whose search attribute `ApprovalPending` is true, the card says **Waiting for approval** and links to that child workflow. The workflows and the worker do not change.

### Patch Changes

- Updated dependencies [e6a53f7]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.7.0

## 0.1.1

### Patch Changes

- Updated dependencies [711607c]
- Updated dependencies [3f5a2a3]
- Updated dependencies [1b0db29]
- Updated dependencies [ce90545]
- Updated dependencies [b520462]
- Updated dependencies [546b08e]
- Updated dependencies [3f3cdf9]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.6.0

## 0.1.0

### Minor Changes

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

### Patch Changes

- b9f3ad8: Mark `aiChat.delegation.temporal.apiKey` as `@visibility secret` so Backstage treats the Temporal API key as a secret and redacts it from logs.
- Updated dependencies [4c6dbe7]
- Updated dependencies [c3224fd]
- Updated dependencies [59dcc4a]
- Updated dependencies [def1208]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.5.0
