# @kwkevinchan/backstage-plugin-ai-chat-backend

## 0.8.0

### Minor Changes

- 8bb923b: Delegation: add `aiChat.delegation.offlineAuth.revokeOpaqueTokens` to also revoke
  a refresh token that has no readable `typ`, such as an opaque token, and
  `requireOfflineToken` to refuse a sign-in that returns no confirmed offline
  token. Both default to `false`, and a token with `typ` `Refresh` is never
  revoked. A sign-in whose token is not confirmed as an offline token now also
  counts `ai_chat.delegation.offline_auth_degraded`, and a `scope` without
  `offline_access` is now reported as well.
- b73d358: Record the prompt cache reads and writes a model server reports:

  - `ModelChunk` (`usage`), `ModelCallRecord` and `RunUsage` have the optional `cachedInputTokens` and `cacheWriteTokens`, and so does `ChatRunUsage` of the API.
  - The `runs` table gets the nullable columns `cached_input_tokens` and `cache_write_tokens` (migration).
  - `ai_chat.model.tokens` also records `type="cache_read"` and `type="cache_write"`. Both are parts of the input tokens, so a query for total tokens must select `type=~"input|output"`.
  - The `Model call` and `Model request` logs carry both counts.
  - The usage line under an answer shows the share of input tokens read from the cache.

### Patch Changes

- 07042ff: A delegation step that waits for approval now shows the repository, base branch, `publishPr` and pull request title of an agent step, when the delegation workflow reports them.
- 20a60d0: A backend module can now list, read and continue the conversations of a user through `aiChatConversationsExtensionPoint`. Every run it starts is delegated, waits for the user in the chat page for approvals (also in a session with automatic task approval), and can be restricted with a run policy (`readOnly`, `longTasks`, `personalMemory`) that is kept when the run is queued, approved or retried. This release adds a database migration. Update `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory` together with the backend plugin, or a run with `personalMemory: deny` still uses memory.
- 349c65a: `list_delegation_workspaces` no longer gives the chat model the message of an internal error, and a negative limit of `listReusableWorkspaces` lists nothing.
- ed6edec: The backend now warns at startup when Backstage DCR or CIMD is on and
  `auth.omitIdentityTokenOwnershipClaim` is not `false`, also without delegation:
  the tokens they issue can call the write and approval APIs of AI Chat.
- f6022c7: **Send now** on a queued message stops the current run and sends that message at
  once, through the new `POST /sessions/{id}/queue/{queuedId}/send-now`. It works
  while a run is running or waits for approval and while the queue is paused.
  `AiChatApi` has a new `sendQueuedNow`.
- 9165f6f: Delegation plans and `list_delegation_workspaces` no longer offer a workspace that was idle for more than 7 days, is older than 30 days, or ended with an error that says it is gone. A workspace of a `workflow` step now shows its repository and base branch.
- b6c8162: The usage line under an answer shows the tokens that went into the prompt cache. The report of a delegated run shows the cache hit share and the cache write tokens when the workflow reports them, and the delegation result types of `ai-chat-node` have the optional fields for these counts.
- 6c4d253: Delegation: revoke a refresh token at the identity provider only when it is an
  offline token (JWT `typ: "Offline"`). When delegation and the Backstage sign-in
  share one client and the provider issued an online refresh token, revoking it
  signed the user out. The backend now logs a warning when the sign-in returns
  such a token and does not revoke it.
- 701a904: Delegation: refuse a drafted plan whose agent steps cannot share one sandbox
  (more than one `repo`, an agent step without `repo` before the step with
  `publishPr`, or more than one step with `publishPr`), and tell the drafting model
  when to use a workflow and when to use `publishPr`.
- 5e13ffb: A delegation plan with a `publishPr` step no longer shows the limits of the chain as the maximum of its token and tool call counts, and the confirmation card says that such a step uses its own limits. The drafting prompt uses a `publishPr` step or a listed workflow for a new pull or merge request, and a workflow to change an existing one.
- 6ebad9a: A delegation plan drafted from the latest message only no longer gets the goal and the status of earlier workspaces. Such a plan can be approved automatically, so no text of an earlier run reaches it.
- 9feb864: Delegation can now stay active while Backstage DCR or CIMD is enabled, when
  `auth.omitIdentityTokenOwnershipClaim` is set to `false`. Interactive sign-in
  tokens then carry `ent` and DCR/CIMD tokens do not, so the latter are treated
  as delegated and cannot change data or approve actions. Without that setting,
  delegation stays inactive as before.
