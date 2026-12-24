# @kwkevinchan/backstage-plugin-ai-chat

## 0.5.0

### Minor Changes

- 82a2cd2: Add a fullscreen toggle button to the main AI Chat page (`/ai-chat`) that expands the chat layout across the viewport, widens the conversation column, supports `Escape` exit without dismissing active dialogs or drawers, and locks background page scrolling while active.
- cce1807: Show what each step runs with on the confirmation card of a delegation: the input of a `workflow` step, and the instructions, role, repository, branch and verify commands of an `agent` step. A plan with a `workflow` step is no longer approved automatically (`workflow_step_needs_confirmation`). For such a delegation the panel shows the used tokens and tool calls without the maximums, which apply to `agent` steps only.
- 4c6dbe7: Allow delegation budgets without a limit. `aiChat.delegation.maxStepsPerChain`, `aiChat.delegation.upperBound.budget.*`, and `aiChat.delegation.autoApprove.maxBudget.*` accept `unlimited`, and the step limits are no longer fixed at 10. The defaults do not change. The budget fields of `DelegationBudget`, `ChatDelegationSummary`, and `DelegationWorkflowLimits` now have the type `number | 'unlimited'`. The code agent has its own ceilings, so upgrade and configure it first.
- dddb6ad: Support forking a session up to a specific message (`upToSeq`) on `POST /sessions/:id/fork`, and add a toolbar **Fork** button and per-message **Fork from here** actions in the chat UI.
- d8bd70e: Add personal memories management panel, `/api/ai-chat/memories` client methods, and `memories.enabled` capability advertisement on `GET /api/ai-chat/input-config` so the frontend hides the entry cleanly without 404 requests when the optional memory backend module is not installed.
- 3d284f4: Add one-click copy buttons for chat messages (raw Markdown; for messages with collapsed work steps, only the final answer is copied) and fenced code blocks (plain code with language header, excluding Mermaid diagrams).
- 7b21542: Add the Retry button and `POST /sessions/{id}/runs/{runId}/retry` endpoint to re-ask the model using the same question and already-collected tool results without re-running completed tools, plus unified failure/truncation notices.
- c93d04f: Redesign the share dialog. The recipient is picked from a search menu that lists the users and groups the caller can share with, instead of a typed ref; a candidate found through another catalog kind shows that entity and the recipient. A "Share with" choice offers "Anyone signed in with the link" when the backend allows it; for that choice, "Include tool outputs" is unchecked unless the user changed it. "Copy link" is shown only while the session has a share that is not stopped, and an error is shown when the list of shares cannot be loaded. The list of shares and the "Live sharing with" banner show the display name of a named recipient with its ref, and "Anyone signed in with the link" for a signed-in share. `AiChatApi` gets `searchShareRecipients`, which calls `GET /share-recipients`.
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

- e8dba70: Keep the side panel open when pressing Escape closes the share dialog recipient menu (a second Escape closes the panel), and return focus to the recipient search box after clicking Change.
- Updated dependencies [cce1807]
- Updated dependencies [4c6dbe7]
- Updated dependencies [d8bd70e]
- Updated dependencies [c3224fd]
- Updated dependencies [7b21542]
- Updated dependencies [e40c772]
- Updated dependencies [3011658]
- Updated dependencies [c7bf8fa]
- Updated dependencies [59dcc4a]
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.5.0
  - @kwkevinchan/backstage-plugin-ai-chat-react@0.4.1

## 0.4.0

### Minor Changes

- 572a7f7: Add optional token exchange for async task dispatch. When `aiChat.tokenExchange.enabled` is on, a dispatch that carries a human-identity grant can include an encrypted orchestrator ticket. Sessions can auto-approve allowed dispatch tools, owners can start a configured task directly, and a waiting task can ask the initiator to sign in again. The switch stays off by default.

### Patch Changes

- Updated dependencies [572a7f7]
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.4.0
  - @kwkevinchan/backstage-plugin-ai-chat-react@0.4.0

## 0.3.0

### Minor Changes

