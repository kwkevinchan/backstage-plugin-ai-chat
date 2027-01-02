# @kwkevinchan/backstage-plugin-ai-chat-node

## 0.7.2

### Patch Changes

- 07042ff: A delegation step that waits for approval now shows the repository, base branch, `publishPr` and pull request title of an agent step, when the delegation workflow reports them.
- 20a60d0: A backend module can now list, read and continue the conversations of a user through `aiChatConversationsExtensionPoint`. Every run it starts is delegated, waits for the user in the chat page for approvals (also in a session with automatic task approval), and can be restricted with a run policy (`readOnly`, `longTasks`, `personalMemory`) that is kept when the run is queued, approved or retried. This release adds a database migration. Update `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory` together with the backend plugin, or a run with `personalMemory: deny` still uses memory.
- b6c8162: The usage line under an answer shows the tokens that went into the prompt cache. The report of a delegated run shows the cache hit share and the cache write tokens when the workflow reports them, and the delegation result types of `ai-chat-node` have the optional fields for these counts.
- 40bb024: A run can list, read and ask the other sessions of its user, behind
  `aiChat.conversations.crossSession.enabled` (off by default). `AiChatRunPolicy`
  has a new `callChain` that keeps `ask_session` from calling back.
- ed0e9bb: A delegation plan can now set `publishPr` (and `prTitle`) on a `coder` agent step, and the drafting prompt uses it to deliver a pull or merge request instead of writing `git` commands into the instructions. A plan with such a step is never approved automatically (`publish_pr_step_needs_confirmation`). The delegation workflow must support `publishPr`; an older one ignores it and opens nothing.
- Updated dependencies [20a60d0]
- Updated dependencies [b73d358]
  - @kwkevinchan/ai-chat-harness@0.7.0

## 0.7.1

### Patch Changes

- f610514: A delegated credential now reads only. Every `POST`, `PATCH`, `PUT` and `DELETE` route of the plugin, the A2A sign-in routes included, returns 403 `DelegatedApprovalForbidden` to it. A script or a service that sends messages or changes sessions on behalf of a user with such a token no longer can. `ai-chat-node` exports `isDelegatedRequest` for modules that add routes of their own.
- b208409: The approval of a delegation step shows the input of a workflow step and says when the agent added the step. The decision sends back `inputHash`, so that a workflow that supports it rejects a decision for other input.
- f610514: `safeExternalFetch` removes the `Authorization`, `Cookie`, `Proxy-Authorization` and `X-API-Key` headers of a request on a redirect to another origin, and fails a redirect that would send a request body there.

## 0.7.0

### Minor Changes

- e6a53f7: Show on the delegation card that a child workflow waits for approval. When a running delegation has a pending child workflow whose search attribute `ApprovalPending` is true, the card says **Waiting for approval** and links to that child workflow. The workflows and the worker do not change.

### Patch Changes

- Updated dependencies [9643d2f]
  - @kwkevinchan/ai-chat-harness@0.6.0

## 0.6.1

### Patch Changes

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

- Updated dependencies [2a31af1]
  - @kwkevinchan/ai-chat-harness@0.5.1

## 0.6.0

### Minor Changes

- 711607c: Add unified enterprise authentication (`A2AAuthResolver`) across `runtime: a2a` and `a2a:*` Actions supporting `oauth2-client-credentials`, RFC 8693 `oauth2-token-exchange` (via `aiChatTokenExchangeExtensionPoint`), and per-user PKCE `oauth2-user` with Agent Card `securitySchemes` discovery, AES-256-GCM encrypted Knex persistence, `expectedIssuer` + RFC 9207 `iss` verification, SSRF guards, single-flight 401 refresh rotation, `auth.required` external runtime events, and `/a2a/*` OAuth HTTP routes.
- 3f5a2a3: Upgrade A2A protocol foundation and external runtime cancellation semantics:

  - Add `{ type: 'error'; message: string }` to `ExternalRuntimeEvent` and sanitize, scrub inline secrets, and length-cap remote error messages in `ExternalRuntimeRunner` / `TurnRecorder` while keeping unexpected exceptions behind the generic O-01 message.
  - Race `iterator.next()` against `req.signal` abort in `ExternalRuntimeRunner` so cancellation immediately emits `run.ended` (`cancelled`) with best-effort background cleanup and never misclassifies aborted turns as `failed`.
  - Distinguish remote `canceled`/`cancelled` responses from `failed` in `module-workflow`.
  - Update `module-a2a` to handle all 8 A2A task states, surface sanitized `FAILED`/`REJECTED` reasons without swallowing them, preserve `externalTaskId` on `AUTH_REQUIRED` and `WORKING`/`SUBMITTED`, retry once with `resubscribeTask` and hand off long-running tasks via `async.task`, add `a2a:cancel-task` with per-target `timeoutSeconds` across all A2A actions, forward `@` references and opt-in multimodal image attachments when supported by the Agent Card, merge streaming `append`/`lastChunk` artifact chunks, and decode text/JSON `raw` parts.

