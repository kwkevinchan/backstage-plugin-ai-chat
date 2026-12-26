# How One Message Runs

English | [繁體中文](zh-TW/how-it-works.md)

Follow the [glossary](glossary.md) for every term.

This page answers one question: from the time the user selects send to the time the page gets the reply, which code runs? It uses the example of the [AI Chat primer](primer.md). The first message, "What is the status of the payments service?", takes the normal path. The second message, "Please restart payments", also stops to wait for approval. The last sections explain disconnects, stop, timeouts, and which backend runs a Run when there are many backend replicas.

- [Who does what](#who-does-what)
- [First message: runs to the end](#first-message-runs-to-the-end)
- [Second message: stops for approval](#second-message-stops-for-approval)
- [Disconnect and reconnect](#disconnect-and-reconnect)
- [Stop and timeouts](#stop-and-timeouts)
- [Which replica runs a Run](#which-replica-runs-a-run)
- [Runs of an external AgentRuntime](#runs-of-an-external-agentruntime)

## Who does what

The backend uses clean architecture layers. Compared with web MVC: the routes are the controllers, the use cases are the service layer, and the repositories are the model layer.

| Layer      | What it does                                                                                | Main code                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Frontend   | Sends the message to the backend and reads the response stream                              | `plugins/ai-chat/src/adapters/AiChatTransport.ts#AiChatTransport`                         |
| Router     | Identifies the user, parses the request, and maps errors to HTTP statuses                   | `plugins/ai-chat-backend/src/adapters/http/router.ts#createRouter`                        |
| Use case   | Checks the owner and the permissions, creates the Run, writes the first record              | `plugins/ai-chat-backend/src/application/run/SendMessage.ts#SendMessage`                  |
| Supervisor | Runs the loop of a Run in this backend, renews the lease, handles stop and shutdown         | `plugins/ai-chat-backend/src/application/run/RunSupervisor.ts#RunSupervisor`              |
| Core loop  | In each round, reads the records, decides the next action, and calls the model or the tools | `packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun`                       |
| Database   | Sessions, Runs, records, leases                                                             | `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#KnexRunRepository` |

The core loop keeps no state. Each round reads the records from the database. Then `packages/ai-chat-harness/src/domain/nextAction.ts#decideNextAction` decides the next action. Thus any backend can continue the same Run, for example after an approval.

## First message: runs to the end

### 1. Send

1. `AiChatTransport.sendMessages` in the frontend sends only the last user message, not the full history. The backend has the history.
2. The request is `POST /api/ai-chat/sessions/:id/runs`. If the backend returns 503, the frontend waits for `Retry-After` and sends again. It sends again at most 3 times (`plugins/ai-chat/src/application/busyRetry.ts#retryWhenBusy`).

### 2. Route and checks

1. The route identifies the user with `plugins/ai-chat-backend/src/adapters/backstage/principalFromRequest.ts#principalFromRequest`. It accepts only user tokens, not service tokens. It also reads when the token expires.
2. If the request body is larger than 256 KB, the route returns 413. If the format is incorrect, it returns 400.
3. `SendMessage` checks these items in this order:
   1. The Session exists, the user is the owner, and `ai-chat.session.read` allows the user. Otherwise the response is 404, the same as for a Session that does not exist.
   2. This backend has a free slot (`RunSupervisor.reserve`). If it is full, the response is 503 `BackendBusy`. During shutdown, the response is 503. Both have `Retry-After`.
   3. The images and references are within the limits. The backend reads the referenced entities with the identity of the user.
   4. It creates the Run (`KnexRunRepository.start`). If this Session already has a Run that has not ended, the response is 409. If the user already has `runsPerUser` Runs that have not ended, the response is 429.
4. If any of these checks fails, nothing is written and no Run starts.

### 3. Start the Run

1. `SendMessage` writes the audit event `run-start`.
2. The Session binds to the entity of the page if all of these are true: the Session is not bound to an entity, this is the first message, the request has an entity page, and the user can read that entity.
3. `plugins/ai-chat-backend/src/application/run/buildRunRequest.ts#buildRunRequest` collects what this Run needs: the Agent, the model, the tool policy and the limits. The working time limit ends 30 seconds before the token of the user expires (`plugins/ai-chat-backend/src/domain/runLimits.ts#runLimits`).
4. The user message goes into the records as `user_message`. This write has the fence of the Run.
5. `RunSupervisor.launch` starts the loop in the background and gives the events of the Run to this HTTP response.

### 4. Each round of the loop

In each round, `AdvanceRun` does these things:

1. It calls `heartbeat`. This renews the lease and reads whether there is a stop request.
2. It reads the records after the latest summary.
3. `decideNextAction` decides the next action. The rules, in order:
   1. The last record is a model reply, no tool call is without a result, and all inserted messages are read: end (`completed`).
   2. The working time is used up: stop.
   3. A tool call needs approval and has no decision: wait for approval.
   4. A tool call has no result: run the tools.
   5. All other cases: call the model. If the Steps or the tool calls are used up, stop instead.

The records of the first message have only the user message, so the first round calls the model.

### 5. Call the model (Step 1)

`packages/ai-chat-harness/src/application/steps/callModel.ts#callModel` does one Step:

1. It lists the tools that this Session can use. A toolset must meet three conditions: the Session has it on, the Agent lists it, and the user has the `ai-chat.toolset.use` permission (`plugins/ai-chat-backend/src/application/ToolsetScope.ts#ToolsetScope`). The backend asks the permission again in each Step.
2. It removes the tools whose tool policy is `deny`.
3. It runs the context providers. They add the user, the bound entity of the Session, and the current plan.
4. If the model input is larger than `context.tokenBudget`, it first summarizes old Steps into one `summary` record.
5. It calls the model. If `requestsPerMinute` is set, a call over the limit waits for the next minute. The text of the model goes to the page while it arrives.
6. The model asks to call `dev-actions:list-services`. The loop records the tool policy of this call with `packages/ai-chat-harness/src/domain/policy.ts#decidePolicy`. The action is read-only, so the result is `allow`.
7. The answer of the model and the tool call go into the records together.

### 6. Run the tools

In the next round, `decideNextAction` finds a call without a result. It gives the call to `packages/ai-chat-harness/src/application/steps/executeTools.ts#executeTools`:

1. Consecutive read-only calls run at the same time, at most `readConcurrency` of them. Calls that are not read-only run one at a time.
2. Before it runs a call, the backend checks it again with the current settings (`plugins/ai-chat-backend/src/adapters/tools/toolGuard.ts#runGuardedExecute`). It checks that the tool still exists, that it is still read-only, that the input still matches the schema, and that the tool policy did not change.
3. The backend calls the action with the identity of the user (`plugins/ai-chat-backend/src/adapters/backstage/ActionsToolGateway.ts#ActionsToolGateway`).
4. The backend first removes the fields that `toolOutput` names from the output. Then it cuts the output to the character limit and writes it as `tool_result`.

### 7. Answer and end (Step 2)

1. The next round calls the model again. The model reads the tool result and answers "payments is running".
2. In the round after that, `decideNextAction` finds that the last record is a model reply, and the Run ends.
3. `RunSupervisor` writes the Run as `completed` and frees the slot.
4. If the queue has messages and the Run ended normally, the backend sends the first queued message and starts the next Run (`plugins/ai-chat-backend/src/application/run/afterRun.ts#createAfterRun`).
5. The page gets the event that the Run ended, and the stream ends.
6. If this is the first Run of the Session that ended normally, and the Session has no title, the backend calls the model one more time for a title. This is not a Step.

### 8. Response stream

1. `plugins/ai-chat-backend/src/adapters/http/sse.ts#sendUiMessageStream` sends the UI message stream of the Vercel AI SDK over SSE. The last line is `[DONE]`.
2. When there is no data, the backend sends a comment line every 15 seconds, so that proxies do not close the connection.
3. For an error after the stream started, the page gets only the fixed text "The run stopped.". The real error goes only to the log.

## Second message: stops for approval

### 1. The model asks for a restart

1. The second message starts Run 2. In Step 1, the model asks to call `dev-actions:restart-service`.
2. This action is not read-only, so `decidePolicy` records `ask`.
3. In the next round, `decideNextAction` finds a call that needs approval and has no decision. The result of the Run is `waiting_approval`.
4. `RunSupervisor` writes the Run as `waiting_approval`. At the same time, it clears the lease and frees the slot.
5. The stream ends. The page shows the call and its input, and waits for the decision of the user.
6. At this time, no backend runs Run 2, and no timer ends it.

### 2. The user decides

1. The page sends `POST /api/ai-chat/sessions/:id/tool-calls/:callId/decision`.
2. `plugins/ai-chat-backend/src/application/run/DecideApproval.ts#DecideApproval` does these things in this order:
   1. It checks that the user is the owner and that `ai-chat.session.read` allows the user.
   2. It checks that this call needs approval, that it has no result, and that the Run is in `waiting_approval`. If not, the response is 409.
   3. It writes the audit event `tool-call-approve` or `tool-call-deny`, and then writes one `approval` record. If two requests decide the same call at the same time, the decision that is written first applies.
3. `plugins/ai-chat-backend/src/application/run/resumeIfDecided.ts#resumeIfDecided` checks whether all calls of this Step that need approval have a decision.
   - If a call still waits, the response is JSON, and the Run continues to wait.
   - If all calls have a decision, the request tries to get the lease of the Run. The request that gets it starts the loop. Its response is the stream of the Run.

### 3. Continue

1. The loop continues from the records. `decideNextAction` finds that the call has an `allow` decision and no result, so it runs the tool.
2. Before a tool that is not read-only runs, the loop calls `heartbeat` one time. If the user already asked to stop, the tool does not run.
3. Before the tool runs, the loop writes a `tool_started` record. If the loop finds a call with `tool_started` and no result, it does not run the call again. It writes an `unknown` result instead. Thus the same write does not run two times.
4. If `writesPerMinute` is set, this run of the tool first uses one unit of the quota. If no quota is left, the tool does not run. The result tells the reason, and the Run continues.
5. The tool runs with the identity of the user of the request that made the decision. Only the owner can decide, so this is still the owner.
6. The model reads the result and reports that the restart is done. Run 2 ends.

### The request stops after the decision

If the request stops after the decision is written and before the loop starts, the Run stays in `waiting_approval`, but all calls have a decision. The page sends `POST /api/ai-chat/sessions/:id/resume`. `plugins/ai-chat-backend/src/application/run/ResumeRun.ts#ResumeRun` continues with the same `resumeIfDecided`.

## Disconnect and reconnect

1. A disconnect of the page does not stop the Run. The loop does not need a reader.
2. While the Run is running, the frontend waits and then connects again. The first wait is 1 second. Each wait is two times longer, at most 15 seconds. The frontend tries at most 5 times (`plugins/ai-chat/src/application/useStreamReconnect.ts#useStreamReconnect`).
3. The reconnect uses `GET /api/ai-chat/sessions/:id/stream`. `plugins/ai-chat-backend/src/application/run/FollowSession.ts#FollowSession` handles it:
   - If the Run runs on this backend, it first subscribes to the events, and then reads the records. It also sends the model text that is in progress.
   - If the Run runs on another backend, it first replays the stored records. Then it reads the records every second and sends only complete records.
   - If there is no Run, the Run has ended, or the Run waits for approval, the response is 204.
4. The backend replays from the first record of this Run, so the page does not show a record two times.
5. The users that a Session is shared with can also follow it. They see only the records in the share scope.

## Stop and timeouts

### The user stops the Run

1. The page sends `POST /api/ai-chat/sessions/:id/runs/:runId/cancel`. The response is 202. If the Run has already ended, the response is 409.
2. `plugins/ai-chat-backend/src/application/run/CancelRun.ts#CancelRun` first checks that the user can read this Session. Then it checks `ai-chat.run.cancel`. If a check fails, the response is 404.
3. It writes the audit event `run-cancel` and records a stop request on the Run in the database.
4. If the loop runs on this backend, it stops at once.
5. If the loop runs on another backend: with PostgreSQL, `plugins/ai-chat-backend/src/adapters/persistence/PgRunCancelSignal.ts#PgRunCancelSignal` tells that backend with `LISTEN` / `NOTIFY`. With SQLite, that backend reads the request at its next `heartbeat`.
6. If the Run waits for approval, it changes to `cancelled` at once.
7. The results that are already stored stay.
8. If a Step has not stopped 10 seconds after the stop request, the supervisor stops waiting for it and writes the Run as `cancelled`.

### Timeouts

| Limit                            | What happens                                                                                                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runTimeoutSeconds`              | The model calls and tool calls in progress stop. The Run ends as `completed` with the end reason `timeout`                                                                      |
| `toolTimeoutSeconds`             | This tool call gets a `timeout` result, and the Run continues. After a tool that is not read-only times out, the later calls of the same Step that are not read-only do not run |
| `llm.timeoutSeconds`             | This model call fails, and the Run ends as `failed`                                                                                                                             |
| `maxSteps`, `maxToolCallsPerRun` | The model is not called again. The Run ends as `completed` with the end reason `max_steps` or `max_tool_calls`. The tool calls that the model asked for still get results       |

When the working time is used up, the calls that wait for approval, and the approved calls that have not run, do not run. The tools use the token of the user, and the token can expire after this time.

## Which replica runs a Run

These rules apply when many backends share one database.

### Lease

1. The backend that starts the loop holds the lease of the Run. The lease lasts 30 seconds. The loop renews it every 10 seconds.
2. Each write of a record has the fence. After another backend gets the lease, the writes of the old backend are refused.
3. A Run that waits for approval has no lease. When a user decides, the backend that gets the lease continues the Run. This can be any backend.

### A backend stops

1. Every 30 seconds, Backstage's scheduler runs `plugins/ai-chat-backend/src/application/run/ExpireStaleRuns.ts#ExpireStaleRuns` on one replica at a time (`scheduler.scheduleTask`). It marks as `expired` each Run that is still `running` and whose lease has expired, or that has waited for approval past `aiChat.approvalTimeoutSeconds`.
2. No other backend continues this Run. The Session can start a new Run.
3. If the Notifications module is installed, the owner gets a notification. The link goes to `aiChat.notifications.linkPath` (default `/ai-chat`) and the Session id.

### A backend shuts down

1. Before shutdown, `RunSupervisor.shutdown` first refuses new Runs (503 with `Retry-After: 1`).
2. It waits at most 20 seconds for the Runs in progress to end.
3. It stops the Runs that have not ended and marks them as `expired` with the end reason `shutdown`.

### Which limits count all backends, and which count one backend

| Limit                                  | Scope                                                           |
| -------------------------------------- | --------------------------------------------------------------- |
| `runsPerUser`                          | All backends (database)                                         |
| `llm.requestsPerMinute`                | All backends (database)                                         |
| `writesPerMinute`                      | All backends (database)                                         |
| `concurrentRunsLimit`                  | One backend                                                     |
| `asyncTasks.<id>.polling.maxPerMinute` | One backend. With N replicas, one user can read N times as much |

## Runs of an external AgentRuntime

If an Agent sets `runtime`, `plugins/ai-chat-backend/src/application/externalRuntime/AgentRuntimeDispatcher.ts#AgentRuntimeDispatcher` gives the Run to `plugins/ai-chat-backend/src/application/externalRuntime/ExternalRuntimeRunner.ts#ExternalRuntimeRunner` instead of the built-in loop. The route, the owner check, the Run, the lease, the stream and the stop are the same as before. The external platform decides how it calls tools.

Back to the [documentation index](README.md), or continue with the [concepts map](concepts-to-plugin.md).
