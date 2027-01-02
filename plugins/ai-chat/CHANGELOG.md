# @kwkevinchan/backstage-plugin-ai-chat

## 0.8.0

### Minor Changes

- b73d358: Record the prompt cache reads and writes a model server reports:

  - `ModelChunk` (`usage`), `ModelCallRecord` and `RunUsage` have the optional `cachedInputTokens` and `cacheWriteTokens`, and so does `ChatRunUsage` of the API.
  - The `runs` table gets the nullable columns `cached_input_tokens` and `cache_write_tokens` (migration).
  - `ai_chat.model.tokens` also records `type="cache_read"` and `type="cache_write"`. Both are parts of the input tokens, so a query for total tokens must select `type=~"input|output"`.
  - The `Model call` and `Model request` logs carry both counts.
  - The usage line under an answer shows the share of input tokens read from the cache.

- b1071f3: The **Background delegations** panel above the message box can be closed and opened. It is closed when no delegation goes on, and it opens when a delegation starts or waits for an approval. A delegation that is over can be dismissed from the panel; **Background tasks** still lists it as before.

### Patch Changes

- 07042ff: A delegation step that waits for approval now shows the repository, base branch, `publishPr` and pull request title of an agent step, when the delegation workflow reports them.
- 66da75c: A delegation sign-in that brings back `DELEGATION_OFFLINE_TOKEN_REQUIRED` now shows a message, in English and Traditional Chinese, that the identity provider did not issue an offline token and that an administrator must check the `offline_access` scope and role. Before, it showed the error code.
- 687cfd4: The background delegations panel above the message box is now one summary line while delegations run or are over, and opens by itself only when one waits for you. Dismissed delegations stay hidden after a reload.
- f6022c7: **Send now** on a queued message stops the current run and sends that message at
  once, through the new `POST /sessions/{id}/queue/{queuedId}/send-now`. It works
  while a run is running or waits for approval and while the queue is paused.
  `AiChatApi` has a new `sendQueuedNow`.
- b6c8162: The usage line under an answer shows the tokens that went into the prompt cache. The report of a delegated run shows the cache hit share and the cache write tokens when the workflow reports them, and the delegation result types of `ai-chat-node` have the optional fields for these counts.
- 5e13ffb: A delegation plan with a `publishPr` step no longer shows the limits of the chain as the maximum of its token and tool call counts, and the confirmation card says that such a step uses its own limits. The drafting prompt uses a `publishPr` step or a listed workflow for a new pull or merge request, and a workflow to change an existing one.
- ed0e9bb: A delegation plan can now set `publishPr` (and `prTitle`) on a `coder` agent step, and the drafting prompt uses it to deliver a pull or merge request instead of writing `git` commands into the instructions. A plan with such a step is never approved automatically (`publish_pr_step_needs_confirmation`). The delegation workflow must support `publishPr`; an older one ignores it and opens nothing.
- ab3d2ff: A less crowded queue: Edit, Delete and the order are icon buttons, the order buttons show only with two or more queued messages, a queue of three or more can be collapsed, and inserted messages show as faded bubbles above the queue.
- Updated dependencies [07042ff]
- Updated dependencies [f6022c7]
- Updated dependencies [5e13ffb]
- Updated dependencies [b73d358]
- Updated dependencies [ed0e9bb]
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.8.0
  - @kwkevinchan/backstage-plugin-ai-chat-react@0.6.1

## 0.7.1

### Patch Changes

- f610514: A `mermaid` block whose source could load an outside resource (an image shape, a tag that loads a file, a CSS URL, an `init` directive or frontmatter) is shown as code instead of a diagram. Diagram labels are drawn as SVG text. The security reference now says which Content Security Policy to keep.
- 0b3fec3: Fixed the **Personal memories** button, which was hidden with the current memory
  module because the backend looked for the ID of an earlier context provider.

  Moved the **Background tasks** and **Personal memories** buttons from the bottom
  of the conversation sidebar to one row above the lists. Only the list scrolls
  now, so a long list no longer overlaps the buttons.

- b208409: The approval of a delegation step shows the input of a workflow step and says when the agent added the step. The decision sends back `inputHash`, so that a workflow that supports it rejects a decision for other input.
- f610514: A personal MCP or A2A sign-in now finishes only in the browser that started it. The start request sets the Backstage user cookie and the OAuth callback checks it; a callback without that cookie ends with `user_mismatch`. The chat sends the start request with cookies, so an app on another origin than the backend needs `backend.cors.credentials: true`. A client of its own must keep the cookie of the start response.
- Updated dependencies [b208409]
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.7.1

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

