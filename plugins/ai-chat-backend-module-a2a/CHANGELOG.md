# @kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a

## 0.4.3

### Patch Changes

- f610514: A delegated credential now reads only. Every `POST`, `PATCH`, `PUT` and `DELETE` route of the plugin, the A2A sign-in routes included, returns 403 `DelegatedApprovalForbidden` to it. A script or a service that sends messages or changes sessions on behalf of a user with such a token no longer can. `ai-chat-node` exports `isDelegatedRequest` for modules that add routes of their own.
- f610514: A personal MCP or A2A sign-in now finishes only in the browser that started it. The start request sets the Backstage user cookie and the OAuth callback checks it; a callback without that cookie ends with `user_mismatch`. The chat sends the start request with cookies, so an app on another origin than the backend needs `backend.cors.credentials: true`. A client of its own must keep the cookie of the start response.
- f610514: `a2a:send-message` sends the user of the calling credentials as `backstageUserRef`. It now refuses `metadata` keys that start with `backstage` or `aiChat`, and an `aiChat.requestedBy` that is not the calling user.
- Updated dependencies [f610514]
- Updated dependencies [b208409]
- Updated dependencies [f610514]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.7.1

## 0.4.2

### Patch Changes

- Updated dependencies [e6a53f7]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.7.0

## 0.4.1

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

- Updated dependencies [0039648]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.6.1

## 0.4.0

### Minor Changes

- 711607c: Add unified enterprise authentication (`A2AAuthResolver`) across `runtime: a2a` and `a2a:*` Actions supporting `oauth2-client-credentials`, RFC 8693 `oauth2-token-exchange` (via `aiChatTokenExchangeExtensionPoint`), and per-user PKCE `oauth2-user` with Agent Card `securitySchemes` discovery, AES-256-GCM encrypted Knex persistence, `expectedIssuer` + RFC 9207 `iss` verification, SSRF guards, single-flight 401 refresh rotation, `auth.required` external runtime events, and `/a2a/*` OAuth HTTP routes.
- 3f5a2a3: Upgrade A2A protocol foundation and external runtime cancellation semantics:

  - Add `{ type: 'error'; message: string }` to `ExternalRuntimeEvent` and sanitize, scrub inline secrets, and length-cap remote error messages in `ExternalRuntimeRunner` / `TurnRecorder` while keeping unexpected exceptions behind the generic O-01 message.
  - Race `iterator.next()` against `req.signal` abort in `ExternalRuntimeRunner` so cancellation immediately emits `run.ended` (`cancelled`) with best-effort background cleanup and never misclassifies aborted turns as `failed`.
  - Distinguish remote `canceled`/`cancelled` responses from `failed` in `module-workflow`.
  - Update `module-a2a` to handle all 8 A2A task states, surface sanitized `FAILED`/`REJECTED` reasons without swallowing them, preserve `externalTaskId` on `AUTH_REQUIRED` and `WORKING`/`SUBMITTED`, retry once with `resubscribeTask` and hand off long-running tasks via `async.task`, add `a2a:cancel-task` with per-target `timeoutSeconds` across all A2A actions, forward `@` references and opt-in multimodal image attachments when supported by the Agent Card, merge streaming `append`/`lastChunk` artifact chunks, and decode text/JSON `raw` parts.

- 1b0db29: Persist binary A2A artifacts in `AttachmentStore` (with permission-checked preview/download and zero raw base64 in session items), render pinned `AUTH_REQUIRED` OAuth authorization cards with automatic task resumption after callback, expose A2A OAuth client methods on `AiChatApi`, and update the external runtimes user guides.

### Patch Changes

- 3f3cdf9: Internal refactor, no behavior change.
- Updated dependencies [711607c]
- Updated dependencies [3f5a2a3]
- Updated dependencies [1b0db29]
- Updated dependencies [ce90545]
- Updated dependencies [b520462]
- Updated dependencies [546b08e]
- Updated dependencies [3f3cdf9]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.6.0

## 0.3.2

### Patch Changes

- Updated dependencies [4c6dbe7]
- Updated dependencies [c3224fd]
- Updated dependencies [59dcc4a]
- Updated dependencies [def1208]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.5.0

## 0.3.1

### Patch Changes

- Updated dependencies [3b6c8f8]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.4.0

## 0.3.0

### Minor Changes

