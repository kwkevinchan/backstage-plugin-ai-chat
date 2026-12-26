English | [繁體中文](../zh-TW/code-tour/02-run-loop.md)

# 02 — The Loop of a Run

- **Covered paths**:
  - `plugins/ai-chat-backend/src/application/run/RunSupervisor.ts`
  - `packages/ai-chat-harness/src/application/AdvanceRun.ts`
  - `packages/ai-chat-harness/src/domain/nextAction.ts`
  - `packages/ai-chat-harness/src/application/steps/callModel.ts`
  - `packages/ai-chat-harness/src/application/steps/executeTools.ts`
  - `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts`
  - `plugins/ai-chat-backend/src/adapters/persistence/KnexItemLog.ts`
- **Reference commit**: `0cd9dd1`
- **Reading depth**: Core flow

## Question

After a Run starts, what moves it forward? When many backends share one database, how is it certain that only one backend writes?

## Summary

`RunSupervisor` manages the Runs in one backend: it reserves slots, renews leases, and handles stop and shutdown. The core `AdvanceRun` is an async generator. Each round, it first calls `heartbeat`, then reads the log again from the database, and gives it to `decideNextAction` to decide the next step. The loop itself keeps no state, so any backend that gets the lease can continue the Run. Each write carries a fence, and a backend that lost the lease cannot write. When a Run is about to end as `completed` and unread user messages remain, `RunSupervisor` starts the loop again to read again, at most 20 times.

## Narrative

Compared with web MVC: the `SendMessage` use case checks the permissions, creates the Run, and then gives the work to `RunSupervisor.launch`. The HTTP response is only one subscriber of the loop events. If the user closes the page, the loop still runs to the end.

Each round, the loop looks only at the log. If the last entry in the log is a model reply, the Run ends. If a tool call waits for approval, the loop stops. If a tool call has no result, the loop runs the tool. In all other cases, the loop calls the model. When another backend continues the Run after an approval, it uses the same rules.

## Diagram

![The loop of a Run](../images/code-tour-02-run-loop.excalidraw.svg)

## Step-by-step

1. **Reserve a slot, then create the Run.**
   - **What**: `SendMessage` first calls `RunSupervisor.reserve`. If all slots are in use, it throws `BackendBusy`. During shutdown, it throws `ShuttingDown`. Only after it gets a slot does it call `KnexRunRepository.start` to create the Run.
   - **Why**: A refused request writes nothing. `concurrentRunsLimit` counts only this backend. `runsPerUser` counts all backends, in the transaction of `start`.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/run/SendMessage.ts#SendMessage`
     - `plugins/ai-chat-backend/src/application/run/RunSupervisor.ts#RunSupervisor`
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#KnexRunRepository`
2. **Collect what this Run needs.**
   - **What**: `buildRunRequest` reads the Agent, the model, the tool policy and the limits. `runLimits` makes the work time end 30 seconds before the user token expires.
   - **Why**: Tools run with the user token. A tool that still runs after the token expires fails.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/run/buildRunRequest.ts#buildRunRequest`
     - `plugins/ai-chat-backend/src/domain/runLimits.ts#runLimits`
3. **Start the loop.**
   - **What**: `launch` makes an `AbortController` for this Run, gives the fence and the signal to `AdvanceRun.execute`, and then renews the lease with a timer every 10 seconds.
   - **Why**: A model call can take longer than the lease (30 seconds). The timer keeps the lease from expiring during a call.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/run/RunSupervisor.ts#RunSupervisor`
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#heartbeat`
4. **Each round, call `heartbeat` first, then read the log again.**
   - **What**: `AdvanceRun` calls `heartbeat` each round. If it gets `cancelRequested`, it ends as `cancelled`. Then it reads the log with `fromLatestSummary`, which reads only the part after the latest summary.
   - **Why**: A stop request can be stored by another backend. Because the loop reads only the log after the summary, the amount read in each round of a long conversation does not grow without limit.
   - **Where**:
     - `packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun`
     - `packages/ai-chat-harness/src/application/ports/ItemLog.ts#ItemLog`
5. **Decide the next step.**
   - **What**: `decideNextAction` checks five rules in order. If the model replied and no inserted message is unread, `complete`. If the work time is used up, `stop`. If a call waits for approval, `wait_approval`. If a call has no result, `execute_tools`. In all other cases, `call_model`, but `stop` if the Steps or the tool calls are used up.
   - **Why**: The rules look only at the log. Thus the same log gives the same answer on any backend.
   - **Where**: `packages/ai-chat-harness/src/domain/nextAction.ts#decideNextAction`
