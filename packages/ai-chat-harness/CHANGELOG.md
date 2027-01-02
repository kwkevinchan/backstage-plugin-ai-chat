# @kwkevinchan/ai-chat-harness

## 0.7.0

### Minor Changes

- b73d358: Record the prompt cache reads and writes a model server reports:

  - `ModelChunk` (`usage`), `ModelCallRecord` and `RunUsage` have the optional `cachedInputTokens` and `cacheWriteTokens`, and so does `ChatRunUsage` of the API.
  - The `runs` table gets the nullable columns `cached_input_tokens` and `cache_write_tokens` (migration).
  - `ai_chat.model.tokens` also records `type="cache_read"` and `type="cache_write"`. Both are parts of the input tokens, so a query for total tokens must select `type=~"input|output"`.
  - The `Model call` and `Model request` logs carry both counts.
  - The usage line under an answer shows the share of input tokens read from the cache.

### Patch Changes

- 20a60d0: A backend module can now list, read and continue the conversations of a user through `aiChatConversationsExtensionPoint`. Every run it starts is delegated, waits for the user in the chat page for approvals (also in a session with automatic task approval), and can be restricted with a run policy (`readOnly`, `longTasks`, `personalMemory`) that is kept when the run is queued, approved or retried. This release adds a database migration. Update `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory` together with the backend plugin, or a run with `personalMemory: deny` still uses memory.

## 0.6.0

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

## 0.5.1

### Patch Changes

- 6f9de0a: The model now gets a light page card on every route. The page outline is stored with the message and read on demand by `read_current_page`, which is read-only and runs without approval by default. `aiChat.pageContext.routes` only adds information to the card. Set `aiChat.policy.read_current_page: ask` to get the approval card and a new capture back.

- 2a31af1: Fix four defects.

  - `load_tools` counts the tools loaded before a history summary, so it no longer drops them without saying so.
  - A `load_tools` call with `ids` and `query` no longer marks a tool that it just evicted as `alreadyAvailable`.
  - A message inserted into a running run keeps its page and reference tags while it waits to be read.
  - The side panel shows a failed MCP sign-in: it opens on the page you return to, and shows the error on an existing conversation too.

## 0.5.0

### Minor Changes

- 7aaed07: Add the built-in read-only tool `describe_portal`. The model calls it to learn which plugins, pages and entity tabs the portal has, so that it does not guess paths. The frontend sends the list in the new optional `portal` field of the send and insert requests; it is not stored and not part of the system prompt. Turn the tool off with `aiChat.policy.describe_portal: deny`.
- 2e0ddd1: Add progressive tool loading core APIs to the AI chat harness: optional `Skill.tools` binding, built-in `load_tools` tool, static on-demand tool directory with skill-first compression and 3-level degradation, `ItemLog`-derived LRU tool revelation (`resolveRevealedTools`), cache-stable tool ordering (`preserveToolOrder`), `ModelInput.allToolIds`, `AdvanceRunRequest.toolLoading`, `ModelCallRecord.toolLoading`, and `PromptOverrides` keys (`toolDirectoryUsage`, `toolDirectoryNotice`). Default behavior is unchanged when `toolLoading` is omitted.
- b3c500c: Upgrade built-in `load_tools` to support optional keyword/BM25 search (`query`, `limit`) across tool ids, titles, descriptions, and parameters (returning `matches` without auto-activating), replace Levenshtein typo guesses with BM25 suggestions, enforce `maxLoadedTools` and schema token caps accurately in `load_tools` responses (reporting `overflowTools` and LRU evictions), and format search-only `load_tools` row titles in the UI.
- 546b08e: Redesign personal memory storage, retrieval, and prompt-cache placement:

  - Add optional `placement?: 'prefix' | 'trailing'` to `ContextProvider` in `@kwkevinchan/ai-chat-harness` (and persist `prefixProvided` in `ModelInputRecord` / `KnexModelInputLog`), placing cache-stable prefix context as the first `user` message before summaries and history without entering `system`.
  - Separate memory retention (`kind`) from always-injected Core membership (`pinned`) via migration `20260125000000_memory_pinned.js` (backfilling existing `stated` + `long_term` rows as `pinned = true`), split injection into `personal-memory-core` (`prefix`, never calling `recordUsage`) and `personal-memory-recall` (`trailing`, Recall Pool excluding Core IDs with per-run LRU snapshot cache and multi-sentence query assembly).
  - Rank Recall Pool candidates with three-dimensional weighted scoring (`relevance`, `recencyDecay`, `importance`) and optional `aiChat.memory.embedding` pgvector hybrid RRF (`k = 60`) with automatic degradation to pure PostgreSQL full-text search.
  - Export `createAiChatMemoryModule({ createStore })` for external `MemoryStore` injection, serialize `PgMemoryStore.upsert` per user with `pg_advisory_xact_lock`, purge dead extraction queue rows (`attempts >= 3`), forward `AbortSignal` into `MemoryExtractor.extract`, log structured 503 organize preview warnings without memory text, and support slash-containing branches and malformed-file warnings in `repoMemoryContext`.