- de12eb7: Delegation plans can no longer name a made-up workspace:

  - A drafted `workspaceId` is kept only when it has the format of the code agent and belongs to an earlier delegation of the same user. A value like `default` no longer fails the run with `workspace_not_found`.
  - The drafting model gets the reusable workspaces of the user. The built-in `delegationDraft` prompt changed; a custom `aiChat.prompts.delegationDraft` does not tell the model about `availableWorkspaces`.
  - The chat model has a new read-only tool, `list_delegation_workspaces`, that lists the user's own workspaces.

- 40bb024: A run can list, read and ask the other sessions of its user, behind
  `aiChat.conversations.crossSession.enabled` (off by default). `AiChatRunPolicy`
  has a new `callChain` that keeps `ask_session` from calling back.
- ed0e9bb: A delegation plan can now set `publishPr` (and `prTitle`) on a `coder` agent step, and the drafting prompt uses it to deliver a pull or merge request instead of writing `git` commands into the instructions. A plan with such a step is never approved automatically (`publish_pr_step_needs_confirmation`). The delegation workflow must support `publishPr`; an older one ignores it and opens nothing.
- 0e5a16a: A drafted delegation plan is now refused when its agent steps name different base branches, or name a repository before any step gave a base branch.
- 0a33ab5: An MCP client can list, read and continue your own chat sessions through the
  actions `ai-chat:list-sessions`, `get-session`, `ask-session`, `get-run` and
  `cancel-run`, off until `aiChat.conversations.mcpActions.enabled` is true. A
  call that changes something waits for you in the chat page. The new
  `actionScopeGateway.delegatedMcpDeniedActions` blocks these actions for
  delegated and scoped tokens by default.
- Updated dependencies [07042ff]
- Updated dependencies [20a60d0]
- Updated dependencies [f6022c7]
- Updated dependencies [b6c8162]
- Updated dependencies [5e13ffb]
- Updated dependencies [b73d358]
- Updated dependencies [40bb024]
- Updated dependencies [ed0e9bb]
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.8.0
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.7.2
  - @kwkevinchan/ai-chat-harness@0.7.0

## 0.7.1

### Patch Changes

- f610514: Catalog skills are read only from the repository that their entity file comes from. An absolute URL in `ai-chat.backstage.io/skill-path`, and a source location in another repository, now need an entry in the new `aiChat.skills.catalog.allowedUrls`. When two catalog entities have the same skill name, neither is loaded.
- f610514: A delegated credential now reads only. Every `POST`, `PATCH`, `PUT` and `DELETE` route of the plugin, the A2A sign-in routes included, returns 403 `DelegatedApprovalForbidden` to it. A script or a service that sends messages or changes sessions on behalf of a user with such a token no longer can. `ai-chat-node` exports `isDelegatedRequest` for modules that add routes of their own.
- f610514: The MCP tool baseline of `onToolChange` now lasts as long as the process. A connection that is closed for idleness or by the user and opened again compares with the same baseline.
- 0b3fec3: Fixed the **Personal memories** button, which was hidden with the current memory
  module because the backend looked for the ID of an earlier context provider.

  Moved the **Background tasks** and **Personal memories** buttons from the bottom
  of the conversation sidebar to one row above the lists. Only the list scrolls
  now, so a long list no longer overlaps the buttons.

- b208409: The approval of a delegation step shows the input of a workflow step and says when the agent added the step. The decision sends back `inputHash`, so that a workflow that supports it rejects a decision for other input.
- f610514: A personal MCP or A2A sign-in now finishes only in the browser that started it. The start request sets the Backstage user cookie and the OAuth callback checks it; a callback without that cookie ends with `user_mismatch`. The chat sends the start request with cookies, so an app on another origin than the backend needs `backend.cors.credentials: true`. A client of its own must keep the cookie of the start response.
- ca34ad8: When a Backstage action fails with a structured `ResponseError`, the chat backend now returns the plugin's error message from `body.error.message` (or `cause.message`) instead of only the HTTP status line (`Request failed with 403 Forbidden`). Non-JSON fallback bodies and generic 5xx errors still fall back to the status line.
- Updated dependencies [f610514]
- Updated dependencies [b208409]
- Updated dependencies [f610514]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.7.1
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

- e6a53f7: Show on the delegation card that a child workflow waits for approval. When a running delegation has a pending child workflow whose search attribute `ApprovalPending` is true, the card says **Waiting for approval** and links to that child workflow. The workflows and the worker do not change.