- 1b0db29: Persist binary A2A artifacts in `AttachmentStore` (with permission-checked preview/download and zero raw base64 in session items), render pinned `AUTH_REQUIRED` OAuth authorization cards with automatic task resumption after callback, expose A2A OAuth client methods on `AiChatApi`, and update the external runtimes user guides.
- b520462: Add per-user (`userRef`) MCP connection pooling with zero-reconnect Streamable HTTP header rotation, clean credential-change reconnect for Stdio/SSE, configurable pool limits, strict fail-closed personal mode, HTTP 401/403 backoff isolation, `closeForUser`, and the `aiChatMcpCredentialsExtensionPoint` backend module extension point.
- 546b08e: Redesign personal memory storage, retrieval, and prompt-cache placement:

  - Add optional `placement?: 'prefix' | 'trailing'` to `ContextProvider` in `@kwkevinchan/ai-chat-harness` (and persist `prefixProvided` in `ModelInputRecord` / `KnexModelInputLog`), placing cache-stable prefix context as the first `user` message before summaries and history without entering `system`.
  - Separate memory retention (`kind`) from always-injected Core membership (`pinned`) via migration `20260125000000_memory_pinned.js` (backfilling existing `stated` + `long_term` rows as `pinned = true`), split injection into `personal-memory-core` (`prefix`, never calling `recordUsage`) and `personal-memory-recall` (`trailing`, Recall Pool excluding Core IDs with per-run LRU snapshot cache and multi-sentence query assembly).
  - Rank Recall Pool candidates with three-dimensional weighted scoring (`relevance`, `recencyDecay`, `importance`) and optional `aiChat.memory.embedding` pgvector hybrid RRF (`k = 60`) with automatic degradation to pure PostgreSQL full-text search.
  - Export `createAiChatMemoryModule({ createStore })` for external `MemoryStore` injection, serialize `PgMemoryStore.upsert` per user with `pg_advisory_xact_lock`, purge dead extraction queue rows (`attempts >= 3`), forward `AbortSignal` into `MemoryExtractor.extract`, log structured 503 organize preview warnings without memory text, and support slash-containing branches and malformed-file warnings in `repoMemoryContext`.

### Patch Changes

- ce90545: Fix edge-case bugs across the harness, backend, frontend, and node packages:

  - Persist and restore `boundaryNonce` in `ModelInputRecord` / `modelInputOfRecord` and `KnexModelInputLog`.
  - Handle missing `read_current_page` outputs safely and avoid storing duplicate `alerts`/`dialogs` when a full page snapshot is captured.
  - Exclude `read_current_page` from skill tool summaries via `FIXED_BUILT_IN_TOOL_IDS`, record `unknown` for cut-off unknown tool metrics, align write-timeout skipping with post-hook status, and catch non-JSON initial tool outputs in `runAfterToolCall`.
  - Remove nested `<form>` in `DirectStart`, reset `mounted` on React StrictMode remounts in `useExpiredSessions`, and support root `/` mounts in `useChatRootPath`.
  - Preserve `Request` method, body, and signal in `createSafeExternalFetch`, and switch HTTP `303 See Other` redirects to `GET` without body in `safeExternalFetch`.

- 3f3cdf9: Internal refactor, no behavior change.
- Updated dependencies [9f2a89c]
- Updated dependencies [7aaed07]
- Updated dependencies [32aaa39]
- Updated dependencies [ce90545]
- Updated dependencies [733f275]
- Updated dependencies [2e0ddd1]
- Updated dependencies [b3c500c]
- Updated dependencies [546b08e]
- Updated dependencies [fb33e67]
- Updated dependencies [98f92fd]
- Updated dependencies [0e32e84]
- Updated dependencies [34ed779]
- Updated dependencies [72ddb75]
- Updated dependencies [a851839]
  - @kwkevinchan/ai-chat-harness@0.5.0

