# @kwkevinchan/backstage-plugin-ai-chat-backend

## 0.4.1

### Patch Changes

- 38fdf22: Unify LLM, embedding, and OAuth 2.0 `client_credentials` authentication management in `ai-chat-backend` for reuse by backend modules:

  - Add shared OAuth 2.0 `client_credentials` token caching and `fetch` wrapper, embedding provider extension types (`addEmbeddingProvider`), optional `setModelFetch`, and lazy `aiChatModelsExtensionPoint` in `@kwkevinchan/backstage-plugin-ai-chat-node`.
  - Support `auth` (`type: oauth2-client-credentials`, mutually exclusive with `apiKey`) on `aiChat.llm`, `aiChat.models.<id>`, `aiChat.embedding`, and `aiChat.embeddings.<id>` in `@kwkevinchan/backstage-plugin-ai-chat-backend`, with built-in `openai-compatible`, `openai`, `azure`, and `google` embedding providers and runtime access via `aiChatModelsExtensionPoint`.
  - Allow `@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge` and `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory` to reuse managed embeddings and LLMs via `embeddingId` / `modelId` (or default `aiChat.embedding` / `aiChat.llm`) while preserving full backward compatibility with inline endpoint settings and adding optional inline OAuth 2.0 `client_credentials` support.

- Updated dependencies [38fdf22]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.4.1

## 0.4.0

### Minor Changes

- 3b6c8f8: Add a read-only port for the Session Items of a run. A backend module gets it from `aiChatRunItemsExtensionPoint` in `ai-chat-node` and calls `readRunItems({ runId, userRef })`. It returns the items of that run in order, and `undefined` when the run does not exist or its session belongs to another user. A module no longer needs to read the tables of the chat to see what a run said.
- 572a7f7: Add optional token exchange for async task dispatch. When `aiChat.tokenExchange.enabled` is on, a dispatch that carries a human-identity grant can include an encrypted orchestrator ticket. Sessions can auto-approve allowed dispatch tools, owners can start a configured task directly, and a waiting task can ask the initiator to sign in again. The switch stays off by default.

### Patch Changes

- Updated dependencies [3b6c8f8]
- Updated dependencies [572a7f7]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.4.0
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.4.0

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
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.3.0
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.3.0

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

- e0ede74: Fix external `AgentRuntime` runs (`a2a`, `dify`, `workflow-webhook`, and custom runtimes) repeatedly re-entering `runTurn` up to 21 times and ending as `failed`. `ExternalRuntimeRunner` now stamps `readUpToSeq` on persisted `agent_message`, `tool_call`, and `reasoning` items (aligned with the built-in harness) so `runs.read_up_to_seq` advances before `RunSupervisor.settle` checks for unread user messages.
- Updated dependencies
  - @kwkevinchan/ai-chat-harness@0.2.0
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.2.0
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.2.0

## 0.1.0

### Minor Changes

- 457d80a: First release (`0.1.0`) of the Backstage AI chat plugins, harness, and optional external runtime modules:

  - **Core harness (`@kwkevinchan/ai-chat-harness`)**: stateless conversation loop with append-only session logs, read/write tool policy (`allow`, `ask`, `deny`), automatic context compaction with preserved tool call/result boundaries, plan updates, and pluggable hooks, skills, and context providers.
  - **Backend (`@kwkevinchan/backstage-plugin-ai-chat-backend`)**: HTTP and UI Message Stream (SSE) API with rolling-deployment `503 Retry-After` and stream disconnect cleanup, Vercel AI SDK model adapters with optional provider modules, external `AgentRuntime` dispatch with `ai_chat_external_threads` persistence, external MCP server integration with tool allowlists and integrity checks, Backstage Actions Registry integration, asynchronous task dispatch with `temporal` and `a2a` presets and result syncing, permission checks, concurrency and write quotas, PII redaction, Backstage Auditor logging, optional S3 attachment/expired-session storage, read-only session sharing, OpenTelemetry metrics, and cross-replica PostgreSQL `LISTEN/NOTIFY` cancellation.
  - **Optional external runtime modules (`@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`, `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`, `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`)**: pluggable external `AgentRuntime` adapters for A2A Protocol (v0.3 & v1.0 via `@a2a-js/sdk`, plus allowlisted `a2a:send-message` and `a2a:get-task` Backstage Actions), Sync-first + Async Fallback workflow engine webhooks, and Dify Chat Apps (`/v1/chat-messages`) with SSRF protection and credential redaction.
  - **Frontend (`@kwkevinchan/backstage-plugin-ai-chat`, `@kwkevinchan/backstage-plugin-ai-chat-react`)**: full-page chat, persistent side panel, entity page tab, automatic SSE stream rejoin on disconnect, rate-limit-aware `AsyncTaskResult` polling, delete/archive confirmations, and extension points for page context, launchers, custom tool result cards, and reference sources across both legacy (`app`) and new (`app-next`) Backstage frontend systems.
  - **Shared contracts (`@kwkevinchan/backstage-plugin-ai-chat-common`, `@kwkevinchan/backstage-plugin-ai-chat-node`)**: HTTP/stream schemas, Signals channel/payload contracts, permissions, async task contracts, and backend extension points (`addAgentRuntime`, `addModelProvider`, etc.).

- e93b016: Add `aiChat.approvalTimeoutSeconds` (default `86400`, range `60`–`2592000`) to expire runs that wait too long in `waiting_approval`, ending them with `endReason: 'approval_timeout'`, recording a `run-approval-timeout` audit event, releasing `runsPerUser` capacity, and displaying expired approval cards as not run.

### Patch Changes

- c9c4dec: Mark `runtimeOptions` credential fields (`apiKey`, `auth.token`, `auth.apiKey`) as secret in `config.d.ts`, use configured `aiChat.asyncTasks.<id>.refresh.timeoutMs` when polling async task status, distinguish `egress` toolsets from non-read-only tools in `aiChat.policy` warning logs, report `aiChat.a2a.targets.<id>` paths in A2A target validation errors, and align `config.d.ts` and `openapi.yaml` comments and responses with backend behavior.
- Updated dependencies [457d80a]
  - @kwkevinchan/ai-chat-harness@0.1.0
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.1.0
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.1.0