### Patch Changes

- 4dffc20: The built-in prompt of the delegation draft asks for `repo` and `baseBranch` on an agent step that reads or changes a repository, and shows both fields in its example. A model that copied the old example could leave them out, and the run then started in an empty workspace.
- 7f07b6c: Keep the step progress of a delegation in the database (`20260121000000_delegation_progress.js`), so that a failed delegation shows the step that failed after a reload, and a running one does not go back to step 1 when a status query times out. A delegation that never gave a status shows no step list.
- Updated dependencies [9643d2f]
- Updated dependencies [1a8c3f7]
- Updated dependencies [e6a53f7]
  - @kwkevinchan/ai-chat-harness@0.6.0
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.7.0
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.7.0

## 0.6.1

### Patch Changes

- 0d3d95b: Show the progress of a delegation on its card and keep the app loaded during sign-in.

  - A delegation summary has `steps` and `currentStep`. The card names the running step, lists the steps and moves workspace, token and tool call figures under **Details**.
  - `aiChat.delegation.workflowUiBaseUrl` also takes a path on the app's origin and a template with `{namespace}`, `{workflowId}` and `{runId}`, for example the Temporal pages of Backstage.
  - **Authorize & start** signs in in a popup window. A blocked popup redirects the page as before. The callback adds `delegationAuth=ok` to the return address, and an expected failure returns there with `delegationAuthError` instead of an error response.

- 6f9de0a: The model now gets a light page card on every route. The page outline is stored with the message and read on demand by `read_current_page`, which is read-only and runs without approval by default. `aiChat.pageContext.routes` only adds information to the card. Set `aiChat.policy.read_current_page: ask` to get the approval card and a new capture back.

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

- Updated dependencies [2a31af1]
- Updated dependencies [0039648]
  - @kwkevinchan/ai-chat-harness@0.5.1
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.6.1

## 0.6.0

### Minor Changes

- 711607c: Add unified enterprise authentication (`A2AAuthResolver`) across `runtime: a2a` and `a2a:*` Actions supporting `oauth2-client-credentials`, RFC 8693 `oauth2-token-exchange` (via `aiChatTokenExchangeExtensionPoint`), and per-user PKCE `oauth2-user` with Agent Card `securitySchemes` discovery, AES-256-GCM encrypted Knex persistence, `expectedIssuer` + RFC 9207 `iss` verification, SSRF guards, single-flight 401 refresh rotation, `auth.required` external runtime events, and `/a2a/*` OAuth HTTP routes.
- 1b0db29: Persist binary A2A artifacts in `AttachmentStore` (with permission-checked preview/download and zero raw base64 in session items), render pinned `AUTH_REQUIRED` OAuth authorization cards with automatic task resumption after callback, expose A2A OAuth client methods on `AiChatApi`, and update the external runtimes user guides.
- 4d73034: Reject archiving sessions with active background delegations (`409 DelegationAlreadyActive`), add standalone chat route guidance to waiting `read_current_page` approval cards, and display locked page and reference chips on queued and inserted messages with page removal (`page: null`) in queue edit mode.
- 9f2a89c: Prepare backend skill tool bindings, telemetry, and common types for progressive tool loading:

  - Parse and validate optional skill `tools` patterns across `SKILL.md` frontmatter, Catalog `AiResource` `spec.tools`, and `addSkill` extensions, and preserve them through `limitSkillContent`.
  - Include `ModelInput.allToolIds` when mapping tool names in `AiSdkModelClient` for stable name sanitization and direct calls to directory tools.
  - Register `load_tools` as a built-in tool in backend configuration and tool output guards, and log `toolLoading` summaries and evictions in `RunTelemetry`.
  - Add optional `ChatTool.onDemand` field to `@kwkevinchan/backstage-plugin-ai-chat-common` and the backend OpenAPI schema.
  - Enforce skill tool pattern count and length limits in harness `isSkillLike` and omit skill recommendations from `load_tools(["*"])` when `load_skill` is denied by policy.