- Release `0.3.0` of the Backstage AI chat plugins, harness, and external runtime modules:

  - **Collapsible `ChatPage` conversation sidebar (`@kwkevinchan/backstage-plugin-ai-chat`)**: Added a collapse/expand toggle with `localStorage` persistence on wide viewports, a compact top toolbar (`Expand` + `New chat`) when collapsed, and a `< 960px` overlay drawer that auto-closes on conversation selection, `Escape`, or backdrop click without affecting `EntityAiChatContent`.
  - **Synced active session across `ChatPage` and `AiChatPanel` (`@kwkevinchan/backstage-plugin-ai-chat`)**: Shared `activeSessionId` via `panelStore` and `sessionStorage` so switching between full-page chat and the floating side panel automatically resumes the current conversation, while `New chat`, `AiChatLauncher` launches, deletions, archives, and 404s cleanly reset or clear memory.
  - **Pinned visual tool results & Excalidraw dark mode contrast fix (`@kwkevinchan/backstage-plugin-ai-chat-react`, `@kwkevinchan/backstage-plugin-ai-chat`)**: Added optional `pinResultOutsideSteps` on `AiChatToolResult` and `getResult()` on `AiChatToolResultsApi` (enabled by default for Excalidraw diagrams) so visual result cards stay visible outside collapsed `"Worked for N tool calls"` groups without duplication, and fixed Excalidraw's dark mode canvas background (`viewBackgroundColor: '#ffffff'`) so titles and diagrams remain crisp and legible.
  - **Package README badges (all 9 published packages)**: Added npm version and license badges to all 9 published package READMEs and repository root READMEs.

### Patch Changes

- Updated dependencies
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.3.0
  - @kwkevinchan/backstage-plugin-ai-chat-react@0.3.0

## 0.2.0

### Minor Changes

- Release `0.2.0` of the Backstage AI chat plugins, harness, and external runtime modules:

  - **Built-in multi-provider model support (`@kwkevinchan/backstage-plugin-ai-chat-backend`, `@kwkevinchan/backstage-plugin-ai-chat-node`)**: Added built-in `openai`, `anthropic`, `azure`, and `google` model provider factories alongside the default `openai-compatible` provider so native provider APIs work out of the box via `app-config.yaml` while preserving `addModelProvider()` for custom providers.
  - **In-conversation model switcher & reasoning effort selector (`@kwkevinchan/ai-chat-harness`, `@kwkevinchan/backstage-plugin-ai-chat-common`, `@kwkevinchan/backstage-plugin-ai-chat-backend`, `@kwkevinchan/backstage-plugin-ai-chat`)**: Added per-agent `allowedModels`, model `title` / `reasoning` / `contextWindow` metadata, persisted session/run model and `reasoningEffort` (`low` / `medium` / `high`) preferences, provider-specific `providerOptions` mapping, dynamic image attachment capability checks, and composer toolbar selectors.
  - **Current page visible content snapshot (`@kwkevinchan/ai-chat-harness`, `@kwkevinchan/backstage-plugin-ai-chat-common`, `@kwkevinchan/backstage-plugin-ai-chat-backend`, `@kwkevinchan/backstage-plugin-ai-chat`)**: Upgraded the `Current page` reference to capture a structured visible outline (title, open dialogs, alerts, headings, tables, logs, main content) at send/insert/queue time, excluding AI Chat UI roots, password inputs, hidden nodes, and `[data-ai-chat-ignore]` regions, with backend secret redaction, configurable `aiChat.input.pageSnapshot.{enabled,maxChars}`, and `<current_page_snapshot>` untrusted-data framing that preserves static system prompt caching.
  - **Context usage gauge (`@kwkevinchan/ai-chat-harness`, `@kwkevinchan/backstage-plugin-ai-chat-common`, `@kwkevinchan/backstage-plugin-ai-chat-backend`, `@kwkevinchan/backstage-plugin-ai-chat`)**: Tracked single-step `lastInputTokens` (excluding summary calls and multi-step tool sums), exposed `context.tokenBudget` from `GET /input-config`, and added a compact circular context gauge pill in the composer toolbar while preserving sharee usage privacy.
  - **Interactive diagrams with Pan & Zoom (`@kwkevinchan/backstage-plugin-ai-chat`, `@kwkevinchan/backstage-plugin-ai-chat-backend`)**: Added lazy Mermaid diagram rendering with theme sync and code/diagram toggle, an Excalidraw diagram action and lazy ELK + Excalidraw renderer with inline editing and `.excalidraw.svg` export, and a shared zero-dependency `DiagramZoomViewer` (pan, zoom, double-click reset, scroll protection, and portaled fullscreen modal).
  - **Side panel, composer, and reference UX upgrades (`@kwkevinchan/backstage-plugin-ai-chat`, `@kwkevinchan/backstage-plugin-ai-chat-common`, `@kwkevinchan/backstage-plugin-ai-chat-backend`)**: Added `AiChatPanel` session switcher / new chat / full-page navigation, drag-to-resize with `localStorage` persistence, Pin / auto-collapse mode, live collapsed-tab status indicators (`waiting_approval`, `running`, unread `replied`), collapsible multi-step tool calls and intermediate prose, configurable `quickPrompts` starter cards, TechDocs reference picker with configurable `defaultKinds`, and omitted redundant `Page` references on `/ai-chat/*` routes.
  - **Catalog skills & automatic plugin toolsets (`@kwkevinchan/ai-chat-harness`, `@kwkevinchan/backstage-plugin-ai-chat-node`, `@kwkevinchan/backstage-plugin-ai-chat-backend`)**: Added the `SkillProvider` extension point, built-in Catalog `AiResource` skill loading, and `autoToolsetsByPlugin` discovery from `backend.actions.pluginSources`.
  - **Reliability & documentation (`@kwkevinchan/backstage-plugin-ai-chat-backend`, `@kwkevinchan/backstage-plugin-ai-chat-react`, external runtime modules)**: Aligned A2A preset IDs, config error prefixes, queue insert runtime checks, and refreshed bilingual documentation and package READMEs.