- bc6377d: The chat is available in Traditional Chinese. An app that offers the language
  `zh-TW` shows the descriptions, empty states, messages and questions of the
  chat in it, with nothing to register. Buttons, column headers and other short
  labels stay in English. An app without the language looks the same as before,
  except that a delegation that ended now says why in a sentence, such as "The
  delegation used up its token budget.", instead of the code
  `token_budget_exceeded`.

  `aiChatTranslationRef` and `aiChatReactTranslationRef` from `/alpha` let an app
  change the texts or add another language.

- e6a53f7: Show on the delegation card that a child workflow waits for approval. When a running delegation has a pending child workflow whose search attribute `ApprovalPending` is true, the card says **Waiting for approval** and links to that child workflow. The workflows and the worker do not change.

### Patch Changes

- Updated dependencies [9643d2f]
- Updated dependencies [1a8c3f7]
- Updated dependencies [bc6377d]
- Updated dependencies [e6a53f7]
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.7.0
  - @kwkevinchan/backstage-plugin-ai-chat-react@0.6.0

## 0.6.1

### Patch Changes

- 0d3d95b: Show the progress of a delegation on its card and keep the app loaded during sign-in.

  - A delegation summary has `steps` and `currentStep`. The card names the running step, lists the steps and moves workspace, token and tool call figures under **Details**.
  - `aiChat.delegation.workflowUiBaseUrl` also takes a path on the app's origin and a template with `{namespace}`, `{workflowId}` and `{runId}`, for example the Temporal pages of Backstage.
  - **Authorize & start** signs in in a popup window. A blocked popup redirects the page as before. The callback adds `delegationAuth=ok` to the return address, and an expected failure returns there with `delegationAuthError` instead of an error response.

- 6f9de0a: The model now gets a light page card on every route. The page outline is stored with the message and read on demand by `read_current_page`, which is read-only and runs without approval by default. `aiChat.pageContext.routes` only adds information to the card. Set `aiChat.policy.read_current_page: ask` to get the approval card and a new capture back.

- 785b20f: A host app can change the typography of the chat messages with five CSS custom properties: `--ai-chat-message-font-size`, `--ai-chat-message-line-height`, `--ai-chat-message-letter-spacing`, `--ai-chat-markdown-paragraph-gap`, and `--ai-chat-markdown-inline-code-font-size`. The defaults change too: the line height of the messages is `1.75`, the space around paragraphs is `0.8em`, and inline code is `0.88em` with no vertical padding.

- 2a31af1: Fix four defects.

  - `load_tools` counts the tools loaded before a history summary, so it no longer drops them without saying so.
  - A `load_tools` call with `ids` and `query` no longer marks a tool that it just evicted as `alreadyAvailable`.
  - A message inserted into a running run keeps its page and reference tags while it waits to be read.
  - The side panel shows a failed MCP sign-in: it opens on the page you return to, and shows the error on an existing conversation too.

- 0039648: Fixes to external A2A agents:

  - After a user authorizes, the chat sends their question again when the agent
    has no task yet.
  - An `aiChat.a2a.targets` entry with `auth.type: oauth2-token-exchange` now
    stops the start of the backend, because Backstage Actions cannot use it.
  - A long task that is handed off can be polled with the `a2a` preset.
  - A binary artifact can be up to 5 MB. A larger one is recorded as a summary,
    and two files in one artifact stay two files.
  - The authorization card has no button when this backend cannot authorize the
    user (`auth.required` has a new optional `canAuthorize`).
  - The OAuth callback keeps the sub path of `app.baseUrl`, and the chat removes
    its `a2aTaskId` query parameter.

- 0a5c180: Fix several defects:

  - The memory module starts with an embedding of more than 2000 dimensions. It creates no HNSW index then, and compares the vectors exactly.
  - In a direct-start form, the Enter that ends an IME composition no longer starts the task.
  - `aiChat.mcp.maxEndpoints` and `aiChat.mcp.endpointIdleMs` now take effect.
  - A TechDocs search index with a missing field no longer stops the knowledge sync.
  - A file that an external agent returns is stored with the user of the conversation as its owner.

## 0.6.0

### Minor Changes