- 7aaed07: Add the built-in read-only tool `describe_portal`. The model calls it to learn which plugins, pages and entity tabs the portal has, so that it does not guess paths. The frontend sends the list in the new optional `portal` field of the send and insert requests; it is not stored and not part of the system prompt. Turn the tool off with `aiChat.policy.describe_portal: deny`.
- 06041ac: Add MCP OAuth 2.1 backend support with AES-256-GCM encrypted token and DCR client persistence (`20260120000000_mcp_oauth.js`), `aiChat.mcp.oauth` and `aiChat.mcpServers.<id>.auth` configuration (Static Client, CIMD, DCR, Keycloak scope/split-horizon overrides), `expectedIssuer` and RFC 9207 `iss` validation, SSRF-safe discovery/token calls, per-`(serverId, userRef)` single-flight 401 refresh rotation locking, and four `/mcp/*` HTTP endpoints.
- b520462: Add per-user (`userRef`) MCP connection pooling with zero-reconnect Streamable HTTP header rotation, clean credential-change reconnect for Stdio/SSE, configurable pool limits, strict fail-closed personal mode, HTTP 401/403 backoff isolation, `closeForUser`, and the `aiChatMcpCredentialsExtensionPoint` backend module extension point.
- 14ad8ca: Redesign automatic session naming (`NameSession`) and direct-start titling:

  - Add `aiChat.title.model` (dedicated naming model, validated at startup) and `aiChat.title.externalRuntime` (`'truncate'` default or `'llm'` opt-in) to protect external runtime privacy boundaries.
  - Use the actual run/session/agent default model when naming built-in agent sessions and record the exact executed `modelId` in title call telemetry.
  - Set a deterministic title on successful direct-start runs (`StartAsyncTask`) and exclude tool-only runs from `hasOtherNormalEnd` so failed direct starts do not permanently block subsequent auto-titling.

- fb33e67: Add lightweight current-page context cards, `aiChat.pageContext.routes` route rules (with built-in Catalog and TechDocs defaults and `queryParams` whitelisting), per-run `boundaryNonce` untrusted page framing, frontend lightweight DOM capture when session tools match the current route, and automatic native promotion of page-scoped actions under progressive tool loading.
- 0e32e84: Add `aiChatPageContextApiRef` and `useAiChatPageContext` to `@kwkevinchan/backstage-plugin-ai-chat-react` so mounted plugin page components can lazily contribute structured page context (`label`, `entityRef`, `params`, `actions`, `data`) with nested innermost-first precedence, wire the registry into `aiChatPlugin` / alpha and `SessionView`, extend `pageDedupKey` to re-attach updated hook context on the same path, and extend backend validation, sensitive-key redaction, and `resolvePageContextForMessage` with plugin hook > route > built-in precedence and offered-tool intersection.
- 34ed779: Enable progressive tool loading by default: offered tools outside `aiChat.toolLoading.alwaysLoad` (default `[]`) are presented in a compact system directory and enter native model `tools` on demand via `load_skill` (using Skill `tools` bindings) or `load_tools`.

  - **Behavior change & escape hatch**: installations that prefer sending every offered tool schema natively on every step can set `aiChat.toolLoading.alwaysLoad: ['*']` (globally or per model under `aiChat.llm.toolLoading` / `aiChat.models.<id>.toolLoading`).
  - **Backend**: adds `aiChat.toolLoading` (`alwaysLoad`, `hints`, `maxLoadedTools`), per-model `toolLoading` overrides, `aiChat.prompts.toolDirectoryUsage` / `toolDirectoryNotice`, `onDemand: true` and `load_tools` on `GET /sessions/:id/tools`, `policy.load_tools: deny` fallback and `ask` warning, and pre-filter unmatched `alwaysLoad` / `hints` warnings.
  - **Frontend**: registers `load_tools` as a built-in tool, formats `load_tools` rows (`Loaded N tools: ...` / `Listed tools of ...`), displays `(+N tools)` on `load_skill` rows when tools are activated, adds the on-demand tool count line to `ToolsetPanel`, and refreshes session tools when switching models.

- 72ddb75: Add the built-in approval-gated `read_current_page` tool (`READ_CURRENT_PAGE_TOOL_ID`, `readCurrentPageDescriptor`) so the model can request user permission to capture a fresh snapshot of the current Backstage page, with four fixed guardrails: forced `ask` policy (ignoring `allow` with a startup warning while honoring `deny`), gating on `aiChat.input.pageSnapshot.enabled`, chat-root (`/ai-chat`) DOM exclusion with a neutral unavailable message, and `callId`-isolated `approval.page` storage with `sanitizePageContext` redaction and per-run `boundaryNonce` framing.
- a851839: **Behavior change:** `aiChat.systemPrompt`, `aiChat.agents.<id>.systemPrompt`, and the `systemPrompt` of an agent that a backend module registers now replace the built-in system prompt in full. Until now the text was appended after the built-in rules. If you set one of them and want to keep the built-in rules, copy them from the Built-in Prompts Reference into your text. Installations that set none of them do not change.

  Also adds:

  - Boolean switches (`true` / `false`) on the six `aiChat.prompts.*` security/trust notice keys (`toolResultNotice`, `skillToolNotice`, `contextProvidersNotice`, `pageNotice`, `referencesNotice`, `summaryNotice`), while rejecting string `'true'` / `'false'` at startup.
  - `aiChat.prompts.title` to override the session auto-titling system prompt.
  - Startup `info` logs reporting each non-external agent's system prompt source and character count (with full composed prefix logged only at `debug`) and listing any disabled prompt notices.

