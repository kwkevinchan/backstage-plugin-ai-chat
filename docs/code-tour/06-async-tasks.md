English | [繁體中文](../zh-TW/code-tour/06-async-tasks.md)

# 06 — Async Tasks

- **Covered paths**:
  - `plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts`
  - `plugins/ai-chat-backend/src/adapters/asyncTasks/envelope.ts`
  - `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.ts`
  - `plugins/ai-chat-backend/src/adapters/asyncTasks/syncSessionTasks.ts`
  - `plugins/ai-chat-backend/src/application/asyncTasks/ReadAsyncTask.ts`
  - `plugins/ai-chat-backend/src/config/asyncTasks.ts`
  - `plugins/ai-chat-common/src/asyncTask.ts`
  - `plugins/ai-chat-common/src/asyncTaskGrant.ts`
  - `plugins/ai-chat-react/src/ui/AsyncTaskResult.tsx`
- **Reference commit**: `0cd9dd1`
- **Reading depth**: Core flow

## Question

How is a work that runs for minutes or even hours (for example, a Temporal workflow) handed off from the conversation, without a Run that waits all that time? After the handoff, how do the screen and the model know how far it got?

## Summary

Each source in `aiChat.asyncTasks` names a dispatch action and a status action. `AsyncTaskToolGateway` wraps the tool gateway of the actions. At dispatch, it refuses credentials, writes the identity envelope, signs a short-lived grant when necessary, then calls the dispatch action and immediately returns a task snapshot. The Run does not wait for the task. After that, two paths refresh the status. The card on the screen polls `GET /sessions/:id/async-tasks/:taskId`. Before each Step calls the model, the context provider `async-tasks` reads the tasks that are not finished one time, writes the changes as `note` items, and adds them to the model input.

## Narrative

Compared with web MVC: the dispatch is like the enqueue of a background job, and the request ends when it returns the job id. The card is like a frontend page that polls the job status. The difference here is that an action of another plugin runs the job. The chat plugin is responsible only for the proof of two facts, "who asked" and "who approved", and for reading the status back.

The task snapshot has the shape of the A2A `Task`. Each string in the snapshot is treated as untrusted data.

## Diagram

![Async tasks](../images/code-tour-06-async-tasks.excalidraw.svg)

## Step-by-step

1. **The configuration decides which actions are dispatches.**
   - **What**: `readAsyncTasks` reads the dispatch action, the status action and the JSON pointers of each source. `preset: temporal` and `preset: a2a` fill in the usual pointers.
   - **Why**: The plugin does not know the input shape of each workflow engine. A pointer accepts only a path made of names, and it is never run as code.
   - **Where**:
     - `plugins/ai-chat-backend/src/config/asyncTasks.ts#readAsyncTasks`
     - `plugins/ai-chat-backend/src/config/asyncTaskPresets.ts#a2aAsyncTaskPreset`
     - `plugins/ai-chat-backend/src/domain/jsonPointer.ts#writePointer`
2. **Check the input from the model.**
   - **What**: Both `validate` and `execute` first look for strings that have the shape of a credential: the user token, `Bearer ...`, and strings with the shape of a JWT. If they find one, they refuse. Then they delete the values that the model wrote at the positions of the envelope and the grant.
   - **Why**: The model can copy a token that it saw into the input. The backend must write the envelope and the grant, and no value from the model can stay there.
   - **Where**:
     - `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.ts#containsCredential`
     - `plugins/ai-chat-backend/src/adapters/asyncTasks/envelope.ts#stripEnvelopeKeys`
3. **Make sure of the approval.**
   - **What**: A dispatch action is usually not read-only, so it needs approval. `execute` finds the `allow` decision of this call in the log. If the call needs approval and no decision is found, it does not dispatch.
   - **Why**: The loop stopped the call one time already. This place stops it again because the envelope must record who the approver is.
   - **Where**: `plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts#AsyncTaskToolGateway`
4. **Write the envelope, and sign a grant when necessary.**
   - **What**: The envelope has `requestedBy`, `approvedBy`, the time, `correlationId` and `policy`. When the configuration turns on `humanIdentity`, the backend signs a grant with HMAC and a secret key that exists only in the backend. The grant is bound to the task id, the action and the audience, and lasts at most 300 seconds.
   - **Why**: The worker must know later who approved. The grant is not OAuth. The worker checks it with `verifyAsyncTaskGrant`, and then does the work with its own service account. The grant is not stored in the conversation, the audit, the model input or the logs. Only its id, expiry time and fingerprint are stored.
   - **Where**:
     - `plugins/ai-chat-backend/src/adapters/asyncTasks/envelope.ts#TaskEnvelope`
     - `plugins/ai-chat-backend/src/adapters/asyncTasks/mintGrant.ts#mintGrant`
     - `plugins/ai-chat-common/src/asyncTaskGrant.ts#mintAsyncTaskGrant`
     - `plugins/ai-chat-common/src/asyncTaskGrant.ts#verifyAsyncTaskGrant`
