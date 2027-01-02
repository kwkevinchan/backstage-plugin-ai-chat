# @kwkevinchan/backstage-plugin-ai-chat-common

## 0.8.0

### Minor Changes

- b73d358: Record the prompt cache reads and writes a model server reports:

  - `ModelChunk` (`usage`), `ModelCallRecord` and `RunUsage` have the optional `cachedInputTokens` and `cacheWriteTokens`, and so does `ChatRunUsage` of the API.
  - The `runs` table gets the nullable columns `cached_input_tokens` and `cache_write_tokens` (migration).
  - `ai_chat.model.tokens` also records `type="cache_read"` and `type="cache_write"`. Both are parts of the input tokens, so a query for total tokens must select `type=~"input|output"`.
  - The `Model call` and `Model request` logs carry both counts.
  - The usage line under an answer shows the share of input tokens read from the cache.

### Patch Changes

- 07042ff: A delegation step that waits for approval now shows the repository, base branch, `publishPr` and pull request title of an agent step, when the delegation workflow reports them.
- f6022c7: **Send now** on a queued message stops the current run and sends that message at
  once, through the new `POST /sessions/{id}/queue/{queuedId}/send-now`. It works
  while a run is running or waits for approval and while the queue is paused.
  `AiChatApi` has a new `sendQueuedNow`.
- 5e13ffb: A delegation plan with a `publishPr` step no longer shows the limits of the chain as the maximum of its token and tool call counts, and the confirmation card says that such a step uses its own limits. The drafting prompt uses a `publishPr` step or a listed workflow for a new pull or merge request, and a workflow to change an existing one.
- ed0e9bb: A delegation plan can now set `publishPr` (and `prTitle`) on a `coder` agent step, and the drafting prompt uses it to deliver a pull or merge request instead of writing `git` commands into the instructions. A plan with such a step is never approved automatically (`publish_pr_step_needs_confirmation`). The delegation workflow must support `publishPr`; an older one ignores it and opens nothing.

## 0.7.1

### Patch Changes

- b208409: The approval of a delegation step shows the input of a workflow step and says when the agent added the step. The decision sends back `inputHash`, so that a workflow that supports it rejects a decision for other input.

## 0.7.0

### Minor Changes

- 9643d2f: In an app in Traditional Chinese (`zh-TW`), the texts that come from the backend
  are in it too: the errors of the API that a user can act on, the fixed results
  of a tool call that failed, and why a delegation ended.

  - The `error` of an answer and a `tool_result` have the new optional fields
    `code` and `params`, which the page finds its text by. `name` and `message`
    are unchanged, and a code that the page does not know shows the message.
    Records from before this version keep their English text.
  - `endReason` of a delegation is now a code in three more cases:
    `workflow_not_found`, `workflow_closed_without_result` and
    `workflow_ended_without_result`. They were English sentences.
  - The notification about an interrupted reply is in the language of the app when
    the owner last sent a message: Traditional Chinese for `zh-TW`, English for any
    other. The page sends the optional `language` with a message, and the backend
    keeps it in the new column `language` of the table `sessions`.
  - A card of `aiChat.quickPrompts` takes the optional `translations`, by the
    language of the app. A card without them works as before.

- 1a8c3f7: Add a **Background tasks** view that lists the delegation plans, delegations
  and async tasks of the signed-in user across all their conversations, with a
  badge for what waits or runs and actions to authorize, discard, approve, stop,
  refresh and sign in again. The backend serves it from
  `GET /api/ai-chat/background-tasks`.

  The backend adds the table `ai_chat_async_tasks`, filled from now on: an async
  task that was started before the upgrade appears once its status is read.

- e6a53f7: Show on the delegation card that a child workflow waits for approval. When a running delegation has a pending child workflow whose search attribute `ApprovalPending` is true, the card says **Waiting for approval** and links to that child workflow. The workflows and the worker do not change.

## 0.6.1

### Patch Changes

- 0d3d95b: Show the progress of a delegation on its card and keep the app loaded during sign-in.

  - A delegation summary has `steps` and `currentStep`. The card names the running step, lists the steps and moves workspace, token and tool call figures under **Details**.
  - `aiChat.delegation.workflowUiBaseUrl` also takes a path on the app's origin and a template with `{namespace}`, `{workflowId}` and `{runId}`, for example the Temporal pages of Backstage.
  - **Authorize & start** signs in in a popup window. A blocked popup redirects the page as before. The callback adds `delegationAuth=ok` to the return address, and an expected failure returns there with `delegationAuthError` instead of an error response.

## 0.6.0

### Minor Changes

