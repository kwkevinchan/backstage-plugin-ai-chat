# Glossary

English | [繁體中文](zh-TW/glossary.md)

This glossary defines how to write each term in the documentation, and what each term means. All other documents follow it.

- [Writing conventions](#writing-conventions)
- [Easily confused terms](#easily-confused-terms): Session, Run, Step; tool, toolset, Backstage action; Agent, AgentRuntime; tool policy, permission, approval; share, fork; expired
- [Plugin terms](#plugin-terms)
- [Codebase terms](#codebase-terms)

## Writing conventions

- Write config keys, routes, permission names and code identifiers exactly as they are, in backticks. Examples are `aiChat.maxSteps` and `ai-chat.session.read`.
- The **Use** column in the tables below gives the term for the text.
- Use one term for one meaning. "Session" always means a stored chat session, not a chat in general.
- In Traditional Chinese docs, follow [the Chinese glossary](zh-TW/glossary.md) to decide which terms stay in English.
- Add a new term to this glossary before you use it in other documents.

## Easily confused terms

The same word means different things in different places. Use the terms in the **Use** column to keep them apart.

### Session, Run, Step

| Meaning                                                                                                                                                                   | Use           | Scope                                           | Code location                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ----------------------------------------------- | ----------------------------------------------------------------------- |
| A list of messages that one user owns, stored in the database                                                                                                             | Session       | Many Runs                                       | `plugins/ai-chat-backend/src/domain/session.ts#Session`                 |
| The work after the user sends a message, until the reply is complete, the Run stops for approval, or the Run ends. A Run that continues after an approval is the same Run | Run           | Many Steps; limited by `runTimeoutSeconds`      | `packages/ai-chat-harness/src/domain/run.ts#RunStatus`                  |
| One model call and the tool calls that it asks for                                                                                                                        | Step          | At most `maxSteps` in one Run (default 10)      | `packages/ai-chat-harness/src/application/steps/callModel.ts#callModel` |
| One record in a Session: a message, a tool call, a tool result or an approval decision                                                                                    | record (item) | `seq` starts at 1 in each Session and increases | `packages/ai-chat-harness/src/domain/item.ts#ItemBody`                  |

- A Session has at most one Run that has not ended.
- Summaries and titles also call the model, but they are not Steps.
- The config key is `maxSteps`. The documentation does not use "turn" for a Step.
- `runTurn` of an external runtime handles one user message. It matches one Run, not one Step.

### tool, toolset, Backstage action

| Meaning                                                                                                               | Use              | Code location                                                                             |
| --------------------------------------------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------- |
| Anything that the model can ask to call: a Backstage action, an MCP tool, the built-in `load_skill` and `update_plan` | tool             | `packages/ai-chat-harness/src/domain/tool.ts#ToolDescriptor`                              |
| An action that another plugin registers in the Backstage actions registry                                             | Backstage action | `plugins/ai-chat-backend/src/adapters/backstage/ActionsToolGateway.ts#ActionsToolGateway` |
| A tool that an MCP server supplies. Its id is `<prefix>:<remote name>`                                                | MCP tool         | `plugins/ai-chat-backend/src/adapters/mcp/McpToolGateway.ts#McpToolGateway`               |
| A group of tool id patterns that the administrator defines in `aiChat.toolsets`                                       | toolset          | `plugins/ai-chat-backend/src/domain/toolset.ts#Toolset`                                   |

- The model does not get an action or an MCP tool that is in no toolset.
- If `aiChat.toolsets` is not set, there is one toolset with the id `default`. It has all actions and is on in every Session.
- "Action" alone means a Backstage action.

### Agent, AgentRuntime

| Meaning                                                                                                                                                       | Use           | Config or interface                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------- |
| A set of settings: system prompt, model, toolsets, Skills. The built-in screens always use `default`; to use another Agent, set `agentId` in `POST /sessions` | Agent         | `aiChat.agents.<id>`; `packages/ai-chat-harness/src/domain/agent.ts#AgentDefinition`                        |
| The built-in Agent loop, which calls the model and the tools in this backend                                                                                  | built-in loop | `runtime` not set, or set to `harness`; `packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun` |
| Code that a backend module registers to hand a Run to an external platform                                                                                    | AgentRuntime  | `aiChat.agents.<id>.runtime`; `plugins/ai-chat-node/src/agentRuntime.ts#AgentRuntime`                       |

- The `runtime` of an Agent decides which AgentRuntime it uses.
- An Agent with an external AgentRuntime cannot also set `toolsets`, `skills`, `model` or `planning`.

### tool policy, permission, approval

| Meaning                                                                                                    | Use               | Who decides                                      | Config or code location                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Whether a tool call that the model asks for runs, asks the user first, or does not run                     | tool policy       | The administrator, in the configuration          | `aiChat.policy`; `packages/ai-chat-harness/src/domain/policy.ts#decidePolicy`                                                                |
| A permission in the Backstage permission framework. A permission policy answers ALLOW, DENY or CONDITIONAL | permission        | The administrator, in the permission policy code | `ai-chat.session.read`, `ai-chat.run.cancel`, `ai-chat.toolset.use`; `plugins/ai-chat-common/src/permissions.ts#aiChatSessionReadPermission` |
| The user selects allow or deny for one tool call that waits                                                | approval          | The owner of the Session, on the page            | `POST /sessions/:id/tool-calls/:callId/decision`; `plugins/ai-chat-backend/src/application/usecases/DecideApproval.ts#DecideApproval`        |
| The Backstage `PermissionPolicy`                                                                           | permission policy | The administrator                                | The Backstage permission framework                                                                                                           |

- A key of `aiChat.policy` is a complete tool id. Its value is `allow`, `ask` or `deny`. A key must not have `*`.
- A tool policy of `allow` has an effect only on a tool that is read-only and not in an `egress` toolset. All other tools always need approval.
- Permissions decide which toolsets a user can use, which Sessions a user can read, and whether a user can stop a Run. Permissions do not decide whether a tool call needs approval.

### share, fork

| Meaning                                                                                    | Use            | Result                                                                 | Code location                                                                                                |
| ------------------------------------------------------------------------------------------ | -------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Let another user or a group read a Session, read-only                                      | share          | The Session stays with its owner. The other users cannot send messages | `POST /sessions/:id/shares`; `plugins/ai-chat-backend/src/application/usecases/ShareService.ts#ShareService` |
| Share only the records up to the time of the share                                         | snapshot share | The share has `upToSeq`                                                | `plugins/ai-chat-backend/src/domain/share.ts#shareScope`                                                     |
| A share that follows the Session until `expiresAt`                                         | live share     | The share has no `upToSeq`. `aiChat.sharing.live` limits it            | `plugins/ai-chat-backend/src/domain/share.ts#shareModeOf`                                                    |
| Copy a Session that the user can read into a new Session. The user who copies is the owner | fork           | Only user messages, model replies and the plan are copied              | `POST /sessions/:id/fork`; `plugins/ai-chat-backend/src/application/fork.ts#forkedItems`                     |

- A fork does not copy tool calls, tool results, approvals, summaries, reasoning, the queue or shares.
- A user that a Session is shared with can also fork it. The fork belongs to that user.
- A named share stores `user:` or `group:` only. The recipient must be in the catalog and allowed by `aiChat.sharing.recipients` (default: every User and Group). A ref that is not in the catalog used to be accepted and is now refused. Another catalog kind is followed through `ownedBy` at creation, and the stored subject does not move if that owner later changes. Reading a share does not query the catalog. Sharing with a parent group lets only direct members read, unless sign-in expands parent groups.

### expired

"Expired" has three meanings. Write the full term. Do not write "expired" alone.

| Meaning                                                                                                                                                                                                 | Use                  | Code location                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------- |
| The Run status `expired`: the backend that ran it stopped (the lease was not renewed), the Run did not end before the backend shut down, or it waited for approval past `aiChat.approvalTimeoutSeconds` | Run marked `expired` | `plugins/ai-chat-backend/src/application/usecases/ExpireStaleRuns.ts#ExpireStaleRuns`           |
| A Session that did not change for `aiChat.retention.days`, which the retention deletes. With `retention.expired.store: s3`, it goes to S3 before it is deleted                                          | expired Session      | `plugins/ai-chat-backend/src/application/usecases/PurgeExpiredSessions.ts#PurgeExpiredSessions` |
| A live share that reached `expiresAt`. The content stops at that time, and the users that it is shared with can still read it                                                                           | live share expiry    | `plugins/ai-chat-backend/src/domain/share.ts#isShareExpired`                                    |

- The owner of an expired Session can read it, read-only, under `/expired-sessions`, and can fork it.
- A share expiry does not remove the share. To remove a share, do it as a separate step.

## Plugin terms

| Term             | Use              | Meaning                                                                                                                                                  |
| ---------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| model            | model            | The LLM server that answers messages. `aiChat.llm` is the model with the id `default`. `aiChat.models` adds more models                                  |
| system prompt    | system prompt    | The fixed instructions sent to the model: the Agent's `systemPrompt` (or `aiChat.systemPrompt`) in full when set, or the built-in rules when omitted     |
| Skill            | Skill            | One `SKILL.md` instruction. The model first sees only the name and the description. When it needs the full text, it calls `load_skill`                   |
| MCP server       | MCP server       | An external Model Context Protocol server, set in `aiChat.mcpServers`                                                                                    |
| read-only        | read-only        | An action that sets `readOnly: true` itself, or an MCP tool that matches `readOnlyTools`. All other tools are not read-only                              |
| egress           | egress           | A toolset with `egress: true`. Its tools send data out of the organization. These tools always need approval                                             |
| waiting approval | waiting approval | The Run status `waiting_approval`: a tool call in the Step waits for the decision of the user. No backend runs the Run at this time                      |
| queue            | queue            | Messages that the user prepares while a Run is active. They go out after the Run ends. The limit is `aiChat.input.queue.maxMessages`                     |
| inserted message | inserted message | A message that the user sends into the active Run. The model reads it at its next call. The limit is `aiChat.input.insert.maxPerRun`                     |
| reference        | reference        | A catalog entity or a text snippet attached to a message. The backend reads the entity as the user. The limit is `aiChat.input.references.maxPerMessage` |
| attachment       | attachment       | An image uploaded in a Session. It is stored in the database, or in S3 with `aiChat.attachments.store: s3`                                               |
| long task        | long task        | Work that an existing action runs, for example a Temporal workflow. The Run does not wait for its end. Set in `aiChat.asyncTasks`                        |
| plan             | plan             | The list of steps that the model writes with the built-in `update_plan`. It is stored as a `plan_update` record                                          |
| summary          | summary          | The text that replaces old Steps when the model input is larger than `aiChat.context.tokenBudget`. It is stored as a `summary` record                    |
| write limit      | write limit      | `aiChat.writesPerMinute`: the most tools that are not read-only (actions and MCP tools) that one user can run per minute                                 |

## Codebase terms

These terms appear in the source code and the code tour.

| Term              | Use               | Meaning                                                                                                                                              | Location                                                                                            |
| ----------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| harness           | harness           | The Agent loop package. It does not depend on Backstage                                                                                              | `packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun`                                 |
| item log          | item log          | The records of a Session. Records are only added at the end. Each record has a `seq`                                                                 | `packages/ai-chat-harness/src/application/ports/ItemLog.ts#ItemLog`                                 |
| next action       | next action       | In each round, the loop reads only the records and decides to call the model, run tools, wait for approval or end                                    | `packages/ai-chat-harness/src/domain/nextAction.ts#decideNextAction`                                |
| run supervisor    | run supervisor    | Runs the loop of a Run in one backend, renews the lease, and handles stop and shutdown                                                               | `plugins/ai-chat-backend/src/application/RunSupervisor.ts#RunSupervisor`                            |
| lease, fence      | lease, fence      | The lease that the backend that runs a Run holds in the database. Each write has the fence. After another backend takes over, old writes are refused | `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#KnexRunRepository`           |
| heartbeat         | heartbeat         | Renews the lease and reads stop requests                                                                                                             | `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#heartbeat`                   |
| tool gateway      | tool gateway      | The interface that lists tools, checks input and runs tools. Actions, MCP and long tasks each have one implementation                                | `packages/ai-chat-harness/src/application/ports/ToolGateway.ts#ToolGateway`                         |
| access control    | access control    | The interface that asks the Backstage permission framework about the three permissions                                                               | `plugins/ai-chat-backend/src/adapters/backstage/PermissionAccessControl.ts#PermissionAccessControl` |
| UI message stream | UI message stream | The Vercel AI SDK UI message stream that the backend sends over SSE                                                                                  | `plugins/ai-chat-backend/src/adapters/http/sse.ts#sendUiMessageStream`                              |
| context provider  | context provider  | Context added to the input before each Step calls the model, for example the user, the bound entity and the plan                                     | `packages/ai-chat-harness/src/application/ports/extensions.ts#ContextProvider`                      |
| extension point   | extension point   | Where a backend module adds Agents, models, Skills, hooks, context providers and AgentRuntimes                                                       | `plugins/ai-chat-node/src/extensionPoint.ts#aiChatHarnessExtensionPoint`                            |