### Patch Changes

- 3f5a2a3: Upgrade A2A protocol foundation and external runtime cancellation semantics:

  - Add `{ type: 'error'; message: string }` to `ExternalRuntimeEvent` and sanitize, scrub inline secrets, and length-cap remote error messages in `ExternalRuntimeRunner` / `TurnRecorder` while keeping unexpected exceptions behind the generic O-01 message.
  - Race `iterator.next()` against `req.signal` abort in `ExternalRuntimeRunner` so cancellation immediately emits `run.ended` (`cancelled`) with best-effort background cleanup and never misclassifies aborted turns as `failed`.
  - Distinguish remote `canceled`/`cancelled` responses from `failed` in `module-workflow`.
  - Update `module-a2a` to handle all 8 A2A task states, surface sanitized `FAILED`/`REJECTED` reasons without swallowing them, preserve `externalTaskId` on `AUTH_REQUIRED` and `WORKING`/`SUBMITTED`, retry once with `resubscribeTask` and hand off long-running tasks via `async.task`, add `a2a:cancel-task` with per-target `timeoutSeconds` across all A2A actions, forward `@` references and opt-in multimodal image attachments when supported by the Agent Card, merge streaming `append`/`lastChunk` artifact chunks, and decode text/JSON `raw` parts.

- 6864d10: Internal refactor, no behavior change.
- f575faa: Surface delegation plan drafting failures and missing-information outcomes instead of failing silently without a confirmation card. The backend now logs a `warn` (without conversation or plan contents) on drafting failure, reports dedicated fixed messages for draft timeout, invalid model output format, and empty steps, and instructs the model not to claim a confirmation card exists on failure or `information_missing`. The frontend now shows a `More info needed` warning badge and pinned notice outside collapsed work steps (cleared once a later `propose_delegation` call succeeds), surfaces `/delegations/drafts` load errors with a **Retry** button without clobbering drafts when `/delegations` fails, and retries a failed `/input-config` request once.
- 32aaa39: Fix cross-feature state handling and share/fork boundary issues:

  - Scope `decideNextAction`, `rangesOf`, and `placeInserted` to the foreground run's `runId` when present so unowned background `agent_message` items (such as delegation reports) cannot prematurely complete an active foreground run or mark unread `inserted` messages as read.
  - Redact `user_message.page`, downgrade entity references to `readable: false` (without snapshots), and omit text references past `outputsUpToSeq` for share viewers, and re-verify copied `user_message` entity references and entity-bound pages against the caller's Catalog permissions on non-owner forks.
  - Persist resolved `modelId` and `reasoningEffort` when `StartNextQueued` starts a queued run so subsequent `RetryRun` preserves the run's model and reasoning effort, and normalize the `page` passed into `buildRunRequest` across `SendMessage`, `StartNextQueued`, `RetryRun`, and `DecideApproval` to `{ path, entityRef }`.

- 99167f6: Harden delegation and async-task reliability:
  - Compensate `startDelegation` with bounded `stopDelegation` when `store.createRecord` fails, revoking unused refresh tokens and preventing draft retry when compensation fails.
  - Converge all `auto_approve_pending` failure and timeout exits to downgrade unexpired drafts to `awaiting_confirm` (or `expired`).
  - Map `DelegationDraftFormatInvalid` and `DelegationDraftEmptySteps` to HTTP `502` and `DelegationDraftTimeout` to HTTP `504`.
  - Bound `reconcileFallbackReports`, `hasActiveDelegation`, and `hasRecentCircuitBreakerTrip` with per-query timeouts, total latency budgets, and capped concurrency.
  - Add periodic lease heartbeat renewal and abort alignment to `StartAsyncTask`, wrap direct-start tools with `AuditedToolGateway`, align `latestAsyncTask` and `syncSessionTasks` projection invariants by `(sourceId, taskId)` and `noteSeq > snapshotSeq`, and guard async-task argument normalization against excessive nesting depth.