- 9f2a89c: Prepare backend skill tool bindings, telemetry, and common types for progressive tool loading:

  - Parse and validate optional skill `tools` patterns across `SKILL.md` frontmatter, Catalog `AiResource` `spec.tools`, and `addSkill` extensions, and preserve them through `limitSkillContent`.
  - Include `ModelInput.allToolIds` when mapping tool names in `AiSdkModelClient` for stable name sanitization and direct calls to directory tools.
  - Register `load_tools` as a built-in tool in backend configuration and tool output guards, and log `toolLoading` summaries and evictions in `RunTelemetry`.
  - Add optional `ChatTool.onDemand` field to `@kwkevinchan/backstage-plugin-ai-chat-common` and the backend OpenAPI schema.
  - Enforce skill tool pattern count and length limits in harness `isSkillLike` and omit skill recommendations from `load_tools(["*"])` when `load_skill` is denied by policy.

- 7aaed07: Add the built-in read-only tool `describe_portal`. The model calls it to learn which plugins, pages and entity tabs the portal has, so that it does not guess paths. The frontend sends the list in the new optional `portal` field of the send and insert requests; it is not stored and not part of the system prompt. Turn the tool off with `aiChat.policy.describe_portal: deny`.
- fb33e67: Add lightweight current-page context cards, `aiChat.pageContext.routes` route rules (with built-in Catalog and TechDocs defaults and `queryParams` whitelisting), per-run `boundaryNonce` untrusted page framing, frontend lightweight DOM capture when session tools match the current route, and automatic native promotion of page-scoped actions under progressive tool loading.

### Patch Changes

- 3f3cdf9: Internal refactor, no behavior change.

## 0.5.0

### Minor Changes

- cce1807: Show what each step runs with on the confirmation card of a delegation: the input of a `workflow` step, and the instructions, role, repository, branch and verify commands of an `agent` step. A plan with a `workflow` step is no longer approved automatically (`workflow_step_needs_confirmation`). For such a delegation the panel shows the used tokens and tool calls without the maximums, which apply to `agent` steps only.
- 4c6dbe7: Allow delegation budgets without a limit. `aiChat.delegation.maxStepsPerChain`, `aiChat.delegation.upperBound.budget.*`, and `aiChat.delegation.autoApprove.maxBudget.*` accept `unlimited`, and the step limits are no longer fixed at 10. The defaults do not change. The budget fields of `DelegationBudget`, `ChatDelegationSummary`, and `DelegationWorkflowLimits` now have the type `number | 'unlimited'`. The code agent has its own ceilings, so upgrade and configure it first.
- d8bd70e: Add personal memories management panel, `/api/ai-chat/memories` client methods, and `memories.enabled` capability advertisement on `GET /api/ai-chat/input-config` so the frontend hides the entry cleanly without 404 requests when the optional memory backend module is not installed.
- c3224fd: A model stream that closes before the provider reports a finish now fails the run (endReason `model_interrupted`) for the built-in OpenAI, Azure, Google, and Anthropic clients. An answer cut off by the output limit or a content filter keeps the text, ends the run as completed with endReason `output_limit` or `content_filter`, pauses the queue, skips the session title, and does not run tool calls. A failed model call stores endReason `model_<reason>` (for example `model_rate_limited`) instead of `error`.
- 7b21542: Add the Retry button and `POST /sessions/{id}/runs/{runId}/retry` endpoint to re-ask the model using the same question and already-collected tool results without re-running completed tools, plus unified failure/truncation notices.
- e40c772: Include optional one-line tool `summary` in `GET /sessions/:id/tools` (`ChatTool`) when present on the tool descriptor.
- 3011658: Check a named share against the catalog when it is created. `subjectRef` must be a User or Group that `aiChat.sharing.recipients` allows and that the caller can see; otherwise the response is 400 `InvalidShare`. A ref that is not in the catalog used to be accepted and is now refused. An organization that has not imported its people can share with every signed-in user (`audience: 'signed-in'`) instead. When `aiChat.sharing.recipients` is left out, the default is User and Group. Any other kind is only a way to find people: the share follows `ownedBy` and is stored as that user or group, fixed at creation. `GET /share-recipients` searches those candidates with the caller's credentials. `CreateChatShareRequest.viaRef` is optional, used only for that check, and is not stored.
- c7bf8fa: Add shares with every signed-in user (`audience: 'signed-in'`). CreateChatShareRequest and ChatShare now include `audience`; omitting it keeps the previous named-subject behaviour. `subjectRef` is now optional in both types, because a signed-in share does not have it. The guest user cannot read a signed-in share. Existing `isSharedWith` policies do not match signed-in shares: add `isSharedWithSignedInUsers` to `anyOf` to open them. A reader who can read only through a signed-in share cannot stop a Run, even when the policy returns ALLOW for `ai-chat.run.cancel`. Set `aiChat.sharing.signedInUsers.enabled: false` to refuse new signed-in shares; existing ones still grant read.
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