5. **Call the dispatch action, and return the snapshot immediately.**
   - **What**: The inner gateway runs the dispatch action. `mapStartOutput` changes the output into an `AsyncTaskSnapshot`, and the default status is `working`. Credentials and grants in the output and in error messages are replaced with `[redacted]`. Last, it writes an `async-task-dispatch` audit event.
   - **Why**: The Run does not poll and does not wait. After this Step ends, another Run can use the slot.
   - **Where**:
     - `plugins/ai-chat-backend/src/adapters/asyncTasks/mapTask.ts#mapStartOutput`
     - `plugins/ai-chat-common/src/asyncTask.ts#AsyncTaskSnapshot`
6. **The card polls the status.**
   - **What**: `AsyncTaskResult` waits 1 second the first time. Each interval after that is two times the last one, at most 20 seconds. When it gets 429, it waits for `Retry-After`. After 401, 403 or 404, it does not try again. It stops when the task gets to a terminal state.
   - **Why**: A long task can stay open for a long time. A fixed short interval would send requests to the backend and the workflow engine all the time.
   - **Where**:
     - `plugins/ai-chat-react/src/ui/AsyncTaskResult.tsx#AsyncTaskResult`
     - `plugins/ai-chat-common/src/asyncTask.ts#ASYNC_TASK_POLL_MAX_MS`
7. **The backend reads the status one time.**
   - **What**: `ReadAsyncTask` checks the read permission, and looks only for dispatch results that are visible in this conversation. `MemoryAsyncTaskPollLimit` limits the reads for each user, for each source, per minute. The status action must be read-only and its policy must be `allow`. If not, it is skipped. When the source fails or is too slow, it returns the stored snapshot.
   - **Why**: The read limit is counted in one backend only. With N backends, one user can read at most N times as much. A snapshot share returns only the stored snapshot, and does not read the live status.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/asyncTasks/ReadAsyncTask.ts#ReadAsyncTask`
     - `plugins/ai-chat-backend/src/adapters/asyncTasks/MemoryAsyncTaskPollLimit.ts#MemoryAsyncTaskPollLimit`
8. **The model also knows the progress.**
   - **What**: Before the model input is complete, `asyncTaskContextProvider` reads the tasks of this conversation that are not finished, and asks the status action. If the status changed, it writes a `note` item, and then adds the result at the end of the dynamic context.
   - **Why**: When the user asks "is that workflow done yet", the model must have the answer. The `note` lets `latestAsyncTask` read the latest status later.
   - **Where**:
     - `plugins/ai-chat-backend/src/adapters/asyncTasks/syncSessionTasks.ts#asyncTaskContextProvider`
     - `plugins/ai-chat-backend/src/application/asyncTasks/asyncTaskNotes.ts#latestAsyncTask`

## Rules

| Rule                                                                                                                                 | Test that guards it                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| An input that has a string with the shape of a credential is refused; nesting that is too deep is also treated as a credential       | `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.property.test.ts` |
| A dispatch returns a snapshot immediately; the backend writes the envelope, and values from the model are deleted                    | `plugins/ai-chat-backend/src/adapters/asyncTasks/asyncTasks.test.ts`          |
| The signature, expiry, binding and maximum of 300 seconds of a grant                                                                 | `plugins/ai-chat-common/src/asyncTaskGrant.test.ts`                           |
| A status read needs the read permission; a snapshot share does not read the live status; a failed source returns the stored snapshot | `plugins/ai-chat-backend/src/application/asyncTasks/ReadAsyncTask.test.ts`    |
| Before each Step, the tasks that are not finished are synchronized, and changes are written as `note`                                | `plugins/ai-chat-backend/src/adapters/asyncTasks/syncSessionTasks.test.ts`    |
| The pointers of the A2A preset                                                                                                       | `plugins/ai-chat-backend/src/adapters/asyncTasks/a2aPreset.test.ts`           |
| The backoff, `Retry-After` and terminal states of the card                                                                           | `plugins/ai-chat-react/src/ui/AsyncTaskResult.test.tsx`                       |
| The full flow from the dispatch to a status read by the card                                                                         | `plugins/ai-chat-backend/src/integration/asyncTasks.test.ts`                  |

## Related

- [Hand long tasks to Temporal or A2A](../user-guide/10-async-tasks.md)
- [03 — Approvals and Permissions](03-approvals-and-permissions.md)
- [08 — Module: A2A](08-module-a2a.md)
- [09 — Module: Workflow Webhook](09-module-workflow.md)