- fb33e67: Add lightweight current-page context cards, `aiChat.pageContext.routes` route rules (with built-in Catalog and TechDocs defaults and `queryParams` whitelisting), per-run `boundaryNonce` untrusted page framing, frontend lightweight DOM capture when session tools match the current route, and automatic native promotion of page-scoped actions under progressive tool loading.
- 98f92fd: Parse Backstage Catalog (`/catalog/:namespace/:kind/:name`) and TechDocs (`/docs/:namespace/:kind/:name`) routes into canonical `entityRef` values in `usePageContext`, and deduplicate consecutive user messages on the same page path within the live model-input window (re-attaching after summaries or path changes).
- 72ddb75: Add the built-in approval-gated `read_current_page` tool (`READ_CURRENT_PAGE_TOOL_ID`, `readCurrentPageDescriptor`) so the model can request user permission to capture a fresh snapshot of the current Backstage page, with four fixed guardrails: forced `ask` policy (ignoring `allow` with a startup warning while honoring `deny`), gating on `aiChat.input.pageSnapshot.enabled`, chat-root (`/ai-chat`) DOM exclusion with a neutral unavailable message, and `callId`-isolated `approval.page` storage with `sanitizePageContext` redaction and per-run `boundaryNonce` framing.
- a851839: **Behavior change:** `aiChat.systemPrompt`, `aiChat.agents.<id>.systemPrompt`, and the `systemPrompt` of an agent that a backend module registers now replace the built-in system prompt in full. Until now the text was appended after the built-in rules. If you set one of them and want to keep the built-in rules, copy them from the Built-in Prompts Reference into your text. Installations that set none of them do not change.

  Also adds:

  - Boolean switches (`true` / `false`) on the six `aiChat.prompts.*` security/trust notice keys (`toolResultNotice`, `skillToolNotice`, `contextProvidersNotice`, `pageNotice`, `referencesNotice`, `summaryNotice`), while rejecting string `'true'` / `'false'` at startup.
  - `aiChat.prompts.title` to override the session auto-titling system prompt.
  - Startup `info` logs reporting each non-external agent's system prompt source and character count (with full composed prefix logged only at `debug`) and listing any disabled prompt notices.

### Patch Changes

- 9f2a89c: Prepare backend skill tool bindings, telemetry, and common types for progressive tool loading:

  - Parse and validate optional skill `tools` patterns across `SKILL.md` frontmatter, Catalog `AiResource` `spec.tools`, and `addSkill` extensions, and preserve them through `limitSkillContent`.
  - Include `ModelInput.allToolIds` when mapping tool names in `AiSdkModelClient` for stable name sanitization and direct calls to directory tools.
  - Register `load_tools` as a built-in tool in backend configuration and tool output guards, and log `toolLoading` summaries and evictions in `RunTelemetry`.
  - Add optional `ChatTool.onDemand` field to `@kwkevinchan/backstage-plugin-ai-chat-common` and the backend OpenAPI schema.
  - Enforce skill tool pattern count and length limits in harness `isSkillLike` and omit skill recommendations from `load_tools(["*"])` when `load_skill` is denied by policy.

- 32aaa39: Fix cross-feature state handling and share/fork boundary issues:

  - Scope `decideNextAction`, `rangesOf`, and `placeInserted` to the foreground run's `runId` when present so unowned background `agent_message` items (such as delegation reports) cannot prematurely complete an active foreground run or mark unread `inserted` messages as read.
  - Redact `user_message.page`, downgrade entity references to `readable: false` (without snapshots), and omit text references past `outputsUpToSeq` for share viewers, and re-verify copied `user_message` entity references and entity-bound pages against the caller's Catalog permissions on non-owner forks.
  - Persist resolved `modelId` and `reasoningEffort` when `StartNextQueued` starts a queued run so subsequent `RetryRun` preserves the run's model and reasoning effort, and normalize the `page` passed into `buildRunRequest` across `SendMessage`, `StartNextQueued`, `RetryRun`, and `DecideApproval` to `{ path, entityRef }`.

- ce90545: Fix edge-case bugs across the harness, backend, frontend, and node packages:

  - Persist and restore `boundaryNonce` in `ModelInputRecord` / `modelInputOfRecord` and `KnexModelInputLog`.
  - Handle missing `read_current_page` outputs safely and avoid storing duplicate `alerts`/`dialogs` when a full page snapshot is captured.
  - Exclude `read_current_page` from skill tool summaries via `FIXED_BUILT_IN_TOOL_IDS`, record `unknown` for cut-off unknown tool metrics, align write-timeout skipping with post-hook status, and catch non-JSON initial tool outputs in `runAfterToolCall`.
  - Remove nested `<form>` in `DirectStart`, reset `mounted` on React StrictMode remounts in `useExpiredSessions`, and support root `/` mounts in `useChatRootPath`.
  - Preserve `Request` method, body, and signal in `createSafeExternalFetch`, and switch HTTP `303 See Other` redirects to `GET` without body in `safeExternalFetch`.