- ce90545: Fix edge-case bugs across the harness, backend, frontend, and node packages:

  - Persist and restore `boundaryNonce` in `ModelInputRecord` / `modelInputOfRecord` and `KnexModelInputLog`.
  - Handle missing `read_current_page` outputs safely and avoid storing duplicate `alerts`/`dialogs` when a full page snapshot is captured.
  - Exclude `read_current_page` from skill tool summaries via `FIXED_BUILT_IN_TOOL_IDS`, record `unknown` for cut-off unknown tool metrics, align write-timeout skipping with post-hook status, and catch non-JSON initial tool outputs in `runAfterToolCall`.
  - Remove nested `<form>` in `DirectStart`, reset `mounted` on React StrictMode remounts in `useExpiredSessions`, and support root `/` mounts in `useChatRootPath`.
  - Preserve `Request` method, body, and signal in `createSafeExternalFetch`, and switch HTTP `303 See Other` redirects to `GET` without body in `safeExternalFetch`.

- fb4d2e4: Unify session image capability resolution across upload, direct send, insert, queue, and queued-run start entry points (respecting external runtime capabilities, model overrides, and mid-conversation model switches), and propagate MCP server connection/backoff unavailability accurately to `ToolLoadingMissWarner` to eliminate false warnings.
- 546b08e: Redesign personal memory storage, retrieval, and prompt-cache placement:

  - Add optional `placement?: 'prefix' | 'trailing'` to `ContextProvider` in `@kwkevinchan/ai-chat-harness` (and persist `prefixProvided` in `ModelInputRecord` / `KnexModelInputLog`), placing cache-stable prefix context as the first `user` message before summaries and history without entering `system`.
  - Separate memory retention (`kind`) from always-injected Core membership (`pinned`) via migration `20260125000000_memory_pinned.js` (backfilling existing `stated` + `long_term` rows as `pinned = true`), split injection into `personal-memory-core` (`prefix`, never calling `recordUsage`) and `personal-memory-recall` (`trailing`, Recall Pool excluding Core IDs with per-run LRU snapshot cache and multi-sentence query assembly).
  - Rank Recall Pool candidates with three-dimensional weighted scoring (`relevance`, `recencyDecay`, `importance`) and optional `aiChat.memory.embedding` pgvector hybrid RRF (`k = 60`) with automatic degradation to pure PostgreSQL full-text search.
  - Export `createAiChatMemoryModule({ createStore })` for external `MemoryStore` injection, serialize `PgMemoryStore.upsert` per user with `pg_advisory_xact_lock`, purge dead extraction queue rows (`attempts >= 3`), forward `AbortSignal` into `MemoryExtractor.extract`, log structured 503 organize preview warnings without memory text, and support slash-containing branches and malformed-file warnings in `repoMemoryContext`.

- - Avoid splitting UTF-16 surrogate pairs at the 512-character truncation boundary in `buildChunkId` and verify `>512`-character chunk ID truncation on PostgreSQL.
  - Strip owner-captured DOM fields from non-entity pages when a non-owner forks a shared session.
  - Guard `StartAsyncTask` against executing tools when a lease heartbeat cancels or loses the lease before dispatch begins.
  - Tighten root-path (`/`) chat route detection in `isOnChatRootPath` and track mounted `ChatPage` state so top-level Backstage routes such as `/catalog` and `/settings` keep the floating panel and page context active.
- Updated dependencies [711607c]
- Updated dependencies [3f5a2a3]
- Updated dependencies [1b0db29]
- Updated dependencies [9f2a89c]
- Updated dependencies [7aaed07]
- Updated dependencies [32aaa39]
- Updated dependencies [ce90545]
- Updated dependencies [733f275]
- Updated dependencies [2e0ddd1]
- Updated dependencies [b3c500c]
- Updated dependencies [b520462]
- Updated dependencies [546b08e]
- Updated dependencies [3f3cdf9]
- Updated dependencies [fb33e67]
- Updated dependencies [98f92fd]
- Updated dependencies [0e32e84]
- Updated dependencies [34ed779]
- Updated dependencies [72ddb75]
- Updated dependencies [a851839]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.6.0
  - @kwkevinchan/ai-chat-harness@0.5.0
  - @kwkevinchan/backstage-plugin-ai-chat-common@0.6.0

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