- 1b0db29: Persist binary A2A artifacts in `AttachmentStore` (with permission-checked preview/download and zero raw base64 in session items), render pinned `AUTH_REQUIRED` OAuth authorization cards with automatic task resumption after callback, expose A2A OAuth client methods on `AiChatApi`, and update the external runtimes user guides.
- 4d73034: Reject archiving sessions with active background delegations (`409 DelegationAlreadyActive`), add standalone chat route guidance to waiting `read_current_page` approval cards, and display locked page and reference chips on queued and inserted messages with page removal (`page: null`) in queue edit mode.
- 7aaed07: Add the built-in read-only tool `describe_portal`. The model calls it to learn which plugins, pages and entity tabs the portal has, so that it does not guess paths. The frontend sends the list in the new optional `portal` field of the send and insert requests; it is not stored and not part of the system prompt. Turn the tool off with `aiChat.policy.describe_portal: deny`.
- 6bc92ed: Improve visible page snapshot fallback in `serializeCurrentPage`:

  - Allocate independent proportional character quotas across the 6 outline sections (`Open Dialogs`, `Alerts & Errors`, `Headings`, `Tables`, `Logs & Code`, `Content`) with unused-budget rollover so large tables do not starve logs or main content.
  - Preserve safe relative (`/…`) and `http:` / `https:` link URLs inline as `[text](url)` while stripping unsafe schemes, anchors, duplicates, and overlong URLs.
  - Recursively traverse open Shadow DOM trees (such as TechDocs) under the same exclusion rules (`[data-ai-chat-root]`, `[data-ai-chat-ignore]`, hidden nodes, and password inputs).
  - Add a visible-excerpt note at the top of captured snapshots.
  - Expand dialog capture to `[role="alertdialog"]`, `[aria-modal="true"]`, and non-navigation `.MuiDrawer-paper` drawers, detect Backstage `LogViewer` containers, and prioritize error-keyword and tail lines when truncating long logs.

- bfa30f2: Add personal MCP OAuth account connection controls to the chat toolbar (conditionally rendered only when OAuth-enabled MCP servers are configured), `?mcpAuthError=` callback error banners with automatic session tool refresh, and `listMcpServers`, `startMcpOAuth`, and `disconnectMcpOAuth` methods on `AiChatApi` and `AiChatClient`.
- fce2322: Add personal memory usage indicators, full-capacity warning, and interactive Organize preview/review/apply workflow to the Personal memories dialog, along with optional `AiChatApi` methods and types (`listMemoriesWithUsage`, `previewMemoryOrganization`, and `applyMemoryOrganization`).
- 8b3f93f: Add pinned core memory UI controls (`Pinned` badge, single-click Pin/Unpin for long-term memories, pin-as-core checkbox on create/edit, `Pinned` filter tab, core character budget indicator, full-memory Organize shortcut, and `Pinned` badges in Organize review) and update memory user guides and spec documentation.
- fb33e67: Add lightweight current-page context cards, `aiChat.pageContext.routes` route rules (with built-in Catalog and TechDocs defaults and `queryParams` whitelisting), per-run `boundaryNonce` untrusted page framing, frontend lightweight DOM capture when session tools match the current route, and automatic native promotion of page-scoped actions under progressive tool loading.
- 0e32e84: Add `aiChatPageContextApiRef` and `useAiChatPageContext` to `@kwkevinchan/backstage-plugin-ai-chat-react` so mounted plugin page components can lazily contribute structured page context (`label`, `entityRef`, `params`, `actions`, `data`) with nested innermost-first precedence, wire the registry into `aiChatPlugin` / alpha and `SessionView`, extend `pageDedupKey` to re-attach updated hook context on the same path, and extend backend validation, sensitive-key redaction, and `resolvePageContextForMessage` with plugin hook > route > built-in precedence and offered-tool intersection.
- 34ed779: Enable progressive tool loading by default: offered tools outside `aiChat.toolLoading.alwaysLoad` (default `[]`) are presented in a compact system directory and enter native model `tools` on demand via `load_skill` (using Skill `tools` bindings) or `load_tools`.

  - **Behavior change & escape hatch**: installations that prefer sending every offered tool schema natively on every step can set `aiChat.toolLoading.alwaysLoad: ['*']` (globally or per model under `aiChat.llm.toolLoading` / `aiChat.models.<id>.toolLoading`).
  - **Backend**: adds `aiChat.toolLoading` (`alwaysLoad`, `hints`, `maxLoadedTools`), per-model `toolLoading` overrides, `aiChat.prompts.toolDirectoryUsage` / `toolDirectoryNotice`, `onDemand: true` and `load_tools` on `GET /sessions/:id/tools`, `policy.load_tools: deny` fallback and `ask` warning, and pre-filter unmatched `alwaysLoad` / `hints` warnings.
  - **Frontend**: registers `load_tools` as a built-in tool, formats `load_tools` rows (`Loaded N tools: ...` / `Listed tools of ...`), displays `(+N tools)` on `load_skill` rows when tools are activated, adds the on-demand tool count line to `ToolsetPanel`, and refreshes session tools when switching models.

