English | [繁體中文](zh-TW/public-interfaces.md)

# Public Interfaces

This page lists every AI Chat interface that external code can depend on: every export across all 11 npm packages, every HTTP route, permissions, and config keys. Each package includes a minimal example. Terms follow the [Glossary](glossary.md).

- Read this page when writing a backend module to extend AI Chat, adding frontend result components, or calling the backend from another program.
- For installation steps, see the [User Guide](user-guide/README.md). For layering, see [Architecture](architecture.md).

## Stability

Each export has a release tag in its API report:

| Tag       | Meaning                                                                                   |
| --------- | ----------------------------------------------------------------------------------------- |
| `@public` | Officially supported API. Breaking or behavioral changes appear in the changelog          |
| `@alpha`  | Usable, with no compatibility guarantee between versions. Only under `/alpha` entrypoints |

HTTP routes, permissions, and config keys do not carry separate tags. They follow the package that provides them: `@kwkevinchan/backstage-plugin-ai-chat-backend`.

## npm Entrypoints and Export Counts

The export count is the number of lines starting with `export` in each API report. `yarn check:docs` verifies that this table matches the API reports.

| Entrypoint                                                                   | Role                  | API Report                                                           | Exports |
| ---------------------------------------------------------------------------- | --------------------- | -------------------------------------------------------------------- | ------- |
| `@kwkevinchan/ai-chat-harness`                                               | node-library          | `packages/ai-chat-harness/report.api.md`                             | 139     |
| `@kwkevinchan/ai-chat-harness/testing`                                       | node-library          | `packages/ai-chat-harness/report-testing.api.md`                     | 16      |
| `@kwkevinchan/backstage-plugin-ai-chat-common`                               | common-library        | `plugins/ai-chat-common/report.api.md`                               | 172     |
| `@kwkevinchan/backstage-plugin-ai-chat-node`                                 | node-library          | `plugins/ai-chat-node/report.api.md`                                 | 103     |
| `@kwkevinchan/backstage-plugin-ai-chat-react`                                | web-library           | `plugins/ai-chat-react/report.api.md`                                | 28      |
| `@kwkevinchan/backstage-plugin-ai-chat-react/alpha`                          | web-library           | `plugins/ai-chat-react/report-alpha.api.md`                          | 9       |
| `@kwkevinchan/backstage-plugin-ai-chat`                                      | frontend-plugin       | `plugins/ai-chat/report.api.md`                                      | 31      |
| `@kwkevinchan/backstage-plugin-ai-chat/alpha`                                | frontend-plugin       | `plugins/ai-chat/report-alpha.api.md`                                | 2       |
| `@kwkevinchan/backstage-plugin-ai-chat-backend`                              | backend-plugin        | `plugins/ai-chat-backend/report.api.md`                              | 11      |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`                   | backend-plugin-module | `plugins/ai-chat-backend-module-a2a/report.api.md`                   | 19      |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`              | backend-plugin-module | `plugins/ai-chat-backend-module-workflow/report.api.md`              | 11      |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`                  | backend-plugin-module | `plugins/ai-chat-backend-module-dify/report.api.md`                  | 11      |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge`             | backend-plugin-module | `plugins/ai-chat-backend-module-knowledge/report.api.md`             | 57      |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory`                | backend-plugin-module | `plugins/ai-chat-backend-module-memory/report.api.md`                | 93      |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation`   | backend-plugin-module | `plugins/ai-chat-backend-module-temporal-delegation/report.api.md`   | 7       |
| `@kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider` | backend-plugin-module | `plugins/auth-backend-module-keycloak-bearer-provider/report.api.md` | 5       |
| `@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway`          | node-library          | `plugins/backend-module-action-scope-gateway/report.api.md`          | 15      |

## `@kwkevinchan/ai-chat-harness`

The Agent loop itself. It does not depend on Backstage. The backend plugin uses it to advance Runs; backend modules use its types.

### Loop and Ports