- 733f275: Internal refactor, no behavior change.
- 0e32e84: Add `aiChatPageContextApiRef` and `useAiChatPageContext` to `@kwkevinchan/backstage-plugin-ai-chat-react` so mounted plugin page components can lazily contribute structured page context (`label`, `entityRef`, `params`, `actions`, `data`) with nested innermost-first precedence, wire the registry into `aiChatPlugin` / alpha and `SessionView`, extend `pageDedupKey` to re-attach updated hook context on the same path, and extend backend validation, sensitive-key redaction, and `resolvePageContextForMessage` with plugin hook > route > built-in precedence and offered-tool intersection.
- 34ed779: Enable progressive tool loading by default: offered tools outside `aiChat.toolLoading.alwaysLoad` (default `[]`) are presented in a compact system directory and enter native model `tools` on demand via `load_skill` (using Skill `tools` bindings) or `load_tools`.

  - **Behavior change & escape hatch**: installations that prefer sending every offered tool schema natively on every step can set `aiChat.toolLoading.alwaysLoad: ['*']` (globally or per model under `aiChat.llm.toolLoading` / `aiChat.models.<id>.toolLoading`).
  - **Backend**: adds `aiChat.toolLoading` (`alwaysLoad`, `hints`, `maxLoadedTools`), per-model `toolLoading` overrides, `aiChat.prompts.toolDirectoryUsage` / `toolDirectoryNotice`, `onDemand: true` and `load_tools` on `GET /sessions/:id/tools`, `policy.load_tools: deny` fallback and `ask` warning, and pre-filter unmatched `alwaysLoad` / `hints` warnings.
  - **Frontend**: registers `load_tools` as a built-in tool, formats `load_tools` rows (`Loaded N tools: ...` / `Listed tools of ...`), displays `(+N tools)` on `load_skill` rows when tools are activated, adds the on-demand tool count line to `ToolsetPanel`, and refreshes session tools when switching models.

## 0.4.0

### Minor Changes

- 0fb4e94: Tell the model that drafts a delegation plan what each tool does. Until now it got only the tool id, whether the tool is read-only, and the category. Each Backstage action now has a one-line summary: its title and the first sentence of its description, at most 200 characters. `aiChat.delegation.toolSummaries` replaces the summary of a tool. The description of a remote MCP server is still not used.
- c3224fd: A model stream that closes before the provider reports a finish now fails the run (endReason `model_interrupted`) for the built-in OpenAI, Azure, Google, and Anthropic clients. An answer cut off by the output limit or a content filter keeps the text, ends the run as completed with endReason `output_limit` or `content_filter`, pauses the queue, skips the session title, and does not run tool calls. A failed model call stores endReason `model_<reason>` (for example `model_rate_limited`) instead of `error`.
- f70f191: A failed model request that has not produced any output yet is retried automatically, up to `maxRetries` times. The default is 2, so a request can be sent 3 times when the gateway is down. Set `maxRetries: 0` on `aiChat.llm` or `aiChat.models.<id>` to keep a single attempt. Retries wait for `Retry-After` when the server sends one of at most 10 seconds, and otherwise use exponential backoff. Each attempt takes a rate-limit turn. The run's working time includes the waits and the retries. A step still counts as one step. Token usage is still the last usage the server reported; a failed attempt may still be billed by the server, which this plugin cannot see.

  Each attempt is logged as `Model request` and measured by `ai_chat.model.request.duration` and, when text or reasoning arrives, `ai_chat.model.request.first_token`. Embeddings, model calls that memory or knowledge modules make through `AiChatModelsHandle`, and external runtimes are not retried and are not in these metrics. Model clients registered by backend modules are not retried.

  `ModelStreamOptions` accepts an optional `runId`, which the host writes on the `Model request` log line.

- 4a0996a: Allow customizing built-in prompts and untrusted-data notices via `app-config.yaml` (`aiChat.prompts.*` and `aiChat.memory.extractionInstructions`), preserve the user's original language in the default `SUMMARY_PROMPT`, and harden memory extraction JSON parsing against `<think>...</think>` blocks and surrounding prose.
- 7b21542: Add the Retry button and `POST /sessions/{id}/runs/{runId}/retry` endpoint to re-ask the model using the same question and already-collected tool results without re-running completed tools, plus unified failure/truncation notices.
- 1b74aa3: Keep the opaque `providerMetadata` of a tool call, such as a Gemini thought signature, and send it back on the next model calls of the same turn. It is never sent to the browser. Add settings for the model calls that draft a delegation plan (`aiChat.prompts.delegationDraft`, `aiChat.delegation.draftTimeoutSeconds`, `aiChat.delegation.draftReasoningEffort`) and name a session (`aiChat.title.timeoutSeconds`, `aiChat.title.reasoningEffort`).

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
