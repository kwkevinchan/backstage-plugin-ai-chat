# @kwkevinchan/backstage-plugin-ai-chat-backend

## 0.5.0

### Minor Changes

- cce1807: Show what each step runs with on the confirmation card of a delegation: the input of a `workflow` step, and the instructions, role, repository, branch and verify commands of an `agent` step. A plan with a `workflow` step is no longer approved automatically (`workflow_step_needs_confirmation`). For such a delegation the panel shows the used tokens and tool calls without the maximums, which apply to `agent` steps only.
- 6da8b0e: Draft a delegation plan with more context, and check it before the confirmation card appears:

  - `propose_delegation` takes an optional `includeConversation`. The draft then also gets the recent messages of the user and the assistant, and writes the task of the run itself. Such a plan is never approved automatically.
  - `aiChat.delegation.workflows` lists the `TemporalWorkflow` entities whose title, description, and input schema the drafting model gets.
  - The input of a `workflow` step is checked against the contract of its entity. The model can correct an invalid input once. When it is still invalid, or when the model names missing information, no plan is proposed and the chat model gets the reason.

- b22861f: Draft delegation plans that an agent step can finish. The built-in prompt no longer has an example budget, because models copied its 10,000 tokens and the run stopped in its first step. A drafted plan now gets the limits of `aiChat.delegation.upperBound.budget`, unless the user asks for smaller ones. The default of `upperBound.budget.maxTotalTokens` is `500000` instead of `100000`. The code agent caps the value at its own ceiling, so upgrade it too. The prompt also asks for a `role` on every agent step, because a step without one runs as a coder, and for the known identifiers in the instructions of the step.

  With the default `aiChat.delegation.autoApprove.maxBudget`, such a plan is not approved automatically. To allow it, raise `maxTotalTokens`, `maxToolCalls` and `maxWallClockSeconds` above the limits of the plan, and set `upperBound.budget.maxSteps` below `autoApprove.maxBudget.maxSteps`.

- 0fb4e94: Tell the model that drafts a delegation plan what each tool does. Until now it got only the tool id, whether the tool is read-only, and the category. Each Backstage action now has a one-line summary: its title and the first sentence of its description, at most 200 characters. `aiChat.delegation.toolSummaries` replaces the summary of a tool. The description of a remote MCP server is still not used.
- 4c6dbe7: Allow delegation budgets without a limit. `aiChat.delegation.maxStepsPerChain`, `aiChat.delegation.upperBound.budget.*`, and `aiChat.delegation.autoApprove.maxBudget.*` accept `unlimited`, and the step limits are no longer fixed at 10. The defaults do not change. The budget fields of `DelegationBudget`, `ChatDelegationSummary`, and `DelegationWorkflowLimits` now have the type `number | 'unlimited'`. The code agent has its own ceilings, so upgrade and configure it first.
- dddb6ad: Support forking a session up to a specific message (`upToSeq`) on `POST /sessions/:id/fork`, and add a toolbar **Fork** button and per-message **Fork from here** actions in the chat UI.
- d8bd70e: Add personal memories management panel, `/api/ai-chat/memories` client methods, and `memories.enabled` capability advertisement on `GET /api/ai-chat/input-config` so the frontend hides the entry cleanly without 404 requests when the optional memory backend module is not installed.
- c3224fd: A model stream that closes before the provider reports a finish now fails the run (endReason `model_interrupted`) for the built-in OpenAI, Azure, Google, and Anthropic clients. An answer cut off by the output limit or a content filter keeps the text, ends the run as completed with endReason `output_limit` or `content_filter`, pauses the queue, skips the session title, and does not run tool calls. A failed model call stores endReason `model_<reason>` (for example `model_rate_limited`) instead of `error`.
- f70f191: A failed model request that has not produced any output yet is retried automatically, up to `maxRetries` times. The default is 2, so a request can be sent 3 times when the gateway is down. Set `maxRetries: 0` on `aiChat.llm` or `aiChat.models.<id>` to keep a single attempt. Retries wait for `Retry-After` when the server sends one of at most 10 seconds, and otherwise use exponential backoff. Each attempt takes a rate-limit turn. The run's working time includes the waits and the retries. A step still counts as one step. Token usage is still the last usage the server reported; a failed attempt may still be billed by the server, which this plugin cannot see.

  Each attempt is logged as `Model request` and measured by `ai_chat.model.request.duration` and, when text or reasoning arrives, `ai_chat.model.request.first_token`. Embeddings, model calls that memory or knowledge modules make through `AiChatModelsHandle`, and external runtimes are not retried and are not in these metrics. Model clients registered by backend modules are not retried.

  `ModelStreamOptions` accepts an optional `runId`, which the host writes on the `Model request` log line.