| Export               | Kind      | Purpose                                                                                                                                                                                                            |
| -------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `AdvanceRun`         | class     | Agent loop. Advances a Run until it ends or waits for approval                                                                                                                                                     |
| `AdvanceRunDeps`     | type      | External dependencies required by `AdvanceRun`                                                                                                                                                                     |
| `AdvanceRunRequest`  | type      | Request to invoke the loop once for a Run                                                                                                                                                                          |
| `RunOutcome`         | type      | Outcome of one loop invocation                                                                                                                                                                                     |
| `decideNextAction`   | function  | Computes the next action from records alone so any backend can resume a Run                                                                                                                                        |
| `NextAction`         | type      | Next action of the loop                                                                                                                                                                                            |
| `StopReason`         | type      | Why a completed run stopped short: `max_steps`, `max_tool_calls`, `timeout` (the run's working time), `output_limit`, `content_filter`                                                                             |
| `CallContext`        | interface | Data passed with every call of the loop                                                                                                                                                                            |
| `Clock`              | interface | Time port so tests can control time                                                                                                                                                                                |
| `IdGenerator`        | interface | Port that generates ids                                                                                                                                                                                            |
| `ItemLog`            | interface | Session item log: ordered by sequence number, append-only                                                                                                                                                          |
| `ModelInputLog`      | interface | Stores parts of model input that cannot be rebuilt from records                                                                                                                                                    |
| `RunControl`         | interface | Run record operations required by the loop                                                                                                                                                                         |
| `RunFence`           | type      | Proves a writer holds the Run's lease                                                                                                                                                                              |
| `RunObserver`        | interface | Receives loop measurements and translates them to logs and metrics                                                                                                                                                 |
| `ToolGateway`        | interface | Tools available to the loop                                                                                                                                                                                        |
| `ModelClient`        | interface | Calls the model                                                                                                                                                                                                    |
| `ModelStreamOptions` | type      | Options passed to a model call besides input, including `readImage(image)` returning `{ mediaType, bytes }` from Session attachments (or `undefined` if deleted), optional `reasoningEffort`, and optional `runId` |
| `ReasoningEffort`    | type      | Reasoning effort level (`'low' \| 'medium' \| 'high'`) forwarded to model adapters supporting configurable reasoning                                                                                               |
| `ModelChunk`         | type      | One chunk of a model reply, including `finish` (`stop`, `length`, `content_filter`, `tool_calls`, `other`)                                                                                                         |
| `ModelFinishReason`  | type      | Why the model stopped, when the client emits a `finish` chunk                                                                                                                                                      |
| `ModelFailureReason` | type      | Why a model call failed. Read only from an error's `reason`, and only these ten values                                                                                                                             |

### Records and Runs

| Export                 | Kind      | Purpose                                                           |
| ---------------------- | --------- | ----------------------------------------------------------------- |
| `Item`                 | type      | One record in the item log                                        |
| `ItemKind`             | type      | Record kind                                                       |
| `ItemBody`             | type      | Body of one record                                                |
| `ItemDraft`            | type      | Record requested by the loop to be appended                       |
| `UserMessageBody`      | type      | User message                                                      |
| `AgentMessageBody`     | type      | Model text in one Step                                            |
| `ReasoningBody`        | type      | Model reasoning in one Step                                       |
| `ToolCallBody`         | type      | Tool call requested by the model                                  |
| `ToolCallItem`         | type      | Tool call record                                                  |
| `ToolStartedBody`      | type      | Record written before a non-read-only tool runs                   |
| `ToolResultBody`       | type      | Tool result record                                                |
| `ToolResultParams`     | type      | Values in the message of a tool result, by name                   |
| `ToolResultStatus`     | type      | Tool result status                                                |
| `ToolDeniedReason`     | type      | Reason a tool call was denied                                     |
| `ApprovalBody`         | type      | User approval or denial of one tool call                          |
| `PlanUpdateBody`       | type      | Body of a plan update                                             |
| `PlanUpdateItem`       | type      | Plan update record                                                |
| `Plan`                 | type      | Full plan; replaced as a whole on update                          |
| `PlanItem`             | type      | One step in a plan                                                |
| `PlanItemStatus`       | type      | Status of one plan item                                           |
| `SummaryBody`          | type      | Summary covering records up to `coversUpToSeq`                    |
| `NoteBody`             | type      | Note for Session readers                                          |
| `Delivery`             | type      | How a user message entered the item log                           |
| `AttachmentRef`        | type      | Image attached to a user message                                  |
| `PageContext`          | type      | Page the user was on when sending a message                       |
| `MessageReference`     | type      | Reference attached to a message: entity or text snippet           |
| `ReferencedEntity`     | type      | Referenced entity read by the backend                             |
| `SeqRange`             | type      | Inclusive sequence number range                                   |
| `DuplicateItem`        | class     | Item log already has a record with the same deduplication key     |
| `dedupeKeyOf`          | function  | Deduplication key ensuring a write happens only once              |
| `decisionOf`           | function  | User's decision for a call, or `undefined` if none                |
| `insertStatesOf`       | function  | Whether the model has read each inserted message                  |
| `unreadInserted`       | function  | Inserted messages from the previous Run not yet read by the model |
| `RunStatus`            | type      | Run status                                                        |
| `isActiveStatus`       | function  | Whether a Run has not ended; at most one per Session              |
| `assertTransition`     | function  | Throws `InvalidRunTransition` on a disallowed status transition   |
| `RunUsage`             | type      | Usage consumed by a Run so far                                    |
| `RunSummary`           | interface | Run completion data passed to `onRunEnd` hooks                    |
| `Limits`               | type      | Limits for one Run                                                |
| `HarnessEvent`         | type      | Event emitted while the loop runs                                 |
| `HarnessError`         | class     | Base class of harness errors                                      |
| `InvalidRunTransition` | class     | Disallowed Run status transition                                  |
| `LeaseLost`            | class     | Run lease now belongs to another backend                          |

### Model Input

| Export               | Kind     | Purpose                                                                   |
| -------------------- | -------- | ------------------------------------------------------------------------- |
| `ModelInput`         | type     | Input sent to the model                                                   |
| `ModelInputExtra`    | type     | Content added by the loop outside the item log                            |
| `ModelMessage`       | type     | Message in chat completion format                                         |
| `ModelToolCall`      | type     | Tool call in model API format                                             |
| `ModelReasoning`     | type     | Reasoning from one Step, sent back only within the same round             |
| `ModelImage`         | type     | Image attached to a message, without bytes                                |
| `ModelImageData`     | type     | Image bytes                                                               |
| `modelInputOf`       | function | Builds model input and reports dropped parts, size, and budget decisions  |
| `modelInputOfRecord` | function | Rebuilds one model input from records and stored data                     |
| `ModelInputRecord`   | type     | Parts of one model input that cannot be rebuilt from records              |
| `ModelInputLayout`   | type     | Budget decisions for one model input                                      |
| `ModelInputSize`     | type     | Estimated size of a model input                                           |
| `sizeOfModelInput`   | function | Estimates the size of any model input                                     |
| `StepModelInput`     | type     | Model input record for one Step                                           |
| `ContextBudget`      | type     | How much context the model can receive                                    |
| `planSummary`        | function | Decides whether old Steps need a summary and which ones                   |
| `SummaryPlan`        | type     | Old records selected for summarization                                    |
| `buildSummaryInput`  | function | Builds the request to generate a summary                                  |
| `baseSystemPromptOf` | function | Agent system prompt plus tool output instructions                         |
| `PromptOverrides`    | type     | Optional overrides for built-in summary prompt and untrusted-data notices |

### Tools and Policy

| Export                      | Kind     | Purpose                                                                                            |
| --------------------------- | -------- | -------------------------------------------------------------------------------------------------- |
| `ToolDescriptor`            | type     | Tool as seen by the loop                                                                           |
| `ToolOutput`                | type     | Result returned by a tool                                                                          |
| `ValidationResult`          | type     | Result of validating tool input                                                                    |
| `decidePolicy`              | function | Decides `allow`, `ask`, or `deny` from tool and tool policy                                        |
| `needsApproval`             | function | Whether a call must wait for user approval                                                         |
| `PolicyName`                | type     | `allow`, `ask`, `deny`                                                                             |
| `PolicySettings`            | type     | Administrator tool policy                                                                          |
| `LOAD_SKILL_TOOL_ID`        | const    | Id of the built-in read-only tool `load_skill`                                                     |
| `DESCRIBE_PORTAL_TOOL_ID`   | const    | Id of the built-in read-only tool `describe_portal`                                                |
| `describePortalDescriptor`  | function | `ToolDescriptor` of `describe_portal`                                                              |
| `READ_CURRENT_PAGE_TOOL_ID` | const    | Id of the built-in read-only tool `read_current_page`                                              |
| `readCurrentPageDescriptor` | function | `ToolDescriptor` of `read_current_page`                                                            |
| `loadSkillDescriptor`       | function | `ToolDescriptor` of `load_skill`                                                                   |
| `LOAD_TOOLS_TOOL_ID`        | const    | Id of the built-in read-only tool `load_tools`                                                     |
| `loadToolsDescriptor`       | function | `ToolDescriptor` of `load_tools`                                                                   |
| `ToolLoadingOptions`        | type     | Progressive tool loading options on `AdvanceRunRequest`                                            |
| `ToolLoadingPartition`      | type     | Result of splitting offered tools into always-native and on-demand sets                            |
| `partitionToolsForLoading`  | function | Pure partitioner splitting offered tools into always-native and on-demand sets                     |
| `RevealedToolsResult`       | type     | Dynamically revealed tools and eviction count derived from the item log                            |
| `resolveRevealedTools`      | function | Derives the active revealed tool set from the item log with count and schema token budget LRU caps |
| `UPDATE_PLAN_TOOL_ID`       | const    | Id of the built-in tool `update_plan`                                                              |
| `updatePlanDescriptor`      | function | `ToolDescriptor` of `update_plan`                                                                  |

### Extensions

| Export                        | Kind      | Purpose                                                                                                                      |
| ----------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `AiChatHarnessExtensionPoint` | interface | What backend modules can add: Agents, context providers, hooks, models, Skills                                               |
| `AgentDefinition`             | type      | One Agent                                                                                                                    |
| `PlanningMode`                | type      | When `required`, the Run's first Step offers only `update_plan`                                                              |
| `Skill`                       | interface | Instruction set; name and description enter context, full text via `load_skill` (optional `tools` patterns for tool loading) |
| `SkillProvider`               | interface | Dynamic source of Skills queried before each model call and on `load_skill`                                                  |
| `SKILL_PROVIDER_TIMEOUT_MS`   | const     | Timeout per dynamic skill provider on each Step                                                                              |
| `resolveAgentSkills`          | function  | Computes the Skills an Agent can use from registered Skills                                                                  |
| `resolveStepSkills`           | function  | Merges static Skills with dynamic `SkillProvider`s for one Step                                                              |
| `ContextProvider`             | interface | Text source added to context on every Step (capped at 8,000 chars per provider and 16,000 chars total per Step, 5 s timeout) |
| `CONTEXT_PROVIDER_TIMEOUT_MS` | const     | Timeout per context provider on each Step (5,000 ms / 5 seconds)                                                             |
| `ContextProviderRecord`       | type      | Outcome of one context provider on one Step                                                                                  |
| `ContextProviderStatus`       | type      | Status of a context provider outcome                                                                                         |
| `planContextProvider`         | function  | Built-in context provider `plan`: the Session's current plan                                                                 |
| `StepContext`                 | interface | Step data passed to hooks, Skills, and context providers                                                                     |
| `Hooks`                       | interface | Hooks a backend module can register via `addHook`                                                                            |
| `HookName`                    | type      | Name of a hook                                                                                                               |
| `HookRegistry`                | type      | Hooks grouped by lifecycle stage                                                                                             |
| `BeforeToolCallDecision`      | type      | Decision returned by a `beforeToolCall` hook                                                                                 |
| `ToolCall`                    | interface | Validated tool call passed to hooks                                                                                          |
| `ToolResult`                  | interface | Tool result received and returned by `afterToolCall` hooks                                                                   |
| `Extensions`                  | type      | Registrations read by the loop from backend modules                                                                          |
| `emptyExtensions`             | function  | `Extensions` with no registrations                                                                                           |
| `ModelCallOutcome`            | type      | How a model call ended: `ok`, `empty`, `failed`, `cancelled`, `timeout`, `truncated`                                         |
| `ModelCallRecord`             | type      | Measurement of one model call recorded by the loop                                                                           |
| `ToolLoadingRecord`           | type      | Progressive tool loading measurements attached to `ModelCallRecord` when active                                              |
| `ToolCallRecord`              | type      | Measurement of one tool result written to the item log                                                                       |

### JSON Types

| Export          | Kind | Purpose        |
| --------------- | ---- | -------------- |
| `JsonValue`     | type | Any JSON value |
| `JsonObject`    | type | JSON object    |
| `JsonArray`     | type | JSON array     |
| `JsonPrimitive` | type | JSON primitive |

### Example

```ts
import {
  decidePolicy,
  type ToolDescriptor,
} from '@kwkevinchan/ai-chat-harness';

const tool: ToolDescriptor = {
  id: 'catalog:get-entity',
  description: 'Reads one entity.',
  inputSchema: { type: 'object', properties: {} },
  schemaHash: 'h',
  readOnly: true,
};

// 'ask': the tool policy requires approval.
const policy = decidePolicy(tool, { byTool: { 'catalog:get-entity': 'ask' } });
```

## `@kwkevinchan/ai-chat-harness/testing`

Test fakes for testing custom `ItemLog`, `ToolGateway`, or hook implementations.

| Export                  | Kind     | Purpose                                                      |
| ----------------------- | -------- | ------------------------------------------------------------ |
| `FakeClock`             | class    | Clock that advances only when told by a test                 |
| `FakeRunControl`        | class    | Test `RunControl`                                            |
| `FakeToolGateway`       | class    | Test `ToolGateway`                                           |
| `FakeTool`              | type     | One tool in a fake tool gateway                              |
| `InMemoryItemLog`       | class    | In-memory `ItemLog`                                          |
| `itemLogContract`       | function | Contract test suite every `ItemLog` implementation must pass |
| `ItemLogSession`        | type     | Writable Session plus a Run fence                            |
| `ItemLogSubject`        | type     | Implementation required by `itemLogContract`                 |
| `ScriptedModel`         | class    | Scripted model: call n returns step n                        |
| `ScriptedStep`          | type     | What the scripted model does on one call                     |
| `SequentialIdGenerator` | class    | Generates ids `prefix-1`, `prefix-2`, ...                    |
| `say`                   | const    | Text chunk helper                                            |
| `think`                 | const    | Reasoning chunk helper                                       |
| `callTool`              | const    | Tool call chunk helper                                       |
| `usedTokens`            | const    | Token usage chunk helper                                     |
| `waitForAbort`          | const    | Step that waits until the abort signal fires                 |

```ts
import { FakeClock } from '@kwkevinchan/ai-chat-harness/testing';

const clock = new FakeClock();
```

## `@kwkevinchan/backstage-plugin-ai-chat-common`

Types, permissions, constants, and functions shared between frontend and backend. Use these request and response types when calling the HTTP API from another program.

### Permissions

| Export                        | Kind  | Purpose                                    |
| ----------------------------- | ----- | ------------------------------------------ |
| `aiChatSessionReadPermission` | const | `ai-chat.session.read`: can read a Session |
| `aiChatRunCancelPermission`   | const | `ai-chat.run.cancel`: can stop a Run       |
| `aiChatToolsetUsePermission`  | const | `ai-chat.toolset.use`: can use a toolset   |

### HTTP Paths, Requests, and Responses

| Export                       | Kind      | Purpose                                                                           |
| ---------------------------- | --------- | --------------------------------------------------------------------------------- |
| `chatPaths`                  | const     | Route paths relative to `/api/ai-chat`                                            |
| `CreateChatSessionRequest`   | interface | Body of `POST /sessions`                                                          |
| `StartAsyncTaskRequest`      | interface | Body of `POST /sessions/{id}/async-tasks`                                         |
| `StartAsyncTaskResponse`     | interface | Response of a direct start                                                        |
| `ChatDirectStart`            | interface | One direct-start button on `GET /input-config`                                    |
| `UpdateChatSessionRequest`   | interface | Body of `PATCH /sessions/{id}`                                                    |
| `SendChatMessageRequest`     | interface | Body of `POST /sessions/{id}/runs`                                                |
| `InsertChatMessageRequest`   | interface | Body of `POST /sessions/{id}/runs/{runId}/messages`                               |
| `QueueChatMessageRequest`    | interface | Body of `POST /sessions/{id}/queue`                                               |
| `UpdateQueuedMessageRequest` | interface | Body of `PATCH /sessions/{id}/queue/{queuedId}`                                   |
| `ReorderQueueRequest`        | interface | Body of `PUT /sessions/{id}/queue/order`                                          |
| `InsertQueuedMessageRequest` | interface | Body of `POST /sessions/{id}/queue/{queuedId}/insert`                             |
| `PortalSummary`              | type      | What the portal has; optional `portal` of the send and insert bodies              |
| `PortalPlugin`               | type      | A plugin of a `PortalSummary`                                                     |
| `PortalPage`                 | type      | A page or an entity tab of a `PortalSummary`                                      |
| `DecideToolCallRequest`      | interface | Body of `POST /sessions/{id}/tool-calls/{callId}/decision`                        |
| `ResumeChatRunRequest`       | interface | Body of `POST /sessions/{id}/resume`                                              |
| `CreateChatShareRequest`     | interface | Body of `POST /sessions/{id}/shares`. Optional `viaRef` is checked and not stored |
| `UpdateChatShareRequest`     | interface | Body of `PATCH /sessions/{id}/shares/{shareId}`                                   |
| `ChatSessionList`            | interface | Response of `GET /sessions`                                                       |
| `ChatSessionDetail`          | interface | Response of `GET /sessions/{id}`                                                  |
| `ChatSharedView`             | interface | Extra fields on `GET /sessions/{id}` when read by a share recipient               |
| `ChatToolList`               | interface | Response of `GET /sessions/{id}/tools`                                            |
| `ChatToolsetList`            | interface | Response of `GET /toolsets`                                                       |
| `ChatShareList`              | interface | Response of `GET /sessions/{id}/shares`                                           |
| `ChatShareRecipient`         | interface | One user or group from `GET /share-recipients`                                    |
| `ChatShareRecipientList`     | interface | Response of `GET /share-recipients`                                               |
| `ChatModelInputList`         | interface | Response of `GET /sessions/{id}/runs/{runId}/model-inputs`                        |
| `ChatExpiredSessionList`     | interface | Response of `GET /expired-sessions`                                               |
| `ChatExpiredSession`         | interface | Response of `GET /expired-sessions/{id}`                                          |
| `ChatInputConfig`            | interface | Response of `GET /input-config`                                                   |
| `ChatQuickPrompt`            | interface | Starter prompt card returned inside `ChatInputConfig.quickPrompts`                |
| `ChatQuickPromptTranslation` | interface | Texts of a starter prompt card in one language                                    |
| `ChatModelInfo`              | interface | Sanitized model metadata returned inside `ChatInputConfig.models`                 |
| `ChatAgentModels`            | interface | Per-agent default and allowed model ids inside `ChatInputConfig.agentModels`      |
| `ChatReasoningEffort`        | type      | Reasoning effort level (`'low' \| 'medium' \| 'high'`) for reasoning models       |
| `ChatDecisionResponse`       | interface | JSON response when the decision route does not return a stream                    |

### Sessions, Runs, and Records

| Export                      | Kind      | Purpose                                                                                        |
| --------------------------- | --------- | ---------------------------------------------------------------------------------------------- |
| `ChatSession`               | interface | One Session                                                                                    |
| `ChatExpiredSessionSummary` | interface | One expired Session in a list                                                                  |
| `ChatRun`                   | interface | One Run                                                                                        |
| `ChatRunStatus`             | type      | Run status                                                                                     |
| `ChatRunUsage`              | interface | Usage consumed by a Run so far                                                                 |
| `MODEL_END_REASON_MESSAGES` | const     | Fixed English sentences for `model_<reason>` and for a kept `output_limit` or `content_filter` |
| `ModelEndReasonMessageKey`  | type      | One key of `MODEL_END_REASON_MESSAGES`                                                         |
| `modelEndReasonMessage`     | function  | The fixed sentence for a stored `endReason`, or `undefined` when unknown                       |
| `ChatItem`                  | type      | One record                                                                                     |
| `ChatItemKind`              | type      | Record kind                                                                                    |
| `ChatItemBody`              | type      | Record body                                                                                    |
| `ChatDelivery`              | type      | How a user message entered a Run: `direct`, `inserted`, `queued`                               |
| `ChatInsertState`           | type      | Whether the model read an inserted message: `read`, `pending`, `unread`                        |
| `ChatAttachment`            | interface | One image on a message                                                                         |
| `ChatPageContext`           | interface | Page the user was on (lightweight card or captured visible outline)                            |
| `ChatPageContextRoute`      | interface | Route rule mapping a Backstage path to page tools and whitelisted query parameters             |
| `MatchedPageContextRoute`   | interface | Result of matching a page path against route rules                                             |
| `ChatReferenceInput`        | type      | Reference attached to a message                                                                |
| `ChatMessageReference`      | type      | Reference stored on a message                                                                  |
| `ChatReferencedEntity`      | interface | Referenced entity read by the backend                                                          |
| `ChatPlan`                  | interface | Agent plan                                                                                     |
| `ChatPlanItemStatus`        | type      | Status of one plan item                                                                        |
| `ChatQueue`                 | interface | Session queue                                                                                  |
| `ChatQueuedMessage`         | interface | Message waiting for the Run to end                                                             |
| `ChatQueuePausedReason`     | type      | Why the queue did not automatically send its next message                                      |
| `ChatShare`                 | interface | One share as seen by the owner. Always has `audience`.                                         |
| `ChatShareAudience`         | type      | `subject` or `signed-in`                                                                       |
| `ChatShareMode`             | type      | `snapshot` or `live`                                                                           |
| `ChatStepModelInput`        | interface | Model input for one Step                                                                       |
| `ChatModelMessage`          | type      | One message in model input                                                                     |
| `ChatTool`                  | interface | Tool offered to the model in a Session (includes optional `onDemand` when deferred)            |
| `ChatToolset`               | interface | Toolset the user can toggle on a Session                                                       |
| `ChatToolResultStatus`      | type      | Tool result status                                                                             |
| `ChatToolDeniedReason`      | type      | Reason a tool call was denied                                                                  |
| `TOOL_RESULT_NOT_KNOWN`     | const     | `errorText` on `tool-output-error` when a tool call outcome is unknown                         |
| `messageIdOfRun`            | function  | Assistant message id created by a Run in the stream                                            |

### Stream Data Chunks

| Export             | Kind      | Purpose                          |
| ------------------ | --------- | -------------------------------- |
| `ChatDataParts`    | interface | Stream data chunks keyed by name |
| `ChatRunData`      | interface | Data of `data-run`               |
| `ChatItemData`     | interface | Data of `data-item`              |
| `ChatNoticeData`   | interface | Data of `data-notice`            |
| `ChatQueueData`    | interface | Data of `data-queue`             |
| `ChatInsertedData` | interface | Data of `data-inserted`          |

### Signals

| Export                      | Kind      | Purpose                                             |
| --------------------------- | --------- | --------------------------------------------------- |
| `AI_CHAT_SIGNAL_CHANNEL`    | const     | Signals channel notifying owners of Session changes |
| `SESSION_SIGNAL_ACTIVITIES` | const     | Activity names emitted on the channel               |
| `SessionSignalActivity`     | type      | One activity name                                   |
| `SessionActivitySignal`     | type      | Payload of one message on the channel               |
| `BACKGROUND_TASK_STATUSES`  | const     | The states of a background task                     |
| `BackgroundTaskStatus`      | type      | State of a background task                          |
| `BackgroundTaskList`        | interface | Response of `GET /background-tasks`                 |
| `BackgroundTaskCounts`      | interface | How many background tasks wait or run               |
| `BackgroundTaskItem`        | type      | A plan, a delegation or a long task of the list     |
| `BackgroundTaskBase`        | interface | What every background task has                      |

### Long Tasks

| Export                             | Kind     | Purpose                                                                                 |
| ---------------------------------- | -------- | --------------------------------------------------------------------------------------- |
| `AsyncTaskSnapshot`                | type     | One long task, returned by dispatch tools and `GET /sessions/{id}/async-tasks/{taskId}` |
| `AsyncTaskStatus`                  | type     | Long task status                                                                        |
| `ASYNC_TASK_STATUSES`              | const    | A2A task statuses plus `unknown`                                                        |
| `AsyncTaskProgress`                | type     | Task progress                                                                           |
| `AsyncTaskArtifact`                | type     | File or page produced by a task                                                         |
| `ASYNC_TASK_CONTRACT_VERSION`      | const    | Long task contract version                                                              |
| `ASYNC_TASK_KIND`                  | const    | `kind` of `AsyncTaskSnapshot`                                                           |
| `ASYNC_TASK_POLL_INITIAL_MS`       | const    | Initial wait before the card polls status                                               |
| `ASYNC_TASK_POLL_MAX_MS`           | const    | Maximum wait between two status polls by the card                                       |
| `isAsyncTaskSnapshot`              | function | Whether a value is an `AsyncTaskSnapshot`                                               |
| `isAsyncTaskStatus`                | function | Whether a value is an `AsyncTaskStatus`                                                 |
| `isTerminalAsyncTaskStatus`        | function | Whether a status is terminal                                                            |
| `publicAsyncTask`                  | function | Safe copy for screens or HTTP responses                                                 |
| `mintAsyncTaskGrant`               | function | Signs a grant                                                                           |
| `verifyAsyncTaskGrant`             | function | Verifies a grant                                                                        |
| `asyncTaskGrantFingerprint`        | function | 64-hex-character SHA-256 of a grant                                                     |
| `AsyncTaskGrantClaims`             | type     | Claims bound inside a grant                                                             |
| `AsyncTaskGrantBinding`            | type     | Claims required by a worker                                                             |
| `AsyncTaskGrantResult`             | type     | Result of `verifyAsyncTaskGrant`                                                        |
| `AsyncTaskGrantFailure`            | type     | Rejection reason from `verifyAsyncTaskGrant`                                            |
| `ASYNC_TASK_GRANT_MAX_TTL_SECONDS` | const    | Maximum grant lifetime in seconds                                                       |

### Validation and Limits

| Export                            | Kind     | Purpose                                                                 |
| --------------------------------- | -------- | ----------------------------------------------------------------------- |
| `isEntityRef`                     | function | Whether text is a catalog entity ref                                    |
| `isHttpUrl`                       | function | Whether a value is an absolute `http:` or `https:` URL                  |
| `isPagePath`                      | function | Whether text is a page path                                             |
| `isReferenceUrl`                  | function | Whether text is valid as a text snippet source link                     |
| `matchPageContextRoute`           | function | Matches a page path against route rules and whitelists query parameters |
| `resolvePageContextRoutes`        | function | Merges operator route rules with built-in Catalog and TechDocs routes   |
| `stripStackTrace`                 | function | Removes lines that look like stack frames                               |
| `BUILT_IN_PAGE_CONTEXT_ROUTES`    | const    | Built-in Catalog and TechDocs page-context route rules                  |
| `MAX_MESSAGE_LENGTH`              | const    | Maximum 8000 characters per message                                     |
| `MAX_TITLE_LENGTH`                | const    | Maximum 200 characters for a Session title                              |
| `MAX_REFERENCES_PER_MESSAGE`      | const    | Maximum 5 references per message                                        |
| `MAX_REFERENCE_TEXT_LENGTH`       | const    | Maximum 4000 characters per text snippet                                |
| `MAX_REFERENCE_TITLE_LENGTH`      | const    | Maximum 200 characters for a text snippet title                         |
| `MAX_REFERENCE_URL_LENGTH`        | const    | Maximum 2000 characters for a text snippet link                         |
| `MAX_PAGE_TITLE_LENGTH`           | const    | Maximum 300 characters for a captured page title                        |
| `MAX_PAGE_SNAPSHOT_LENGTH`        | const    | Hard maximum 8000 characters for a captured page snapshot               |
| `MAX_PAGE_LABEL_LENGTH`           | const    | Maximum 200 characters for `ChatPageContext.label`                      |
| `MAX_PAGE_PARAMS`                 | const    | Maximum 20 entries in `ChatPageContext.params`                          |
| `MAX_PAGE_PARAM_KEY_LENGTH`       | const    | Maximum 64 characters for a key in `ChatPageContext.params`             |
| `MAX_PAGE_PARAM_VALUE_LENGTH`     | const    | Maximum 300 characters for a value in `ChatPageContext.params`          |
| `MAX_PAGE_ACTIONS`                | const    | Maximum 20 action ids in `ChatPageContext.actions`                      |
| `MAX_PAGE_ALERTS`                 | const    | Maximum 10 visible alerts in `ChatPageContext.alerts`                   |
| `MAX_PAGE_ALERT_LENGTH`           | const    | Maximum 500 characters per alert in `ChatPageContext.alerts`            |
| `MAX_PAGE_DIALOGS`                | const    | Maximum 5 visible dialogs in `ChatPageContext.dialogs`                  |
| `MAX_PAGE_DIALOG_LENGTH`          | const    | Maximum 800 characters per dialog in `ChatPageContext.dialogs`          |
| `MAX_PAGE_ROUTE_QUERY_PARAMS`     | const    | Maximum 10 whitelisted query parameters in one route rule               |
| `MAX_PORTAL_PLUGINS`              | const    | At most 100 plugins                                                     |
| `MAX_PORTAL_PAGES`                | const    | At most 100 pages                                                       |
| `MAX_PORTAL_ENTITY_TABS`          | const    | At most 50 entity tabs                                                  |
| `MAX_PORTAL_NAME_LENGTH`          | const    | At most 100 characters for an id or a title                             |
| `MAX_PORTAL_PATH_LENGTH`          | const    | At most 200 characters for a path                                       |
| `MAX_PORTAL_BYTES`                | const    | At most 8 KB for the answer of `describe_portal`                        |
| `DEFAULT_PAGE_SNAPSHOT_MAX_CHARS` | const    | Default maximum 6000 characters for a captured page snapshot            |

```ts
import {
  aiChatSessionReadPermission,
  chatPaths,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';

// 'ai-chat.session.read'
const permission = aiChatSessionReadPermission.name;
// '/sessions/s1'
const path = chatPaths.session('s1');
```

## `@kwkevinchan/backstage-plugin-ai-chat-node`

Extension point and helper functions for writing AI Chat backend modules.

| Export                               | Kind      | Purpose                                                                                                     |
| ------------------------------------ | --------- | ----------------------------------------------------------------------------------------------------------- |
| `aiChatHarnessExtensionPoint`        | const     | Extension point for backend modules                                                                         |
| `aiChatRunItemsExtensionPoint`       | const     | Read-only extension point: the Session Items of one run                                                     |
| `AiChatRunItemsReader`               | interface | `readRunItems({ runId, userRef })`: the items of the run, or `undefined`                                    |
| `AiChatRunItems`                     | interface | The session id, run id and items that `readRunItems` returns                                                |
| `aiChatConversationsExtensionPoint`  | const     | Lazy extension point: list, read and continue the conversations of a user                                   |
| `AiChatConversationsExtensionPoint`  | interface | `getConversations()`: returns a lazy `AiChatConversations` connected after `ai-chat-backend` startup        |
| `AiChatConversations`                | interface | `listSessions`, `getSession`, `getAgent`, `start`, `get`, `follow`, `followQueued`, `cancel`                |
| `AiChatCaller`                       | interface | The verified Backstage credentials of a user                                                                |
| `AiChatRunPolicy`                    | interface | What a run may not do: `readOnly`, `longTasks`, `personalMemory`                                            |
| `AiChatRunSnapshot`                  | interface | Where a run stands, without reasoning, tool input or tool output                                            |
| `AiChatStartResult`                  | type      | `started` with a snapshot, or `queued` behind the active run                                                |
| `AiChatSessionSummary`               | interface | One session of the caller                                                                                   |
| `AiChatSessionTranscript`            | interface | The messages of a session, a page at a time                                                                 |
| `AiChatAgentSummary`                 | interface | One agent, configured or registered by a module                                                             |
| `aiChatModelsExtensionPoint`         | const     | Lazy extension point giving backend modules runtime access to managed LLMs and embeddings                   |
| `AiChatModelsExtensionPoint`         | interface | `getModelsHandle()`: returns a lazy `AiChatModelsHandle` connected after `ai-chat-backend` startup          |
| `AiChatModelsHandle`                 | interface | Runtime handle for `generateText(...)` and `getEmbeddingClient(embeddingId?)`                               |
| `AiChatGenerateTextInput`            | interface | Input to `AiChatModelsHandle.generateText` (`modelId?`, `system?`, `prompt`, `signal?`)                     |
| `AiChatGenerateTextResult`           | interface | Text result returned by `AiChatModelsHandle.generateText`                                                   |
| `aiChatMcpCredentialsExtensionPoint` | const     | Extension point for registering a custom per-user MCP credentials provider                                  |
| `AiChatMcpCredentialsExtensionPoint` | interface | `setCredentialsProvider(provider, options?)`: registers a per-user MCP credentials provider                 |
| `McpCredentialsProvider`             | type      | Resolves per-user `McpCredentialExtras` given `McpCredentialsContext` (`serverId`, `userRef`, `idpToken?`)  |
| `McpCredentialsContext`              | interface | Context passed to `McpCredentialsProvider` (`serverId`, `userRef`, `idpToken?`, `signal?`)                  |
| `McpCredentialExtras`                | interface | Per-user `headers` and `env` overrides injected into an MCP server call                                     |
| `McpCredentialsProviderOptions`      | interface | Options (`personalServers?`) marking MCP servers as strict fail-closed personal mode                        |
| `aiChatTokenExchangeExtensionPoint`  | const     | Lazy extension point giving backend modules RFC 8693 OAuth 2.0 Token Exchange using `aiChat.tokenExchange`  |
| `AiChatTokenExchangeExtensionPoint`  | interface | `getTokenExchangeHandle()`: returns a lazy `AiChatTokenExchangeHandle` wired by `ai-chat-backend`           |
| `AiChatTokenExchangeHandle`          | interface | `exchange(request)`: exchanges a user's IdP subject token for an audience-scoped downstream access token    |
| `AiChatTokenExchangeRequest`         | interface | Input to `AiChatTokenExchangeHandle.exchange` (`subjectToken`, `audience`, optional overrides and `signal`) |
| `AiChatTokenExchangeResult`          | interface | Result returned by `AiChatTokenExchangeHandle.exchange` (`accessToken`, `expiresIn?`, `scope?`)             |
| `AiChatBackendExtensionPoint`        | type      | Extension point type: harness registrations, model/embedding providers, model fetch, external runtimes      |
| `AiChatModelProviders`               | interface | `addModelProvider`: registers a named model provider                                                        |
| `ModelProviderFactory`               | type      | Creates a model for Vercel AI SDK `streamText`                                                              |
| `ModelProviderSettings`              | type      | Settings passed to a model provider (including optional `auth` and `fetch`)                                 |
| `DEFAULT_MODEL_PROVIDER`             | const     | Built-in provider id used when `provider` is omitted                                                        |
| `AiChatModelFetch`                   | interface | `setModelFetch`: registers an optional custom `fetch` used for LLM, embedding, and OAuth 2.0 token requests |
| `AiChatEmbeddingProviders`           | interface | `addEmbeddingProvider`: registers a named embedding provider                                                |
| `AiChatEmbeddingClient`              | interface | Embedding client (`dimensions`, `embed(texts)`) returned by `getEmbeddingClient` or custom factories        |
| `EmbeddingProviderFactory`           | type      | Creates an AI SDK `EmbeddingModel` or `AiChatEmbeddingClient` for `aiChat.embedding` / `aiChat.embeddings`  |
| `EmbeddingProviderSettings`          | type      | Settings passed to an embedding provider (including `dimensions`, optional `auth`, and `fetch`)             |
| `ProviderAuthConfig`                 | type      | Dynamic provider authentication configuration (currently `OAuth2ClientCredentialsAuthConfig`)               |
| `OAuth2ClientCredentialsAuthConfig`  | interface | Configuration for OAuth 2.0 `client_credentials` token acquisition                                          |
| `OAuth2ClientCredentialsOptions`     | interface | Runtime options (`fetchImpl`, `timeoutMs`, `now`) for `createOAuth2ClientCredentialsFetch`                  |
| `createOAuth2ClientCredentialsFetch` | function  | Creates an OAuth 2.0 `client_credentials` `fetch` with caching, single-flight, skew refresh, and 401 retry  |
| `readProviderAuthConfig`             | function  | Reads and validates `auth` from Backstage `Config`, enforcing mutual exclusion with `apiKey`                |
| `AiChatAgentRuntimes`                | interface | `addAgentRuntime`: registers an external runtime                                                            |
| `AgentRuntime`                       | interface | External Agent or workflow runtime                                                                          |
| `AgentRuntimeCapabilities`           | type      | Capabilities declared by an external runtime, such as images and inserted messages                          |
| `AgentRuntimeTurnInput`              | type      | Input passed to `runTurn` for one user message                                                              |
| `ExternalRuntimeEvent`               | type      | Events produced by `runTurn`                                                                                |
| `ExternalRuntimeAsyncTaskStatus`     | type      | Long task status handed off by an external runtime                                                          |
| `DEFAULT_AGENT_RUNTIME`              | const     | Built-in runtime used when `runtime` is omitted: local harness loop                                         |
| `assertSafeExternalUrl`              | function  | Checks outbound URL safety and blocks internal networks                                                     |
| `safeExternalFetch`                  | function  | `fetch` that re-checks every redirect                                                                       |
| `createSafeExternalFetch`            | function  | Wraps a `fetch` to re-check every redirect                                                                  |
| `SafeExternalUrlOptions`             | type      | Options for URL safety checks                                                                               |
| `SafeExternalFetchOptions`           | type      | Options for `safeExternalFetch`                                                                             |
| `DnsLookupFn`                        | type      | DNS lookup function used by `assertSafeExternalUrl`                                                         |
| `isDelegatedRequest`                 | function  | Whether a verified user request comes with a delegated credential, which must not change anything           |
| `isBlockedIpAddress`                 | function  | Whether an IP address is loopback, private, link-local, or reserved                                         |
| `urlForLog`                          | function  | Strips credentials, query, and fragment from a URL before logging                                           |
| `sanitizeErrorForLog`                | function  | Masks secrets and Bearer tokens in errors before logging                                                    |

A run that `AiChatConversations.start` makes is delegated, whatever the credentials are: it cannot approve a call, and a call that needs an approval waits for the user in the chat page, also in a session where the user turned on automatic approval of tasks. Only the sessions of the caller can be reached; a session another user shared looks like a session that does not exist. A message to a session with an active run is queued (`onBusy: 'reject'` refuses it), and the queued run keeps its policy. With `personalMemory: 'deny'`, context providers see `StepContext.personalMemory` and `onRunEnd` hooks see `RunSummary.personalMemory`, and the memory module leaves the run out. A run policy is enforced by the loop of the AI chat, not by an external agent runtime.

The following 25 exports are re-exported from `@kwkevinchan/ai-chat-harness` (see the harness tables above): `AgentDefinition`, `AiChatHarnessExtensionPoint`, `BeforeToolCallDecision`, `ContextProvider`, `HookName`, `Hooks`, `Item`, `ModelChunk`, `ModelClient`, `ModelFailureReason`, `ModelFinishReason`, `ModelImage`, `ModelImageData`, `ModelInput`, `ModelMessage`, `ModelStreamOptions`, `ModelToolCall`, `PlanningMode`, `RunSummary`, `Skill`, `SkillProvider`, `StepContext`, `ToolCall`, `ToolDescriptor`, `ToolResult`.

For authentication schemes beyond static `apiKey` and built-in OAuth 2.0 `client_credentials` (such as mTLS, AWS SigV4, cloud Managed Identity, or custom token exchange), inject a custom `fetch` through `setModelFetch` (or wrap `fetch` inside a custom `addModelProvider` / `addEmbeddingProvider` factory):

```ts
import { createBackendModule } from '@backstage/backend-plugin-api';
import { aiChatHarnessExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';

export const customAuthModule = createBackendModule({
  pluginId: 'ai-chat',
  moduleId: 'custom-model-auth',
  register(env) {
    env.registerInit({
      deps: { aiChat: aiChatHarnessExtensionPoint },
      async init({ aiChat }) {
        aiChat.setModelFetch(async (input, init) => {
          const headers = new Headers(init?.headers);
          headers.set('x-corp-signature', await signRequest(input, init));
          return fetch(input, { ...init, headers });
        });
      },
    });
  },
});
```

```ts
import { createBackendModule } from '@backstage/backend-plugin-api';
import { aiChatHarnessExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';

export const teamContextModule = createBackendModule({
  pluginId: 'ai-chat',
  moduleId: 'team-context',
  register(env) {
    env.registerInit({
      deps: { aiChat: aiChatHarnessExtensionPoint },
      async init({ aiChat }) {
        aiChat.addContextProvider({
          id: 'team',
          provide: () => 'The platform team owns this Backstage.',
        });
      },
    });
  },
});
```

## `@kwkevinchan/backstage-plugin-ai-chat-react`

Components and APIs for other frontend plugins: opening the side panel, adding result components, and adding reference sources.

| Export                         | Kind      | Purpose                                                                                    |
| ------------------------------ | --------- | ------------------------------------------------------------------------------------------ |
| `AiChatLauncher`               | function  | Button that opens the side panel                                                           |
| `AiChatLauncherProps`          | interface | Props of `AiChatLauncher`                                                                  |
| `AiChatLaunchRequest`          | interface | Content passed when opening the panel: prompt, entity, references                          |
| `AiChatPanelApi`               | interface | Side panel API: open, close, subscribe to open state                                       |
| `aiChatPanelApiRef`            | const     | API ref of the side panel                                                                  |
| `useAiChatPanel`               | function  | Opens or closes the side panel and reads whether it is open                                |
| `PageContextContribution`      | interface | Structured page context contributed by a mounted plugin component                          |
| `PageContextProvider`          | type      | Static `PageContextContribution` or lazy callback evaluated on demand                      |
| `AiChatPageContextApi`         | interface | Optional registry API collecting mounted page context providers in innermost-first order   |
| `aiChatPageContextApiRef`      | const     | API ref of the page context registry                                                       |
| `useAiChatPageContext`         | function  | Registers static or lazy page context while mounted and clears it automatically on unmount |
| `AiChatToolResult`             | interface | Result component for one action (with optional `pinResultOutsideSteps` for visual outputs) |
| `AiChatToolResultProps`        | interface | Call data passed to a result component                                                     |
| `AiChatToolResultStatus`       | type      | Call status seen by a result component                                                     |
| `AiChatToolResultsApi`         | interface | Looks up result components (`getComponent`) and registrations (`getResult`) by action id   |
| `aiChatToolResultsApiRef`      | const     | API ref of the result components registry                                                  |
| `AiChatReferenceSource`        | interface | Source of references, such as documentation pages                                          |
| `AiChatReferenceSourceProps`   | interface | Props passed to a reference source component                                               |
| `AiChatReferenceSourcesApi`    | interface | Reference sources across plugins in registration order                                     |
| `aiChatReferenceSourcesApiRef` | const     | API ref of the reference sources registry                                                  |
| `AiChatSafeLink`               | function  | Safe link component for URLs inside action output                                          |
| `AiChatSafeLinkProps`          | interface | Props of `AiChatSafeLink`                                                                  |
| `AsyncTaskResult`              | function  | Renders a long task and refreshes until it finishes                                        |
| `asyncTaskToolResults`         | function  | Result components for `aiChat.asyncTasks` dispatch actions                                 |
| `AsyncTaskActions`             | interface | Optional sign-in-again actions for `AsyncTaskResult`                                       |
| `AsyncTaskActionsContext`      | const     | Context that carries those actions. Default hides the button                               |
| `AsyncTaskActionsProvider`     | function  | Provides `AsyncTaskActions` to the result card                                             |
| `useAsyncTaskActions`          | function  | Reads the current `AsyncTaskActions`                                                       |

```tsx
import { useAiChatPanel } from '@kwkevinchan/backstage-plugin-ai-chat-react';

export function AskButton() {
  const panel = useAiChatPanel();
  return (
    <button onClick={() => panel.open({ prompt: 'Why did the build fail?' })}>
      Ask
    </button>
  );
}
```

## `@kwkevinchan/backstage-plugin-ai-chat-react/alpha`

Blueprints for the New Frontend System. The other 5 exports are identical to the main entrypoint.

| Export                           | Kind      | Purpose                                                       |
| -------------------------------- | --------- | ------------------------------------------------------------- |
| `AiChatToolResultBlueprint`      | const     | Adds a result component for one action                        |
| `AiChatReferenceSourceBlueprint` | const     | Adds a source to the Add Reference menu                       |
| `asyncTaskToolResultBlueprints`  | function  | One blueprint per dispatch action rendering `AsyncTaskResult` |
| `aiChatReactTranslationRef`      | const     | Sentences of this package, to change or to add a language     |
| `AiChatToolResult`               | interface | Same as main entrypoint                                       |
| `AiChatToolResultProps`          | interface | Same as main entrypoint                                       |
| `AiChatToolResultStatus`         | type      | Same as main entrypoint                                       |
| `AiChatReferenceSource`          | interface | Same as main entrypoint                                       |
| `AiChatReferenceSourceProps`     | interface | Same as main entrypoint                                       |

```tsx
import type { AiChatToolResultProps } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { AiChatToolResultBlueprint } from '@kwkevinchan/backstage-plugin-ai-chat-react/alpha';

function CreateIssueResult(props: AiChatToolResultProps) {
  return <span>{props.status}</span>;
}

export const createIssueResult = AiChatToolResultBlueprint.make({
  name: 'create-issue',
  params: { actionId: 'github:create-issue', component: CreateIssueResult },
});
```

## `@kwkevinchan/backstage-plugin-ai-chat`

Frontend plugin: chat page, side panel, and entity page tab.

| Export                               | Kind      | Purpose                                                                                             |
| ------------------------------------ | --------- | --------------------------------------------------------------------------------------------------- |
| `aiChatPlugin`                       | const     | Plugin for the legacy frontend system                                                               |
| `AiChatPage`                         | const     | Chat page: Session list, active Session, and composer                                               |
| `AiChatPanel`                        | function  | Side panel                                                                                          |
| `EntityAiChatContent`                | const     | Entity page tab: lists Sessions bound to the entity                                                 |
| `AiChatApi`                          | interface | Client API for the backend                                                                          |
| `aiChatApiRef`                       | const     | API ref for the backend client                                                                      |
| `aiChatIdpTokenApiRef`               | const     | API ref the app binds to its own OIDC auth API. One method: `getAccessToken`                        |
| `AiChatIdpTokenApi`                  | interface | Identity-provider token source. Optional; the chat starts without it                                |
| `createAiChatToolResultsApi`         | function  | Builds the result components API from plugin components (legacy frontend system)                    |
| `createAiChatReferenceSourcesApi`    | function  | Builds the Add Reference menu sources API (legacy frontend system)                                  |
| `ChatMemory`                         | interface | Personal memory record returned by `/api/ai-chat/memories`                                          |
| `ChatMemoryKind`                     | type      | Personal memory retention tier (`'short_term' \| 'long_term'`)                                      |
| `ChatMemorySource`                   | type      | Origin of a personal memory (`'stated' \| 'inferred'`)                                              |
| `CreateChatMemoryRequest`            | interface | Request body for creating a personal memory                                                         |
| `UpdateChatMemoryRequest`            | interface | Request body for updating a personal memory                                                         |
| `McpOAuthServerStatus`               | type      | Per-user OAuth connection status for an MCP server                                                  |
| `McpOAuthServer`                     | interface | OAuth-enabled MCP server entry returned by `GET /mcp/servers`                                       |
| `StartMcpOAuthRequest`               | interface | Request body for `POST /mcp/servers/{serverId}/oauth/start`                                         |
| `StartMcpOAuthResponse`              | interface | Response body for `POST /mcp/servers/{serverId}/oauth/start`                                        |
| `A2AOAuthTargetStatus`               | type      | Per-user OAuth connection status for an A2A target (`connected`, `disconnected`, `reauth_required`) |
| `A2AOAuthTarget`                     | interface | OAuth-enabled A2A target entry returned by `GET /a2a/targets`                                       |
| `StartA2AOAuthRequest`               | interface | Request body for `POST /a2a/targets/{targetId}/oauth/start`                                         |
| `StartA2AOAuthResponse`              | interface | Response body for `POST /a2a/targets/{targetId}/oauth/start`                                        |
| `ChatMemoryListResponse`             | interface | Response from `GET /api/ai-chat/memories` with optional usage and capability metadata               |
| `ChatMemoryOrganizeSource`           | interface | Source memory snapshot returned in a memory organization preview item                               |
| `ChatMemoryOrganizePreviewChange`    | type      | Single proposed merge, rewrite, or delete change from organization preview                          |
| `ChatMemoryOrganizePreview`          | interface | Preview payload returned by `POST /api/ai-chat/memories/organize/preview`                           |
| `ChatMemoryOrganizeApplySource`      | interface | Source `{ id, revision }` reference submitted to organization apply                                 |
| `ChatMemoryOrganizeApplyChange`      | type      | Single approved change submitted to `POST /api/ai-chat/memories/organize/apply`                     |
| `ApplyChatMemoryOrganizationRequest` | interface | Request body for `POST /api/ai-chat/memories/organize/apply`                                        |
| `ApplyChatMemoryOrganizationResult`  | type      | Applied memory list with usage or 409 conflict result with `conflictIndices`                        |

```tsx
import { Route } from 'react-router-dom';
import { AiChatPage } from '@kwkevinchan/backstage-plugin-ai-chat';

const routes = <Route path="/ai-chat" element={<AiChatPage />} />;
```

## `@kwkevinchan/backstage-plugin-ai-chat/alpha`

| Export                 | Kind                        | Purpose                                               |
| ---------------------- | --------------------------- | ----------------------------------------------------- |
| `default`              | `OverridableFrontendPlugin` | Plugin for the New Frontend System                    |
| `aiChatTranslationRef` | const                       | Sentences of the chat, to change or to add a language |

Extensions provided by the plugin: `api:ai-chat`, `api:ai-chat/panel`, `api:ai-chat/reference-sources`, `api:ai-chat/tool-results`, `app-root-element:ai-chat/panel`, `entity-content:ai-chat/entity-ai-chat`, `page:ai-chat`.

```ts
import aiChatPlugin from '@kwkevinchan/backstage-plugin-ai-chat/alpha';

export const features = [aiChatPlugin];
```

## `@kwkevinchan/backstage-plugin-ai-chat-backend`

Backend plugin, two built-in modules, and permission policy conditions.

| Export                                   | Kind           | Purpose                                                                                              |
| ---------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------- |
| `default`                                | BackendFeature | Backend plugin `ai-chat`                                                                             |
| `aiChatNotificationsModule`              | BackendFeature | Sends a Backstage notification to the owner when a Run is marked `expired`                           |
| `aiChatSignalsModule`                    | BackendFeature | Publishes Session changes on channel `ai-chat` when Signals backend is installed                     |
| `aiChatSessionConditions`                | const          | Conditions for `ai-chat.session.read`: `isSessionOwner`, `isSharedWith`, `isSharedWithSignedInUsers` |
| `createAiChatConditionalDecision`        | const          | Wraps `ai-chat.session.read` conditions into a CONDITIONAL decision                                  |
| `aiChatToolsetConditions`                | const          | Condition `isToolset` for `ai-chat.toolset.use`                                                      |
| `createAiChatToolsetConditionalDecision` | const          | Wraps `ai-chat.toolset.use` conditions into a CONDITIONAL decision                                   |
| `SessionAccess`                          | type           | Session view seen by conditions: owner and shares                                                    |
| `SessionAccessQuery`                     | type           | Query fragment produced by session conditions                                                        |
| `ToolsetAccess`                          | type           | Toolset view seen by conditions                                                                      |
| `ToolsetAccessQuery`                     | type           | Query fragment produced by toolset conditions                                                        |

For condition usage and complete permission policy examples, see [Permission Policy Examples](reference/permissions.md#permission-policy-examples).

```ts
const backend = createBackend();
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
```

## `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`

Registers external runtime `a2a`. When `aiChat.a2a.targets` is set, also registers actions `a2a:send-message` and `a2a:get-task`.

| Export                        | Kind           | Purpose                                                                                                                   |
| ----------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `default`                     | BackendFeature | Backend module `ai-chat` / `a2a`                                                                                          |
| `aiChatA2AModule`             | BackendFeature | Same as `default`                                                                                                         |
| `A2A_RUNTIME_ID`              | const          | Runtime id: `a2a`                                                                                                         |
| `createA2AAgentRuntime`       | function       | Creates the A2A `AgentRuntime`                                                                                            |
| `A2AAgentRuntimeDeps`         | type           | Optional dependencies of `createA2AAgentRuntime`                                                                          |
| `parseA2ARuntimeOptions`      | function       | Parses and validates A2A `runtimeOptions`                                                                                 |
| `A2ARuntimeOptions`           | type           | Parsed `runtimeOptions`                                                                                                   |
| `A2AAuthOptions`              | type           | Auth settings for A2A endpoints (`bearer`, `apiKey`, `oauth2-client-credentials`, `oauth2-token-exchange`, `oauth2-user`) |
| `A2ATokenExchangeAuthOptions` | type           | RFC 8693 token exchange auth settings for an A2A target                                                                   |
| `A2AOAuthUserAuthOptions`     | type           | Per-user OAuth 2.1 Authorization Code + PKCE auth settings for an A2A target                                              |
| `A2AOAuthGlobalConfig`        | type           | Global per-user A2A OAuth settings (`encryptionKey`, `redirectUri`, `frontendReturnBaseUrl`)                              |
| `A2AAuthRequiredError`        | class          | Error raised when an `oauth2-user` A2A target requires interactive user authorization                                     |
| `readA2ATargetsFromConfig`    | function       | Reads `aiChat.a2a.targets.<id>`                                                                                           |
| `A2AActionTarget`             | type           | One allowed A2A target                                                                                                    |
| `registerA2AActions`          | function       | Registers `a2a:send-message` (write), `a2a:get-task` (read-only), and `a2a:cancel-task` (write)                           |
| `RegisterA2AActionsDeps`      | type           | Dependencies of `registerA2AActions`                                                                                      |
| `assertSafeA2AUrl`            | function       | Checks A2A URL safety                                                                                                     |
| `SafeUrlOptions`              | type           | Options for URL safety checks                                                                                             |
| `DnsLookupFn`                 | type           | Re-exported from `ai-chat-node`                                                                                           |

```ts
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a'));
```

## `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`

Registers external runtime `workflow-webhook`: waits synchronously first, then switches to a long task on timeout.

| Export                         | Kind           | Purpose                                                  |
| ------------------------------ | -------------- | -------------------------------------------------------- |
| `default`                      | BackendFeature | Backend module `ai-chat` / `workflow`                    |
| `aiChatWorkflowModule`         | BackendFeature | Same as `default`                                        |
| `WORKFLOW_WEBHOOK_RUNTIME_ID`  | const          | Runtime id: `workflow-webhook`                           |
| `createWorkflowWebhookRuntime` | function       | Creates the workflow webhook `AgentRuntime`              |
| `WorkflowWebhookRuntimeDeps`   | type           | Optional dependencies of `createWorkflowWebhookRuntime`  |
| `parseWorkflowRuntimeOptions`  | function       | Parses and validates `workflow-webhook` `runtimeOptions` |
| `WorkflowRuntimeOptions`       | type           | Parsed `runtimeOptions`                                  |
| `WorkflowAuthOptions`          | type           | Static auth settings for webhook endpoints               |
| `assertSafeWorkflowUrl`        | function       | Checks webhook URL safety                                |
| `SafeUrlOptions`               | type           | Options for URL safety checks                            |
| `DnsLookupFn`                  | type           | Re-exported from `ai-chat-node`                          |

```ts
backend.add(
  import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow'),
);
```

## `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`

Registers external runtime `dify`, calling `/v1/chat-messages` on a Dify Chat App.

| Export                    | Kind           | Purpose                                               |
| ------------------------- | -------------- | ----------------------------------------------------- |
| `default`                 | BackendFeature | Backend module `ai-chat` / `dify`                     |
| `aiChatDifyModule`        | BackendFeature | Same as `default`                                     |
| `DIFY_RUNTIME_ID`         | const          | Runtime id: `dify`                                    |
| `createDifyAgentRuntime`  | function       | Creates the Dify `AgentRuntime`                       |
| `DifyAgentRuntimeDeps`    | type           | Optional dependencies of `createDifyAgentRuntime`     |
| `parseDifyRuntimeOptions` | function       | Parses and validates `dify` `runtimeOptions`          |
| `DifyRuntimeOptions`      | type           | Parsed `runtimeOptions`                               |
| `DifyResponseMode`        | type           | Response mode sent to Dify: `streaming` or `blocking` |
| `assertSafeDifyUrl`       | function       | Checks Dify API URL safety                            |
| `SafeUrlOptions`          | type           | Options for URL safety checks                         |
| `DnsLookupFn`             | type           | Re-exported from `ai-chat-node`                       |

```ts
backend.add(
  import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify'),
);
```

## `@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation`

Registers a Temporal-backed `DelegationWorkflowClient` on `aiChatDelegationExtensionPoint` using `@temporalio/client`.

| Export                            | Kind           | Purpose                                                         |
| --------------------------------- | -------------- | --------------------------------------------------------------- |
| `default`                         | BackendFeature | Backend module `ai-chat` / `temporal-delegation`                |
| `aiChatTemporalDelegationModule`  | BackendFeature | Same as `default`                                               |
| `TemporalDelegationClient`        | class          | `DelegationWorkflowClient` implementation backed by Temporal    |
| `TemporalDelegationClientOptions` | interface      | Constructor options for `TemporalDelegationClient`              |
| `TemporalDelegationConfig`        | interface      | Resolved `aiChat.delegation.temporal` configuration             |
| `TemporalClientLike`              | interface      | Minimal Temporal client interface for testing and injection     |
| `readTemporalDelegationConfig`    | function       | Reads and validates `aiChat.delegation.temporal` from Backstage |

```ts
backend.add(
  import(
    '@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation'
  ),
);
```

## HTTP Routes

Paths are relative to `/api/ai-chat`. For request, response, and error details of each route, see the [HTTP API Reference](reference/http-api.md). `yarn check:docs` verifies that this table matches `plugins/ai-chat-backend/src/schema/openapi.yaml`.

| Method   | Path                                                     | Purpose                                                                       |
| -------- | -------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `GET`    | `/sessions`                                              | List the caller's Sessions                                                    |
| `POST`   | `/sessions`                                              | Create a Session                                                              |
| `GET`    | `/sessions/{id}`                                         | Read Session records and any active Run                                       |
| `PATCH`  | `/sessions/{id}`                                         | Update title, pinned, archived, or toolsets                                   |
| `DELETE` | `/sessions/{id}`                                         | Delete a Session                                                              |
| `GET`    | `/sessions/{id}/tools`                                   | List tools offered to the model in a Session                                  |
| `GET`    | `/sessions/{id}/async-tasks/{taskId}`                    | Read one long task                                                            |
| `POST`   | `/sessions/{id}/async-tasks`                             | Start one long task from the direct-start form                                |
| `POST`   | `/sessions/{id}/async-tasks/{taskId}/reauth`             | Sign in again for a task waiting on authorization                             |
| `GET`    | `/background-tasks`                                      | List the background tasks of the caller in all Sessions                       |
| `GET`    | `/share-recipients`                                      | Search users and groups a Session may be shared with                          |
| `GET`    | `/sessions/{id}/shares`                                  | List shares                                                                   |
| `POST`   | `/sessions/{id}/shares`                                  | Create a share                                                                |
| `PATCH`  | `/sessions/{id}/shares/{shareId}`                        | Update a share                                                                |
| `DELETE` | `/sessions/{id}/shares/{shareId}`                        | Revoke a share                                                                |
| `POST`   | `/sessions/{id}/fork`                                    | Fork a Session                                                                |
| `GET`    | `/expired-sessions`                                      | List the caller's expired Sessions                                            |
| `GET`    | `/expired-sessions/{id}`                                 | Read one expired Session                                                      |
| `POST`   | `/expired-sessions/{id}/fork`                            | Fork an expired Session                                                       |
| `GET`    | `/toolsets`                                              | List usable toolsets                                                          |
| `GET`    | `/input-config`                                          | Read what a message may include                                               |
| `POST`   | `/sessions/{id}/attachments`                             | Upload an image                                                               |
| `GET`    | `/sessions/{id}/attachments/{attachmentId}`              | Read an image                                                                 |
| `DELETE` | `/sessions/{id}/attachments/{attachmentId}`              | Delete an unused image                                                        |
| `POST`   | `/sessions/{id}/runs`                                    | Send a message, start a Run, and return a stream                              |
| `POST`   | `/sessions/{id}/runs/{runId}/messages`                   | Insert a message into a running Run                                           |
| `GET`    | `/sessions/{id}/runs/{runId}/model-inputs`               | Read model inputs for each Step                                               |
| `POST`   | `/sessions/{id}/runs/{runId}/cancel`                     | Request a Run to stop                                                         |
| `POST`   | `/sessions/{id}/runs/{runId}/retry`                      | Retry the last Run using already collected tool results                       |
| `POST`   | `/sessions/{id}/tool-calls/{callId}/decision`            | Approve or deny a tool call                                                   |
| `POST`   | `/sessions/{id}/resume`                                  | Resume a Run whose tool calls all have decisions                              |
| `GET`    | `/sessions/{id}/queue`                                   | Read the queue                                                                |
| `POST`   | `/sessions/{id}/queue`                                   | Add a message to the queue                                                    |
| `PUT`    | `/sessions/{id}/queue/order`                             | Reorder the queue                                                             |
| `POST`   | `/sessions/{id}/queue/resume`                            | Immediately send the first message of a paused queue                          |
| `PATCH`  | `/sessions/{id}/queue/{queuedId}`                        | Update a queued message                                                       |
| `DELETE` | `/sessions/{id}/queue/{queuedId}`                        | Remove a queued message                                                       |
| `POST`   | `/sessions/{id}/queue/{queuedId}/send-now`               | Stop the active Run and send this queued message                              |
| `POST`   | `/sessions/{id}/queue/{queuedId}/insert`                 | Move a queued message into a running Run                                      |
| `GET`    | `/sessions/{id}/stream`                                  | Follow an active Run                                                          |
| `POST`   | `/sessions/{id}/delegations/draft`                       | Draft an isolated execution plan for a delegated run                          |
| `GET`    | `/sessions/{id}/delegations/drafts`                      | List awaiting-confirmation delegation drafts of a Session                     |
| `POST`   | `/sessions/{id}/delegations/drafts/{draftId}/authorize`  | Begin OAuth 2.0 Authorization Code + PKCE offline authorization for a draft   |
| `GET`    | `/delegations/oauth/callback`                            | Complete OAuth 2.0 PKCE callback, seal refresh token, and start the workflow  |
| `POST`   | `/sessions/{id}/delegations/drafts/{draftId}/confirm`    | Confirm a delegation draft and start the external delegation workflow         |
| `POST`   | `/sessions/{id}/delegations/drafts/{draftId}/reject`     | Reject an awaiting delegation draft                                           |
| `GET`    | `/sessions/{id}/delegations`                             | List external delegation workflows belonging to a Session                     |
| `POST`   | `/sessions/{id}/delegations/{delegationId}/approve-step` | Approve or reject a step awaiting approval in an external delegation workflow |
| `POST`   | `/sessions/{id}/delegations/{delegationId}/messages`     | Append an owner follow-up message to a running external delegation workflow   |
| `POST`   | `/sessions/{id}/delegations/{delegationId}/stop`         | Stop an active or queued external delegation workflow                         |
| `GET`    | `/mcp/servers`                                           | List OAuth-enabled MCP servers and the caller's connection status             |
| `POST`   | `/mcp/servers/{serverId}/oauth/start`                    | Start an OAuth 2.1 Authorization Code + PKCE flow for an MCP server           |
| `GET`    | `/mcp/oauth/callback`                                    | Complete an MCP OAuth 2.1 callback, encrypt tokens, and redirect back         |
| `DELETE` | `/mcp/servers/{serverId}/oauth`                          | Disconnect an MCP server for the caller and best-effort revoke tokens         |

### Optional Module Routes

When `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory` is installed, it mounts the following user-only routes under `/api/ai-chat` (outside the core OpenAPI spec) and registers the `memory.list`, `memory.save`, `memory.update`, and `memory.delete` Backstage Actions:

- `GET /api/ai-chat/memories`: List the caller's own personal memories along with usage metadata (`limit`, `longTermCount`, `longTermInjectedCount`, `pinnedCount`, `coreUsedChars`, `coreMaxChars`, `organizeEnabled`) (user credentials only; rejects service principals).
- `POST /api/ai-chat/memories`: Create a stated personal memory for the caller (`content`, optional `kind`, optional `pinned`; `201`, returns `400` on invalid content/kind/pinned combination, `409` when `maxMemoriesPerUser` is reached).
- `PATCH /api/ai-chat/memories/:id`: Update `content`, `kind`, and/or `pinned` on one of the caller's own memories (`200`, returns `400` on invalid/empty patch, `404` when missing or owned by another user).
- `DELETE /api/ai-chat/memories/:id`: Delete one of the caller's own memories (`204`, returns `404` when missing or owned by another user).
- `POST /api/ai-chat/memories/organize/preview`: Propose merges, rewrites, and deletions for the caller's personal memories without modifying storage (`200`, returns `503` when unavailable or model output is invalid).
- `POST /api/ai-chat/memories/organize/apply`: Atomically validate content revisions and apply user-approved organization changes (`200` with the updated list and usage metadata, `400` on invalid input, `409` with `conflictIndices` when any source memory changed or disappeared, `503` when unavailable).

When `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a` is installed with `aiChat.a2a.oauth.encryptionKey`, it mounts the following A2A OAuth 2.1 routes under `/api/ai-chat` (defined in `plugins/ai-chat-backend-module-a2a/src/schema/openapi.yaml`, outside the core OpenAPI spec):

- `GET /api/ai-chat/a2a/targets`: List `oauth2-user` A2A targets and the caller's personal connection state (`connected`, `disconnected`, `reauth_required`).
- `POST /api/ai-chat/a2a/targets/:targetId/oauth/start`: Start the OAuth 2.1 Authorization Code + PKCE flow for one user and A2A target (optional `redirectAfter`, `externalTaskId`).
- `GET /api/ai-chat/a2a/oauth/callback`: OAuth callback route without a token that atomically consumes `state`, requires the user cookie of the user who started the flow, verifies RFC 9207 `iss`, encrypts tokens at rest, and redirects back with `?a2aAuthConnected=` or `?a2aAuthError=`.
- `DELETE /api/ai-chat/a2a/targets/:targetId/oauth`: Best-effort RFC 7009 token revocation and deletion of the caller's stored tokens for one target (`204`).

## Permissions and Config Keys

- For the 3 permissions and the routes each gates, see the [Permissions Reference](reference/permissions.md).
- For every `aiChat` config key, see the [Configuration Reference](reference/configuration.md).

## Keeping This Page Accurate

- After changing public exports, run `yarn build:api-reports` to update the API reports, then update the tables and export counts on this page.
- After changing routes in `openapi.yaml`, update the HTTP routes table on this page and the [HTTP API Reference](reference/http-api.md).
- `yarn check:docs` verifies export counts and the routes table.