## 0.5.0

### Minor Changes

- 4c6dbe7: Allow delegation budgets without a limit. `aiChat.delegation.maxStepsPerChain`, `aiChat.delegation.upperBound.budget.*`, and `aiChat.delegation.autoApprove.maxBudget.*` accept `unlimited`, and the step limits are no longer fixed at 10. The defaults do not change. The budget fields of `DelegationBudget`, `ChatDelegationSummary`, and `DelegationWorkflowLimits` now have the type `number | 'unlimited'`. The code agent has its own ceilings, so upgrade and configure it first.
- c3224fd: A model stream that closes before the provider reports a finish now fails the run (endReason `model_interrupted`) for the built-in OpenAI, Azure, Google, and Anthropic clients. An answer cut off by the output limit or a content filter keeps the text, ends the run as completed with endReason `output_limit` or `content_filter`, pauses the queue, skips the session title, and does not run tool calls. A failed model call stores endReason `model_<reason>` (for example `model_rate_limited`) instead of `error`.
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

- def1208: Trim 8 internal auth and embedding helper exports from `@kwkevinchan/backstage-plugin-ai-chat-node` (breaking removal in `0.x`) and switch `readProviderAuthConfig` to accept `@backstage/config`'s `Config` directly:

  - Removed `BearerTokenProvider`, `OAuth2ClientCredentialsTokenProvider`, and `createBearerAuthFetch`: use `createOAuth2ClientCredentialsFetch` for OAuth 2.0 `client_credentials`, or provide a custom `fetch` via `aiChatHarnessExtensionPoint.setModelFetch` (or custom `addModelProvider` / `addEmbeddingProvider`) for other authentication schemes.
  - Removed `ConfigLike`: use `Config` from `@backstage/config` directly with `readProviderAuthConfig`.
  - Removed `DEFAULT_OAUTH2_REFRESH_SKEW_SECONDS`, `DEFAULT_OAUTH2_TOKEN_TIMEOUT_MS`, `OAUTH2_PLACEHOLDER_API_KEY`, and `DEFAULT_EMBEDDING_PROVIDER`: no public replacement; define constants locally if needed. `createOAuth2ClientCredentialsFetch` now strips provider SDK API key headers (`api-key`, `x-api-key`, `x-goog-api-key`) unconditionally in OAuth 2.0 mode before attaching the `Authorization: Bearer` header.
  - Updated `@kwkevinchan/backstage-plugin-ai-chat-backend` internal imports for `DEFAULT_EMBEDDING_PROVIDER` and the internal OAuth 2.0 placeholder key.

### Patch Changes

- Updated dependencies [0fb4e94]
- Updated dependencies [c3224fd]
- Updated dependencies [f70f191]
- Updated dependencies [4a0996a]
- Updated dependencies [7b21542]
- Updated dependencies [1b74aa3]
  - @kwkevinchan/ai-chat-harness@0.4.0

## 0.4.1

### Patch Changes

- 38fdf22: Unify LLM, embedding, and OAuth 2.0 `client_credentials` authentication management in `ai-chat-backend` for reuse by backend modules:

  - Add shared OAuth 2.0 `client_credentials` token caching and `fetch` wrapper, embedding provider extension types (`addEmbeddingProvider`), optional `setModelFetch`, and lazy `aiChatModelsExtensionPoint` in `@kwkevinchan/backstage-plugin-ai-chat-node`.
  - Support `auth` (`type: oauth2-client-credentials`, mutually exclusive with `apiKey`) on `aiChat.llm`, `aiChat.models.<id>`, `aiChat.embedding`, and `aiChat.embeddings.<id>` in `@kwkevinchan/backstage-plugin-ai-chat-backend`, with built-in `openai-compatible`, `openai`, `azure`, and `google` embedding providers and runtime access via `aiChatModelsExtensionPoint`.
  - Allow `@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge` and `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory` to reuse managed embeddings and LLMs via `embeddingId` / `modelId` (or default `aiChat.embedding` / `aiChat.llm`) while preserving full backward compatibility with inline endpoint settings and adding optional inline OAuth 2.0 `client_credentials` support.

## 0.4.0

### Minor Changes

- 3b6c8f8: Add a read-only port for the Session Items of a run. A backend module gets it from `aiChatRunItemsExtensionPoint` in `ai-chat-node` and calls `readRunItems({ runId, userRef })`. It returns the items of that run in order, and `undefined` when the run does not exist or its session belongs to another user. A module no longer needs to read the tables of the chat to see what a run said.