## 0.4.0

### Minor Changes

- 572a7f7: Add optional token exchange for async task dispatch. When `aiChat.tokenExchange.enabled` is on, a dispatch that carries a human-identity grant can include an encrypted orchestrator ticket. Sessions can auto-approve allowed dispatch tools, owners can start a configured task directly, and a waiting task can ask the initiator to sign in again. The switch stays off by default.

## 0.3.0

### Minor Changes

- Release `0.3.0` of the Backstage AI chat plugins, harness, and external runtime modules:

  - **Collapsible `ChatPage` conversation sidebar (`@kwkevinchan/backstage-plugin-ai-chat`)**: Added a collapse/expand toggle with `localStorage` persistence on wide viewports, a compact top toolbar (`Expand` + `New chat`) when collapsed, and a `< 960px` overlay drawer that auto-closes on conversation selection, `Escape`, or backdrop click without affecting `EntityAiChatContent`.
  - **Synced active session across `ChatPage` and `AiChatPanel` (`@kwkevinchan/backstage-plugin-ai-chat`)**: Shared `activeSessionId` via `panelStore` and `sessionStorage` so switching between full-page chat and the floating side panel automatically resumes the current conversation, while `New chat`, `AiChatLauncher` launches, deletions, archives, and 404s cleanly reset or clear memory.
  - **Pinned visual tool results & Excalidraw dark mode contrast fix (`@kwkevinchan/backstage-plugin-ai-chat-react`, `@kwkevinchan/backstage-plugin-ai-chat`)**: Added optional `pinResultOutsideSteps` on `AiChatToolResult` and `getResult()` on `AiChatToolResultsApi` (enabled by default for Excalidraw diagrams) so visual result cards stay visible outside collapsed `"Worked for N tool calls"` groups without duplication, and fixed Excalidraw's dark mode canvas background (`viewBackgroundColor: '#ffffff'`) so titles and diagrams remain crisp and legible.
  - **Package README badges (all 9 published packages)**: Added npm version and license badges to all 9 published package READMEs and repository root READMEs.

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

## 0.1.0

### Minor Changes

- 457d80a: First release (`0.1.0`) of the Backstage AI chat plugins, harness, and optional external runtime modules:

  - **Core harness (`@kwkevinchan/ai-chat-harness`)**: stateless conversation loop with append-only session logs, read/write tool policy (`allow`, `ask`, `deny`), automatic context compaction with preserved tool call/result boundaries, plan updates, and pluggable hooks, skills, and context providers.
  - **Backend (`@kwkevinchan/backstage-plugin-ai-chat-backend`)**: HTTP and UI Message Stream (SSE) API with rolling-deployment `503 Retry-After` and stream disconnect cleanup, Vercel AI SDK model adapters with optional provider modules, external `AgentRuntime` dispatch with `ai_chat_external_threads` persistence, external MCP server integration with tool allowlists and integrity checks, Backstage Actions Registry integration, asynchronous task dispatch with `temporal` and `a2a` presets and result syncing, permission checks, concurrency and write quotas, PII redaction, Backstage Auditor logging, optional S3 attachment/expired-session storage, read-only session sharing, OpenTelemetry metrics, and cross-replica PostgreSQL `LISTEN/NOTIFY` cancellation.
  - **Optional external runtime modules (`@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`, `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`, `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`)**: pluggable external `AgentRuntime` adapters for A2A Protocol (v0.3 & v1.0 via `@a2a-js/sdk`, plus allowlisted `a2a:send-message` and `a2a:get-task` Backstage Actions), Sync-first + Async Fallback workflow engine webhooks, and Dify Chat Apps (`/v1/chat-messages`) with SSRF protection and credential redaction.
  - **Frontend (`@kwkevinchan/backstage-plugin-ai-chat`, `@kwkevinchan/backstage-plugin-ai-chat-react`)**: full-page chat, persistent side panel, entity page tab, automatic SSE stream rejoin on disconnect, rate-limit-aware `AsyncTaskResult` polling, delete/archive confirmations, and extension points for page context, launchers, custom tool result cards, and reference sources across both legacy (`app`) and new (`app-next`) Backstage frontend systems.
  - **Shared contracts (`@kwkevinchan/backstage-plugin-ai-chat-common`, `@kwkevinchan/backstage-plugin-ai-chat-node`)**: HTTP/stream schemas, Signals channel/payload contracts, permissions, async task contracts, and backend extension points (`addAgentRuntime`, `addModelProvider`, etc.).