6. **Call the model or run the tools.**
   - **What**: `callModel` does one Step and writes the reply and the tool calls to the log at one time. Each output carries `readUpToSeq`. `executeTools` runs the calls that have no result. Before a tool that is not read-only runs, it writes `tool_started`.
   - **Why**: `readUpToSeq` records how far the model read. `tool_started` tells the backend that continues the Run that this call possibly ran already. That backend writes an `unknown` result and does not run the call again.
   - **Where**:
     - `packages/ai-chat-harness/src/application/steps/callModel.ts#callModel`
     - `packages/ai-chat-harness/src/application/steps/executeTools.ts#executeTools`
7. **All writes carry a fence.**
   - **What**: `ItemLog.append` and `recordUsage` both need a `RunFence`. If the `leaseOwner` of the fence is not the value that holds the lease now, they throw `LeaseLost`, and the write has no effect at all.
   - **Why**: When an old backend that was stuck wakes up, another backend possibly continued the Run already. The fence makes the writes of the old backend fail, so they do not damage the conversation.
   - **Where**:
     - `packages/ai-chat-harness/src/application/ports/ItemLog.ts#RunFence`
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexItemLog.ts#KnexItemLog`
8. **Write the end state, and read again if necessary.**
   - **What**: After the loop sends `run.ended`, `settle` writes the state. A normal end carries `requireAllRead`. If this Run still has user messages whose `seq` is larger than `read_up_to_seq`, `transition` throws `UnreadMessages`, `settle` returns `'unread'`, and `RunSupervisor` starts the loop again with the same lease. After more than `MAX_REREADS` (20) times, the Run ends with an error.
   - **Why**: While the model replies, the user can insert a message. The reread lets the model read it before the Run ends.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/run/RunSupervisor.ts#MAX_REREADS`
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#transition`
9. **Stop, stuck Steps and shutdown.**
   - **What**: A stop request aborts the `AbortController`. If the Step does not stop in 10 seconds, `stopWatch` stops the wait and writes `cancelled` directly. `shutdown` first refuses new Runs, waits at most 20 seconds, and then marks the Runs that did not end as `expired`.
   - **Why**: A tool that ignores the signal must not hold a slot forever. A Run that is left at shutdown must have an end state, so that the screen does not show it as running forever.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/run/RunSupervisor.ts#DEFAULT_STOP_GRACE_MS`
     - `plugins/ai-chat-backend/src/application/run/ExpireStaleRuns.ts#ExpireStaleRuns`

## Rules

| Rule                                                                                                                  | Test that guards it                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Only the log decides the next step; the five rules apply in order                                                     | `packages/ai-chat-harness/src/domain/nextAction.test.ts`                                                                                                                                                                                                                                                                                                                            |
| One conversation has at most one Run that did not end; all writes after a lost lease are refused                      | `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.test.ts`                                                                                                                                                                                                                                                                                                        |
| Each `ItemLog` implementation obeys the same contract                                                                 | `packages/ai-chat-harness/src/testing/InMemoryItemLog.test.ts`, `plugins/ai-chat-backend/src/adapters/persistence/KnexItemLog.test.ts`                                                                                                                                                                                                                                              |
| The behavior of slots, the stop grace period, shutdown and rereads                                                    | `plugins/ai-chat-backend/src/application/run/RunSupervisor.test.ts`, `plugins/ai-chat-backend/src/application/run/RunSupervisor.cancel.test.ts`, `plugins/ai-chat-backend/src/application/run/RunSupervisor.shutdown.test.ts`, `plugins/ai-chat-backend/src/application/run/RunSupervisor.model.test.ts`, `plugins/ai-chat-backend/src/application/run/RunSupervisor.queue.test.ts` |
| Two backends share a database: one continues a Run, shutdown ends only its own Runs, and a Run stops without shutdown | `plugins/ai-chat-backend/src/integration/twoBackends.test.ts`                                                                                                                                                                                                                                                                                                                       |
| After an abort, the model stream sends nothing more                                                                   | `packages/ai-chat-harness/src/application/abortStall.test.ts`                                                                                                                                                                                                                                                                                                                       |

## Related

- [How one message runs](../how-it-works.md)
- [01 — Code Map](01-map.md)
- [03 — Approvals and Permissions](03-approvals-and-permissions.md)
- [05 — Queue, Inserted Messages and Tabs](05-queue-and-tabs.md)