- 4a0996a: Allow customizing built-in prompts and untrusted-data notices via `app-config.yaml` (`aiChat.prompts.*` and `aiChat.memory.extractionInstructions`), preserve the user's original language in the default `SUMMARY_PROMPT`, and harden memory extraction JSON parsing against `<think>...</think>` blocks and surrounding prose.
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

- 1b74aa3: Keep the opaque `providerMetadata` of a tool call, such as a Gemini thought signature, and send it back on the next model calls of the same turn. It is never sent to the browser. Add settings for the model calls that draft a delegation plan (`aiChat.prompts.delegationDraft`, `aiChat.delegation.draftTimeoutSeconds`, `aiChat.delegation.draftReasoningEffort`) and name a session (`aiChat.title.timeoutSeconds`, `aiChat.title.reasoningEffort`).

### Patch Changes

- 124f3af: Tool input schemas that refer back to an ancestor, such as the catalog and search query actions, are rewritten before they are sent to the model. The copy the model sees has no `$ref`, and a nested position is described in a short note. Schemas without a cycle are sent unchanged, and arguments are still checked against the original schema.
- def1208: Trim 8 internal auth and embedding helper exports from `@kwkevinchan/backstage-plugin-ai-chat-node` (breaking removal in `0.x`) and switch `readProviderAuthConfig` to accept `@backstage/config`'s `Config` directly:

  - Removed `BearerTokenProvider`, `OAuth2ClientCredentialsTokenProvider`, and `createBearerAuthFetch`: use `createOAuth2ClientCredentialsFetch` for OAuth 2.0 `client_credentials`, or provide a custom `fetch` via `aiChatHarnessExtensionPoint.setModelFetch` (or custom `addModelProvider` / `addEmbeddingProvider`) for other authentication schemes.
  - Removed `ConfigLike`: use `Config` from `@backstage/config` directly with `readProviderAuthConfig`.
  - Removed `DEFAULT_OAUTH2_REFRESH_SKEW_SECONDS`, `DEFAULT_OAUTH2_TOKEN_TIMEOUT_MS`, `OAUTH2_PLACEHOLDER_API_KEY`, and `DEFAULT_EMBEDDING_PROVIDER`: no public replacement; define constants locally if needed. `createOAuth2ClientCredentialsFetch` now strips provider SDK API key headers (`api-key`, `x-api-key`, `x-goog-api-key`) unconditionally in OAuth 2.0 mode before attaching the `Authorization: Bearer` header.
  - Updated `@kwkevinchan/backstage-plugin-ai-chat-backend` internal imports for `DEFAULT_EMBEDDING_PROVIDER` and the internal OAuth 2.0 placeholder key.

- Updated dependencies [cce1807]
- Updated dependencies [0fb4e94]
- Updated dependencies [4c6dbe7]
- Updated dependencies [d8bd70e]
- Updated dependencies [c3224fd]
- Updated dependencies [f70f191]
- Updated dependencies [4a0996a]
- Updated dependencies [7b21542]
- Updated dependencies [e40c772]
- Updated dependencies [3011658]
- Updated dependencies [c7bf8fa]
- Updated dependencies [59dcc4a]
- Updated dependencies [1b74aa3]
- Updated dependencies [def1208]
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.5.0
  - @kwkevinchan/ai-chat-harness@0.4.0
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.5.0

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