## 0.3.0

### Minor Changes

- Release `0.3.0` of the Backstage AI chat plugins, harness, and external runtime modules:

  - **Collapsible `ChatPage` conversation sidebar (`@kwkevinchan/backstage-plugin-ai-chat`)**: Added a collapse/expand toggle with `localStorage` persistence on wide viewports, a compact top toolbar (`Expand` + `New chat`) when collapsed, and a `< 960px` overlay drawer that auto-closes on conversation selection, `Escape`, or backdrop click without affecting `EntityAiChatContent`.
  - **Synced active session across `ChatPage` and `AiChatPanel` (`@kwkevinchan/backstage-plugin-ai-chat`)**: Shared `activeSessionId` via `panelStore` and `sessionStorage` so switching between full-page chat and the floating side panel automatically resumes the current conversation, while `New chat`, `AiChatLauncher` launches, deletions, archives, and 404s cleanly reset or clear memory.
  - **Pinned visual tool results & Excalidraw dark mode contrast fix (`@kwkevinchan/backstage-plugin-ai-chat-react`, `@kwkevinchan/backstage-plugin-ai-chat`)**: Added optional `pinResultOutsideSteps` on `AiChatToolResult` and `getResult()` on `AiChatToolResultsApi` (enabled by default for Excalidraw diagrams) so visual result cards stay visible outside collapsed `"Worked for N tool calls"` groups without duplication, and fixed Excalidraw's dark mode canvas background (`viewBackgroundColor: '#ffffff'`) so titles and diagrams remain crisp and legible.
  - **Package README badges (all 9 published packages)**: Added npm version and license badges to all 9 published package READMEs and repository root READMEs.

### Patch Changes

- Updated dependencies
  - @kwkevinchan/ai-chat-harness@0.3.0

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
  - @kwkevinchan/ai-chat-harness@0.2.0

## 0.1.0

### Minor Changes

- 457d80a: First release (`0.1.0`) of the Backstage AI chat plugins, harness, and optional external runtime modules:

  - **Core harness (`@kwkevinchan/ai-chat-harness`)**: stateless conversation loop with append-only session logs, read/write tool policy (`allow`, `ask`, `deny`), automatic context compaction with preserved tool call/result boundaries, plan updates, and pluggable hooks, skills, and context providers.
  - **Backend (`@kwkevinchan/backstage-plugin-ai-chat-backend`)**: HTTP and UI Message Stream (SSE) API with rolling-deployment `503 Retry-After` and stream disconnect cleanup, Vercel AI SDK model adapters with optional provider modules, external `AgentRuntime` dispatch with `ai_chat_external_threads` persistence, external MCP server integration with tool allowlists and integrity checks, Backstage Actions Registry integration, asynchronous task dispatch with `temporal` and `a2a` presets and result syncing, permission checks, concurrency and write quotas, PII redaction, Backstage Auditor logging, optional S3 attachment/expired-session storage, read-only session sharing, OpenTelemetry metrics, and cross-replica PostgreSQL `LISTEN/NOTIFY` cancellation.
  - **Optional external runtime modules (`@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`, `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`, `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`)**: pluggable external `AgentRuntime` adapters for A2A Protocol (v0.3 & v1.0 via `@a2a-js/sdk`, plus allowlisted `a2a:send-message` and `a2a:get-task` Backstage Actions), Sync-first + Async Fallback workflow engine webhooks, and Dify Chat Apps (`/v1/chat-messages`) with SSRF protection and credential redaction.
  - **Frontend (`@kwkevinchan/backstage-plugin-ai-chat`, `@kwkevinchan/backstage-plugin-ai-chat-react`)**: full-page chat, persistent side panel, entity page tab, automatic SSE stream rejoin on disconnect, rate-limit-aware `AsyncTaskResult` polling, delete/archive confirmations, and extension points for page context, launchers, custom tool result cards, and reference sources across both legacy (`app`) and new (`app-next`) Backstage frontend systems.
  - **Shared contracts (`@kwkevinchan/backstage-plugin-ai-chat-common`, `@kwkevinchan/backstage-plugin-ai-chat-node`)**: HTTP/stream schemas, Signals channel/payload contracts, permissions, async task contracts, and backend extension points (`addAgentRuntime`, `addModelProvider`, etc.).

### Patch Changes

- Updated dependencies [457d80a]
  - @kwkevinchan/ai-chat-harness@0.1.0
