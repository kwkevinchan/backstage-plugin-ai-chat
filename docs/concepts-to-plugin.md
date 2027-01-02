# Concepts Map

English | [繁體中文](zh-TW/concepts-to-plugin.md)

Follow the [glossary](glossary.md) for every term.

This page answers one question: for each concept in the [AI Chat primer](primer.md), which config key, HTTP route, permission and frontend component applies? The page uses the terms of the primer. It only names each concept and does not explain it again.

- [How to read the tables](#how-to-read-the-tables)
- [Configuration: model, Agent, tools](#configuration-model-agent-tools)
- [Control: tool policy, approval, permission](#control-tool-policy-approval-permission)
- [Session, Run, Step](#session-run-step)
- [Input while a Run is active](#input-while-a-run-is-active)
- [Share, fork, retention](#share-fork-retention)
- [Long tasks and external AgentRuntimes](#long-tasks-and-external-agentruntimes)
- [Backend modules and the extension point](#backend-modules-and-the-extension-point)
- [What the plugin does not do](#what-the-plugin-does-not-do)

## How to read the tables

- **Config keys** are all under `aiChat`. For example, `maxSteps` is `aiChat.maxSteps`. [`config.d.ts`](../plugins/ai-chat-backend/config.d.ts) describes each key.
- **Routes** are all under `/api/ai-chat`. [`openapi.yaml`](../plugins/ai-chat-backend/src/schema/openapi.yaml) has the full specification of the routes.
- The **Check** column tells what the backend checks on this route:
  - "Owner": only the owner of the Session can do it, and the backend also asks `ai-chat.session.read`. Other users or a denied read get 404, the same as for a Session that does not exist.
  - "Read": `ai-chat.session.read`. If the permission framework is off, the owner and the users that the Session is shared with can do it.
  - "Owner read": the backend first asks `ai-chat.session.read`, and then checks that the user is the owner.
- The **Frontend** column names only the components and APIs that the packages export. It does not list the internal components of the page.

## Configuration: model, Agent, tools

| Concept                    | Config key                                         | Route                                                       | Permission            | Frontend                                                  |
| -------------------------- | -------------------------------------------------- | ----------------------------------------------------------- | --------------------- | --------------------------------------------------------- |
| Model                      | `llm`, `models.<id>`                               | —                                                           | —                     | —                                                         |
| Whether images can be sent | `llm.images`, `models.<id>.images`, `input.images` | `GET /input-config`                                         | —                     | —                                                         |
| Agent                      | `agents.<id>`, `systemPrompt`                      | `agentId` of `POST /sessions`                               | —                     | —                                                         |
| Toolset                    | `toolsets.<id>`                                    | `GET /toolsets`; `enabledToolsets` of `PATCH /sessions/:id` | `ai-chat.toolset.use` | —                                                         |
| Current tools of a Session | —                                                  | `GET /sessions/:id/tools` (owner)                           | `ai-chat.toolset.use` | —                                                         |
| Backstage action           | `toolsets.<id>.actions`, `toolsets.<id>.exclude`   | —                                                           | —                     | —                                                         |
| MCP server                 | `mcpServers.<id>`, `mcp.boundarySecret`            | —                                                           | —                     | —                                                         |
| Skill                      | `skills.directories`, `agents.<id>.skills`         | —                                                           | —                     | —                                                         |
| Tool output                | `maxToolOutputChars`, `toolOutput`                 | —                                                           | —                     | `AiChatToolResultBlueprint`, `createAiChatToolResultsApi` |

- The model API key stays in the backend only. The frontend reads the input limits from `GET /input-config`: the image switch and limits, and the limits for inserted messages, the queue and references.
- `GET /toolsets` lists only the toolsets for which the user has `ai-chat.toolset.use`.
- Each tool call has one row that shows the status, the title, and the raw input and output. To add a result component for an action, the new frontend system uses `AiChatToolResultBlueprint` from `@kwkevinchan/backstage-plugin-ai-chat-react/alpha`. The legacy frontend system replaces the API with `createAiChatToolResultsApi`. The result component shows under that row and does not replace the approval card.

## Control: tool policy, approval, permission

| Concept                 | Config key                      | Route                                            | Check                           | Audit event                           |
| ----------------------- | ------------------------------- | ------------------------------------------------ | ------------------------------- | ------------------------------------- |
| Tool policy             | `policy`                        | —                                                | —                               | —                                     |
| egress                  | `toolsets.<id>.egress`          | —                                                | —                               | —                                     |
| Read-only MCP tools     | `mcpServers.<id>.readOnlyTools` | —                                                | —                               | —                                     |
| Approval                | —                               | `POST /sessions/:id/tool-calls/:callId/decision` | Owner                           | `tool-call-approve`, `tool-call-deny` |
| Continue after approval | —                               | `POST /sessions/:id/resume`                      | Owner                           | —                                     |
| Write limit             | `writesPerMinute`               | —                                                | —                               | —                                     |
| Read a Session          | —                               | `GET /sessions/:id`, `GET /sessions/:id/stream`  | `ai-chat.session.read`          | —                                     |
| Stop a Run              | —                               | `POST /sessions/:id/runs/:runId/cancel`          | Read, then `ai-chat.run.cancel` | `run-cancel`                          |
| Use a toolset           | —                               | When each Step lists the tools                   | `ai-chat.toolset.use`           | —                                     |

The conditional rules of the three permissions:

| Permission             | Resource type     | Conditional rules                                                      | Exported condition factories                                        |
| ---------------------- | ----------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `ai-chat.session.read` | `ai-chat-session` | `IS_SESSION_OWNER`, `IS_SHARED_WITH`, `IS_SHARED_WITH_SIGNED_IN_USERS` | `aiChatSessionConditions`, `createAiChatConditionalDecision`        |
| `ai-chat.run.cancel`   | `ai-chat-session` | `IS_SESSION_OWNER`, `IS_SHARED_WITH`, `IS_SHARED_WITH_SIGNED_IN_USERS` | `aiChatSessionConditions`, `createAiChatConditionalDecision`        |
| `ai-chat.toolset.use`  | `ai-chat-toolset` | `IS_TOOLSET`                                                           | `aiChatToolsetConditions`, `createAiChatToolsetConditionalDecision` |

- The permissions are defined in `plugins/ai-chat-common/src/permissions.ts#aiChatSessionReadPermission`, `plugins/ai-chat-common/src/permissions.ts#aiChatRunCancelPermission` and `plugins/ai-chat-common/src/permissions.ts#aiChatToolsetUsePermission`.
- The conditional rules and the factories are in `plugins/ai-chat-backend/src/adapters/backstage/sessionAccess.ts#isSessionOwnerRule` and `plugins/ai-chat-backend/src/adapters/backstage/toolsetAccess.ts#isToolsetRule`.

## Session, Run, Step

| Concept                    | Config key                                                                      | Route                                                                    | Check                         | Frontend                    |
| -------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------- | --------------------------- |
| Sessions                   | —                                                                               | `GET /sessions` (the user's own Sessions), `POST /sessions`              | —                             | `AiChatPage`, `AiChatPanel` |
| One Session                | —                                                                               | `GET /sessions/:id`                                                      | Read                          | `AiChatPage`                |
| Change title, pin, archive | —                                                                               | `PATCH /sessions/:id`                                                    | Owner                         | —                           |
| Delete a Session           | —                                                                               | `DELETE /sessions/:id`                                                   | Owner                         | —                           |
| Session bound to an entity | —                                                                               | `entityRef` of `POST /sessions`; `page.entityRef` when a message is sent | The user can read that entity | `EntityAiChatContent`       |
| Run                        | `runTimeoutSeconds`, `maxToolCallsPerRun`, `runsPerUser`, `concurrentRunsLimit` | `POST /sessions/:id/runs`                                                | Owner                         | —                           |
| Stream of a Run            | —                                                                               | `GET /sessions/:id/stream`                                               | Read                          | —                           |
| Step                       | `maxSteps`, `maxToolCallsPerStep`, `readConcurrency`, `toolTimeoutSeconds`      | —                                                                        | —                             | —                           |
| Length of the model input  | `context.tokenBudget`, `context.keepRecentSteps`                                | —                                                                        | —                             | —                           |
| Model input of each Step   | —                                                                               | `GET /sessions/:id/runs/:runId/model-inputs`                             | Owner read                    | —                           |
| Rate of model calls        | `llm.requestsPerMinute`, `models.<id>.requestsPerMinute`                        | —                                                                        | —                             | —                           |

The responses when a limit is reached:

| Case                                                        | Status                  | `error.name`        |
| ----------------------------------------------------------- | ----------------------- | ------------------- |
| This Session already has a Run that has not ended           | 409                     | —                   |
| The user already has `runsPerUser` Runs that have not ended | 429                     | `TooManyActiveRuns` |
| This backend already runs `concurrentRunsLimit` Runs        | 503, with `Retry-After` | `BackendBusy`       |
| The backend is shutting down                                | 503, with `Retry-After` | —                   |

`plugins/ai-chat-backend/src/adapters/http/errorMapping.ts#toHttpError` has all the error mapping rules.

## Input while a Run is active

| Concept                   | Config key                                  | Route                                                                                                               | Check                                     |
| ------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Insert a message          | `input.insert.maxPerRun`                    | `POST /sessions/:id/runs/:runId/messages`                                                                           | Owner                                     |
| Queue                     | `input.queue.maxMessages`                   | `GET`, `POST /sessions/:id/queue`; `PATCH`, `DELETE /sessions/:id/queue/:queuedId`; `PUT /sessions/:id/queue/order` | List is owner read; the others are owner  |
| Insert a queued message   | —                                           | `POST /sessions/:id/queue/:queuedId/insert`                                                                         | Owner                                     |
| Resume a paused queue     | —                                           | `POST /sessions/:id/queue/resume`                                                                                   | Owner                                     |
| Send a queued message now | —                                           | `POST /sessions/:id/queue/:queuedId/send-now`                                                                       | Owner                                     |
| Images                    | `llm.images`, `input.images`, `attachments` | `POST /sessions/:id/attachments`; `GET`, `DELETE /sessions/:id/attachments/:attachmentId`                           | Upload and delete are owner; read is read |
| References                | `input.references.maxPerMessage`            | `references` when a message is sent                                                                                 | The backend reads entities as the user    |

- Other plugins can add their own reference sources. The new frontend system uses `AiChatReferenceSourceBlueprint`. The legacy frontend system uses `createAiChatReferenceSourcesApi`.

## Share, fork, retention

| Concept                                     | Config key                                                    | Route                                                                                                        | Check                               |
| ------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| Share                                       | `sharing.live`, `sharing.signedInUsers`, `sharing.recipients` | `GET /share-recipients`; `GET`, `POST /sessions/:id/shares`; `PATCH`, `DELETE /sessions/:id/shares/:shareId` | Owner; search is any signed-in user |
| Fork                                        | —                                                             | `POST /sessions/:id/fork`                                                                                    | Read                                |
| Retention                                   | `retention.days`                                              | —                                                                                                            | —                                   |
| Expired Sessions                            | `retention.expired`                                           | `GET /expired-sessions`, `GET /expired-sessions/:id`, `POST /expired-sessions/:id/fork`                      | Owner of the expired Session        |
| Notification when a Run is marked `expired` | `notifications.linkPath`                                      | —                                                                                                            | —                                   |

- Notifications need the separate backend module `aiChatNotificationsModule`. It sends them through Backstage Notifications.
- When the status of a Session changes, the backend module `aiChatSignalsModule` tells the owner on the `ai-chat` channel of Backstage Signals. There are four statuses: `running`, `waiting_approval`, `replied` and `idle` (the Run failed, was stopped, or is `expired`). Without this module, the page reads the Session list again at intervals.

## Long tasks and external AgentRuntimes

| Concept               | Config key                                          | Route                                   | Check | Frontend                                  |
| --------------------- | --------------------------------------------------- | --------------------------------------- | ----- | ----------------------------------------- |
| Long task             | `asyncTasks.<sourceId>`                             | `GET /sessions/:id/async-tasks/:taskId` | Read  | `AsyncTaskResult`, `asyncTaskToolResults` |
| External AgentRuntime | `agents.<id>.runtime`, `agents.<id>.runtimeOptions` | —                                       | —     | —                                         |

- `asyncTasks.<sourceId>.polling.maxPerMinute` limits the status route of long tasks. Over the limit, the response is 429 with `Retry-After`.

## Backend modules and the extension point

A backend module depends only on `@kwkevinchan/backstage-plugin-ai-chat-node`. It adds things with `aiChatHarnessExtensionPoint`:

| Method               | What it adds                                                               | Concept      |
| -------------------- | -------------------------------------------------------------------------- | ------------ |
| `addAgent`           | One Agent                                                                  | Agent        |
| `addModelClient`     | One model, with an id that the `model` of an Agent can name                | Model        |
| `addModelProvider`   | One provider name for `llm.provider` or `models.<id>.provider`             | Model        |
| `addSkill`           | One Skill                                                                  | Skill        |
| `addHook`            | One hook: `beforeModelCall`, `beforeToolCall`, `afterToolCall`, `onRunEnd` | Step, Run    |
| `addContextProvider` | Context that goes into the model input of each Step                        | Step         |
| `addAgentRuntime`    | One external AgentRuntime                                                  | AgentRuntime |

- If a module registers an Agent, a Skill, a model, a model provider, a context provider or an AgentRuntime with an id that is already registered, the backend does not start. The id of a model also must not be `default` or a key of `models` in the configuration.
- The extension point is defined in `plugins/ai-chat-node/src/extensionPoint.ts#aiChatHarnessExtensionPoint`. Its implementation is `plugins/ai-chat-backend/src/adapters/backstage/AiChatHarnessRegistry.ts#AiChatHarnessRegistry`.

To open the chat panel with a question from the frontend of another plugin, use `useAiChatPanel` or `AiChatLauncher` from `@kwkevinchan/backstage-plugin-ai-chat-react`.

## What the plugin does not do

- **It does not supply a model.** You supply an OpenAI-compatible server, or install a module that registers another provider.
- **It does not supply actions.** Except for the built-in tools (for example `load_skill`), all tools come from the other plugins and the MCP servers that you install.
- **It does not decide whether an action is safe.** The plugin that supplies an action decides whether it sets `readOnly: true`. An action without it always needs approval.
- **It does not let services call the routes.** The routes accept only user tokens.
- **It does not connect to Temporal.** Existing actions start long tasks and read their status.
- **It does not delete expired Sessions from S3.** To delete them, use a lifecycle rule of the bucket.

Back to the [documentation index](README.md), or continue with the [glossary](glossary.md).