- Release `0.3.0` of the Backstage AI chat plugins, harness, and external runtime modules:

  - **Collapsible `ChatPage` conversation sidebar (`@kwkevinchan/backstage-plugin-ai-chat`)**: Added a collapse/expand toggle with `localStorage` persistence on wide viewports, a compact top toolbar (`Expand` + `New chat`) when collapsed, and a `< 960px` overlay drawer that auto-closes on conversation selection, `Escape`, or backdrop click without affecting `EntityAiChatContent`.
  - **Synced active session across `ChatPage` and `AiChatPanel` (`@kwkevinchan/backstage-plugin-ai-chat`)**: Shared `activeSessionId` via `panelStore` and `sessionStorage` so switching between full-page chat and the floating side panel automatically resumes the current conversation, while `New chat`, `AiChatLauncher` launches, deletions, archives, and 404s cleanly reset or clear memory.
  - **Pinned visual tool results & Excalidraw dark mode contrast fix (`@kwkevinchan/backstage-plugin-ai-chat-react`, `@kwkevinchan/backstage-plugin-ai-chat`)**: Added optional `pinResultOutsideSteps` on `AiChatToolResult` and `getResult()` on `AiChatToolResultsApi` (enabled by default for Excalidraw diagrams) so visual result cards stay visible outside collapsed `"Worked for N tool calls"` groups without duplication, and fixed Excalidraw's dark mode canvas background (`viewBackgroundColor: '#ffffff'`) so titles and diagrams remain crisp and legible.
  - **Package README badges (all 9 published packages)**: Added npm version and license badges to all 9 published package READMEs and repository root READMEs.

### Patch Changes

- Updated dependencies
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

- Updated dependencies
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.2.0

## 0.1.0

### Minor Changes

- 457d80a: First release (`0.1.0`) of the Backstage AI chat plugins, harness, and optional external runtime modules:

  - **Core harness (`@kwkevinchan/ai-chat-harness`)**: stateless conversation loop with append-only session logs, read/write tool policy (`allow`, `ask`, `deny`), automatic context compaction with preserved tool call/result boundaries, plan updates, and pluggable hooks, skills, and context providers.
  - **Backend (`@kwkevinchan/backstage-plugin-ai-chat-backend`)**: HTTP and UI Message Stream (SSE) API with rolling-deployment `503 Retry-After` and stream disconnect cleanup, Vercel AI SDK model adapters with optional provider modules, external `AgentRuntime` dispatch with `ai_chat_external_threads` persistence, external MCP server integration with tool allowlists and integrity checks, Backstage Actions Registry integration, asynchronous task dispatch with `temporal` and `a2a` presets and result syncing, permission checks, concurrency and write quotas, PII redaction, Backstage Auditor logging, optional S3 attachment/expired-session storage, read-only session sharing, OpenTelemetry metrics, and cross-replica PostgreSQL `LISTEN/NOTIFY` cancellation.
  - **Optional external runtime modules (`@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`, `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`, `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`)**: pluggable external `AgentRuntime` adapters for A2A Protocol (v0.3 & v1.0 via `@a2a-js/sdk`, plus allowlisted `a2a:send-message` and `a2a:get-task` Backstage Actions), Sync-first + Async Fallback workflow engine webhooks, and Dify Chat Apps (`/v1/chat-messages`) with SSRF protection and credential redaction.
  - **Frontend (`@kwkevinchan/backstage-plugin-ai-chat`, `@kwkevinchan/backstage-plugin-ai-chat-react`)**: full-page chat, persistent side panel, entity page tab, automatic SSE stream rejoin on disconnect, rate-limit-aware `AsyncTaskResult` polling, delete/archive confirmations, and extension points for page context, launchers, custom tool result cards, and reference sources across both legacy (`app`) and new (`app-next`) Backstage frontend systems.
  - **Shared contracts (`@kwkevinchan/backstage-plugin-ai-chat-common`, `@kwkevinchan/backstage-plugin-ai-chat-node`)**: HTTP/stream schemas, Signals channel/payload contracts, permissions, async task contracts, and backend extension points (`addAgentRuntime`, `addModelProvider`, etc.).

### Patch Changes

- 491809a: Declare `aiChat.a2a.targets` in a `config.d.ts` config schema, with `auth.token` and `auth.apiKey` marked as secrets.
- c9c4dec: Mark `runtimeOptions` credential fields (`apiKey`, `auth.token`, `auth.apiKey`) as secret in `config.d.ts`, use configured `aiChat.asyncTasks.<id>.refresh.timeoutMs` when polling async task status, distinguish `egress` toolsets from non-read-only tools in `aiChat.policy` warning logs, report `aiChat.a2a.targets.<id>` paths in A2A target validation errors, and align `config.d.ts` and `openapi.yaml` comments and responses with backend behavior.
- Updated dependencies [457d80a]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.1.0
