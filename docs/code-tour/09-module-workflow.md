English | [繁體中文](../zh-TW/code-tour/09-module-workflow.md)

# 09 — Module: Workflow Webhook (`workflow-webhook`)

- **Covered paths**:
  - `plugins/ai-chat-backend-module-workflow/src/module.ts`
  - `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts`
  - `plugins/ai-chat-backend-module-workflow/src/config.ts`
  - `plugins/ai-chat-backend-module-workflow/src/ssrf.ts`
- **Reference commit**: `0cd9dd1`
- **Reading depth**: External module (same depth as the other modules)

## Question

How does `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow` give a message to a workflow engine that only answers HTTP (n8n, a webhook that you wrote)? What happens when the workflow runs for too long?

## Summary

This module registers the `workflow-webhook` AgentRuntime. For each message, it sends one POST to the configured `endpoint`. It does not use streaming, and it waits at most `syncWaitSeconds` seconds (default 10). If a full reply comes in time, it is written directly to the conversation. If it gets HTTP 202, an in-progress `status`, or the wait is over the time, it hands off an async task card, and the Run ends immediately. This module sends only one request, and after that it does not poll any URL. For the card to update its status, `aiChat.asyncTasks` must have a source whose id is the same as the `source`.

## Narrative

Many workflow engines answer fast work directly, and answer slow work first with "received". This module maps both cases to things that exist already. Fast work becomes a normal model reply. Slow work becomes the card of [06 — Async Tasks](06-async-tasks.md). The Run does not hold a slot for a long time only because the workflow is slow.

When the wait is longer than `syncWaitSeconds`, the backend aborts this HTTP request. The workflow engine decides itself whether to continue after the abort. The summary on the card says that the workflow continues in the background, but the backend does not confirm this.

## Diagram

![Workflow Webhook module](../images/code-tour-09-module-workflow.excalidraw.svg)

## Step-by-step

1. **Registration.**
   - **What**: In `init`, `aiChatWorkflowModule` calls `addAgentRuntime(createWorkflowWebhookRuntime({ logger }))`. This module does not read a global configuration. The options are in the `runtimeOptions` of each Agent.
   - **Why**: One backend can have many Agents, and each can connect to a different workflow.
   - **Where**: `plugins/ai-chat-backend-module-workflow/src/module.ts#aiChatWorkflowModule`
2. **Read the options.**
   - **What**: `parseWorkflowRuntimeOptions` reads `endpoint`, `syncWaitSeconds` (must be a positive number), `source` (default `workflow-webhook`), `detailUrlTemplate`, `auth` (`bearer` or `apiKey`), `allowHttp` and `allowPrivateNetwork`.
   - **Why**: The options are read one time for each turn. If they are incorrect, that message fails, and the error goes only to the log.
   - **Where**:
     - `plugins/ai-chat-backend-module-workflow/src/config.ts#parseWorkflowRuntimeOptions`
     - `plugins/ai-chat-backend-module-workflow/src/config.ts#buildAuthHeaders`
3. **Make the request.**
   - **What**: `buildRequestBody` sends the conversation id, the Run id, the Agent id, whether this is the first message, `userEntityRef` and the message text. It also sends the bound entities, the page, the entity summary, the references and the external thread pointer.
   - **Why**: The workflow gets data that passed the permission checks. The Backstage token of the user is never sent.
   - **Where**: `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts#buildRequestBody`
4. **Send, with a limit on the wait.**
   - **What**: `runTurn` makes its own `AbortController`, and aborts it when the Run is stopped or the wait is over `syncWaitSeconds`. The request goes through `safeFetchRequest`, which is the shared `safeExternalFetch`.
   - **Why**: Each redirect hop gets the SSRF check again, and a redirect to a different origin does not carry the authentication headers. `capabilities.cancel` is false, because there is nothing on the remote side to cancel.
   - **Where**:
     - `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts#createWorkflowWebhookRuntime`
     - `plugins/ai-chat-backend-module-workflow/src/ssrf.ts#safeFetchRequest`
5. **Answer in time.**
   - **What**: When the response is not JSON, the full text is the reply. When it is JSON, `mapSyncCompletion` takes `text`, `answer` or `reply` as the reply, and `artifact` and `artifacts` as the artifacts. It writes the external thread fields as `thread.state`. When `status` is `failed`, `error`, `canceled` or `cancelled`, it throws an error.
   - **Why**: Different workflow engines use different field names. The three names cover the usual forms.
   - **Where**: `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts#mapSyncCompletion`
6. **Hand off while in progress.**
   - **What**: For HTTP 202, or a `status` that is in `ASYNC_STATUS_MAP` (`submitted`, `pending`, `queued`, `accepted`, `working`, `running`, `in_progress`, `in-progress`, `input-required`, `input_required`), `mapAsyncHandoff` sends `thread.state` and `async.task`. The task id is `taskId`, then `externalTaskId`, then the Run id, in this order. When no `detailUrl` is given, it puts the task id into `detailUrlTemplate`.
   - **Why**: `async.task` makes `ExternalRuntimeRunner` write a card with the tool id `workflow-webhook:dispatch-task`, and the Run ends as `completed`.
   - **Where**:
     - `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts#mapAsyncHandoff`
     - `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts#ASYNC_STATUS_MAP`
7. **Hand off also when the wait is too long.**
   - **What**: When the reason for the abort is that the time is over, `runTurn` does not throw an error. It sends a card with the status `working` instead. The task id is the stored `externalTaskId`, or the Run id if there is none.
   - **Why**: Slow is not an error. The user sees a card, not "cannot complete".
   - **Where**: `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts#createWorkflowWebhookRuntime`
8. **How the card updates after that.**
   - **What**: This module has no status action, and reads no status URL. When `ReadAsyncTask` refreshes, it looks for the async task source whose id is the `sourceId` of the snapshot. If it does not find one, it returns the snapshot that was stored at the handoff.
   - **Why**: A read-only Backstage action must read the status, so that the permissions, the policy and the read limit apply. The administrator wraps the status query of the workflow as an action, and sets it as `aiChat.asyncTasks.<source>`.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/asyncTasks/ReadAsyncTask.ts#ReadAsyncTask`
     - `plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts#AsyncTaskToolGateway`

## Rules

| Rule                                                                           | Test that guards it                                                   |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| Finished in time: the reply and the artifacts are written directly             | `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.test.ts` |
| HTTP 202 or an in-progress `status`: a card is handed off                      | `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.test.ts` |
| Over `syncWaitSeconds`: a card with the status `working` is handed off         | `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.test.ts` |
| An `endpoint` that points to an internal range or to cloud metadata is refused | `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.test.ts` |
| The error log has no configured secrets; the page sees only a fixed text       | `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.test.ts` |
| The module registers `workflow-webhook` on the extension point                 | `plugins/ai-chat-backend-module-workflow/src/module.test.ts`          |

## Related

- [Connect external AgentRuntimes: Workflow webhook](../user-guide/11-external-runtimes.md)
- [06 — Async Tasks](06-async-tasks.md)
- [07 — External Runtime Modules](07-modules.md)
- [08 — Module: A2A](08-module-a2a.md)
- [10 — Module: Dify](10-module-dify.md)