### Patch Changes

- Updated dependencies
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.2.0
  - @kwkevinchan/backstage-plugin-ai-chat-react@0.2.0

## 0.1.0

### Minor Changes

- 457d80a: First release (`0.1.0`) of the Backstage AI chat plugins, harness, and optional external runtime modules:

  - **Core harness (`@kwkevinchan/ai-chat-harness`)**: stateless conversation loop with append-only session logs, read/write tool policy (`allow`, `ask`, `deny`), automatic context compaction with preserved tool call/result boundaries, plan updates, and pluggable hooks, skills, and context providers.
  - **Backend (`@kwkevinchan/backstage-plugin-ai-chat-backend`)**: HTTP and UI Message Stream (SSE) API with rolling-deployment `503 Retry-After` and stream disconnect cleanup, Vercel AI SDK model adapters with optional provider modules, external `AgentRuntime` dispatch with `ai_chat_external_threads` persistence, external MCP server integration with tool allowlists and integrity checks, Backstage Actions Registry integration, asynchronous task dispatch with `temporal` and `a2a` presets and result syncing, permission checks, concurrency and write quotas, PII redaction, Backstage Auditor logging, optional S3 attachment/expired-session storage, read-only session sharing, OpenTelemetry metrics, and cross-replica PostgreSQL `LISTEN/NOTIFY` cancellation.
  - **Optional external runtime modules (`@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`, `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`, `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`)**: pluggable external `AgentRuntime` adapters for A2A Protocol (v0.3 & v1.0 via `@a2a-js/sdk`, plus allowlisted `a2a:send-message` and `a2a:get-task` Backstage Actions), Sync-first + Async Fallback workflow engine webhooks, and Dify Chat Apps (`/v1/chat-messages`) with SSRF protection and credential redaction.
  - **Frontend (`@kwkevinchan/backstage-plugin-ai-chat`, `@kwkevinchan/backstage-plugin-ai-chat-react`)**: full-page chat, persistent side panel, entity page tab, automatic SSE stream rejoin on disconnect, rate-limit-aware `AsyncTaskResult` polling, delete/archive confirmations, and extension points for page context, launchers, custom tool result cards, and reference sources across both legacy (`app`) and new (`app-next`) Backstage frontend systems.
  - **Shared contracts (`@kwkevinchan/backstage-plugin-ai-chat-common`, `@kwkevinchan/backstage-plugin-ai-chat-node`)**: HTTP/stream schemas, Signals channel/payload contracts, permissions, async task contracts, and backend extension points (`addAgentRuntime`, `addModelProvider`, etc.).

### Patch Changes

- e93b016: Display expired `waiting_approval` runs (`endReason: 'approval_timeout'`) as not run in approval cards.
- ecf40f9: Fix UI layout and usability polish issues: resolve the chat page route via `rootRouteRef` in `AiChatPanel`, align the composer card width with the message column, keep sidebar conversation actions visible on touch devices (`@media (hover: none)`), add a **Copy link** button and snapshot creation timestamp in `ShareDialog`, hide empty draft sessions created for pending image uploads from the sidebar, and keep the toolbar **Share** button anchored at the top-right when expanding **Toolsets**.
- Updated dependencies [457d80a]
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.1.0
  - @kwkevinchan/backstage-plugin-ai-chat-react@0.1.0