- 72ddb75: Add the built-in approval-gated `read_current_page` tool (`READ_CURRENT_PAGE_TOOL_ID`, `readCurrentPageDescriptor`) so the model can request user permission to capture a fresh snapshot of the current Backstage page, with four fixed guardrails: forced `ask` policy (ignoring `allow` with a startup warning while honoring `deny`), gating on `aiChat.input.pageSnapshot.enabled`, chat-root (`/ai-chat`) DOM exclusion with a neutral unavailable message, and `callId`-isolated `approval.page` storage with `sanitizePageContext` redaction and per-run `boundaryNonce` framing.

### Patch Changes

- f575faa: Surface delegation plan drafting failures and missing-information outcomes instead of failing silently without a confirmation card. The backend now logs a `warn` (without conversation or plan contents) on drafting failure, reports dedicated fixed messages for draft timeout, invalid model output format, and empty steps, and instructs the model not to claim a confirmation card exists on failure or `information_missing`. The frontend now shows a `More info needed` warning badge and pinned notice outside collapsed work steps (cleared once a later `propose_delegation` call succeeds), surfaces `/delegations/drafts` load errors with a **Retry** button without clobbering drafts when `/delegations` fails, and retries a failed `/input-config` request once.
- fd36696: Fix a double vertical scrollbar on long conversations by establishing a positioning context on `.chat-timeline` so screen-reader-only live regions inside message and code copy buttons stay within the inner scroll area. Also bound `.delegation-region` with its own vertical scroll and stick `.delegation-card` action buttons to the bottom so tall delegation confirmation cards keep the toolbar, conversation messages, composer, and Cancel / Authorize & start buttons visible and reachable.
- ce90545: Fix edge-case bugs across the harness, backend, frontend, and node packages:

  - Persist and restore `boundaryNonce` in `ModelInputRecord` / `modelInputOfRecord` and `KnexModelInputLog`.
  - Handle missing `read_current_page` outputs safely and avoid storing duplicate `alerts`/`dialogs` when a full page snapshot is captured.
  - Exclude `read_current_page` from skill tool summaries via `FIXED_BUILT_IN_TOOL_IDS`, record `unknown` for cut-off unknown tool metrics, align write-timeout skipping with post-hook status, and catch non-JSON initial tool outputs in `runAfterToolCall`.
  - Remove nested `<form>` in `DirectStart`, reset `mounted` on React StrictMode remounts in `useExpiredSessions`, and support root `/` mounts in `useChatRootPath`.
  - Preserve `Request` method, body, and signal in `createSafeExternalFetch`, and switch HTTP `303 See Other` redirects to `GET` without body in `safeExternalFetch`.

- 8422959: Internal refactor, no behavior change.
- b3c500c: Upgrade built-in `load_tools` to support optional keyword/BM25 search (`query`, `limit`) across tool ids, titles, descriptions, and parameters (returning `matches` without auto-activating), replace Levenshtein typo guesses with BM25 suggestions, enforce `maxLoadedTools` and schema token caps accurately in `load_tools` responses (reporting `overflowTools` and LRU evictions), and format search-only `load_tools` row titles in the UI.
- 98f92fd: Parse Backstage Catalog (`/catalog/:namespace/:kind/:name`) and TechDocs (`/docs/:namespace/:kind/:name`) routes into canonical `entityRef` values in `usePageContext`, and deduplicate consecutive user messages on the same page path within the live model-input window (re-attaching after summaries or path changes).
- 277c64c: Fix two frontend bugs:

  - A message sent before the tools of the session are loaded no longer loses the alerts and open dialogs of the page when the backend turns the page into a page card.
  - The memories dialog no longer stays on loading when a memory is added, changed or removed while the list reloads.

- - Avoid splitting UTF-16 surrogate pairs at the 512-character truncation boundary in `buildChunkId` and verify `>512`-character chunk ID truncation on PostgreSQL.
  - Strip owner-captured DOM fields from non-entity pages when a non-owner forks a shared session.
  - Guard `StartAsyncTask` against executing tools when a lease heartbeat cancels or loses the lease before dispatch begins.
  - Tighten root-path (`/`) chat route detection in `isOnChatRootPath` and track mounted `ChatPage` state so top-level Backstage routes such as `/catalog` and `/settings` keep the floating panel and page context active.
- Updated dependencies [9f2a89c]
- Updated dependencies [7aaed07]
- Updated dependencies [3f3cdf9]
- Updated dependencies [fb33e67]
- Updated dependencies [0e32e84]
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.6.0
  - @kwkevinchan/backstage-plugin-ai-chat-react@0.5.0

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
