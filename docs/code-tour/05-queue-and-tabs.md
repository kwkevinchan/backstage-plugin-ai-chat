English | [繁體中文](../zh-TW/code-tour/05-queue-and-tabs.md)

# 05 — Queue, Inserted Messages and Tabs

- **Covered paths**:
  - `plugins/ai-chat-backend/src/application/usecases/InsertMessage.ts`
  - `plugins/ai-chat-backend/src/application/usecases/QueueService.ts`
  - `plugins/ai-chat-backend/src/application/afterRun.ts`
  - `plugins/ai-chat-backend/src/adapters/persistence/KnexItemLog.ts`
  - `packages/ai-chat-harness/src/domain/inputs.ts`
  - `plugins/ai-chat-backend/src/adapters/backstage/SignalsNotifier.ts`
  - `plugins/ai-chat/src/application/useQueueActions.ts`
  - `plugins/ai-chat/src/application/useCrossTabSync.ts`
  - `plugins/ai-chat/src/adapters/assistantUi/useThreadListLiveUpdates.ts`
- **Reference commit**: `0cd9dd1`
- **Reading depth**: Core flow

## Question

When the user types another message while a Run still runs, where does this message go? When the same conversation is open in two tabs, how does one tab learn about a change in the other?

## Summary

A new message during a Run has two paths. An inserted message is written directly as a user item with `delivery: 'inserted'`, and the next model call reads it. A queued message is stored in a different table. `afterRun` sends it only after the Run ends normally, and that starts the next Run. Both paths write only to the database, so any backend can receive the request. The tabs do not talk to each other directly. The backend uses Backstage Signals to tell the owner that the activity of a conversation changed. The conversation list also polls at a low rate. When the conversation view sees an activity change, it reads again or connects to the stream again.

## Narrative

An inserted message does not start a new Run, and does not open a stream. It is only an item. The loop reads the log again each round, so the backend that runs the loop reads it without more work. The output records how far the model read in `readUpToSeq`. When the Run is about to end and an inserted message is still unread, the loop runs one more time.

The queue means "after this Run ends". When the Run fails, is stopped, or is cut off by a limit, the queue does not send automatically. It pauses, and waits for the user to select continue. If the last Run had an error, an automatic send of the next message can make the error larger.

## Diagram

![Queue, inserted messages and tabs](../images/code-tour-05-queue-and-tabs.excalidraw.svg)

## Step-by-step

1. **Insert a message.**
   - **What**: `POST /sessions/:id/runs/:runId/messages` goes to `InsertMessage`. It checks the owner and the read permission. If an external AgentRuntime does not declare `insertMessage`, it throws `InsertNotSupported`. Then it writes a `user_message` with `delivery: 'inserted'`.
   - **Why**: This request only writes. It does not need the backend that runs the loop.
   - **Where**: `plugins/ai-chat-backend/src/application/usecases/InsertMessage.ts#InsertMessage`
2. **The database guards the conditions of an insert.**
   - **What**: In one transaction, `KnexItemLog.append` makes sure that the Run is `running` and that the lease did not expire. Then it checks that the number of inserts of this Run is not more than `maxInsertsPerRun`.
   - **Why**: The check comes after the UPDATE of `next_seq`, so two inserts at the same time cannot both pass the limit.
   - **Where**: `plugins/ai-chat-backend/src/adapters/persistence/KnexItemLog.ts#KnexItemLog`
3. **The model reads the inserted message.**
   - **What**: `unreadInserted` finds the inserted messages of this Run whose `seq` is larger than the `readUpToSeq` of all outputs. `inCausalOrder` puts each inserted message before the first output that read it. `callModel` sends a `message.read` event for each message that it reads for the first time.
   - **Why**: The `seq` of an inserted message is smaller than the outputs before it, so an order by `seq` puts it in the wrong position. Only the position changes, not the `seq`, so a summary still covers items by `seq`.
   - **Where**:
     - `packages/ai-chat-harness/src/domain/inputs.ts#unreadInserted`
     - `packages/ai-chat-harness/src/domain/inputs.ts#inCausalOrder`
4. **Do not end while messages are unread.**
   - **What**: `decideNextAction` returns `complete` only when no inserted message is unread. When a model output is written, `KnexItemLog` raises `runs.read_up_to_seq` to the position that the output read. At the end, `transition` checks again.
   - **Why**: A message that is inserted while the model replies may not be written yet when the loop decides to end. The check before the end and the insert lock the same row, so neither misses the other.
   - **Where**:
     - `packages/ai-chat-harness/src/domain/nextAction.ts#decideNextAction`
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#transition`
5. **Put a message in the queue.**
   - **What**: `QueueService` handles list, add, edit, delete, reorder and continue. The queue holds at most `aiChat.input.queue.maxMessages` messages (default 5). `QueueService.insert` changes a queued message into an inserted message.
   - **Why**: The queue is in its own table, not in the log. The user can edit or delete a message before it is sent.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/usecases/QueueService.ts#QueueService`
     - `plugins/ai-chat-backend/src/domain/queue.ts#DEFAULT_QUEUE_MAX_MESSAGES`
6. **After the Run ends, decide what to do with the queue.**
   - **What**: `createAfterRun` checks in order. If the Run waits for approval, do nothing. If the queue is empty, do nothing. If the Run had delegated credentials, pause. If the Run did not end normally, pause. If the token cannot last through the next Run, pause. If the backend shuts down, pause. In all other cases, send the first message with the identity of the Run that just ended. The result goes to the subscribers as a `queue.state` event.
   - **Why**: No user watches a Run that starts automatically. If the token cannot last for a full Run, the tools fail partway.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/afterRun.ts#createAfterRun`
     - `plugins/ai-chat-backend/src/domain/queue.ts#canAutoStart`
     - `plugins/ai-chat-backend/src/application/usecases/StartNextQueued.ts#StartNextQueued`
7. **The queue in the frontend.**
   - **What**: `useQueueActions` calls the queue routes. `createQueueAdapter` connects the queue and the unread inserted messages to the two queues of assistant-ui, and keeps no state itself.
   - **Why**: The content of both queues comes from the backend. A queue that another tab changed is the same after the next read.
   - **Where**:
     - `plugins/ai-chat/src/application/useQueueActions.ts#useQueueActions`
     - `plugins/ai-chat/src/adapters/assistantUi/queueAdapter.ts#createQueueAdapter`
8. **The backend tells about activity changes.**
   - **What**: `RunSupervisor` calls `notifyActivity` when a Run starts, waits for approval, finishes a reply, and ends. `SignalsNotifier` sends to the owner on the `ai-chat` channel. The activity is `running`, `waiting_approval`, `replied` or `idle`.
   - **Why**: If Signals is not installed or a send fails, the Run must not fail because of it. Thus a failure only writes a log.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/notifyActivity.ts#notifyActivity`
     - `plugins/ai-chat-backend/src/adapters/backstage/SignalsNotifier.ts#SignalsNotifier`
     - `plugins/ai-chat-common/src/signals.ts#AI_CHAT_SIGNAL_CHANNEL`
9. **Keep the tabs the same.**
   - **What**: `useThreadListLiveUpdates` subscribes to Signals, and also polls the conversation list every 15 seconds. It pauses while the tab is hidden. Without Signals, and while a conversation runs, it polls every 3 seconds. `useCrossTabSync` reads the queue again when the window gets focus. When it sees that this conversation became `running` and the view is not streaming, it reads again and connects to the stream again.
   - **Why**: The tabs have no direct channel between them. Because the backend is the source of truth, every tab and every device gets the same result.
   - **Where**:
     - `plugins/ai-chat/src/adapters/assistantUi/useThreadListLiveUpdates.ts#useThreadListLiveUpdates`
     - `plugins/ai-chat/src/application/useCrossTabSync.ts#useCrossTabSync`

## Rules

| Rule                                                                                                                                   | Test that guards it                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `readUpToSeq` gives the unread inserted messages, and each goes before the output that read it                                         | `packages/ai-chat-harness/src/domain/inputs.test.ts`, `packages/ai-chat-harness/src/application/insertedMessages.test.ts`                            |
| When an inserted message is unread, the Run runs again with the same lease                                                             | `plugins/ai-chat-backend/src/application/RunSupervisor.test.ts`                                                                                      |
| The insert limit and the queue limit hold, also for requests at the same time                                                          | `plugins/ai-chat-backend/src/integration/inputFlows.test.ts`, `plugins/ai-chat-backend/src/adapters/persistence/KnexQueuedMessageRepository.test.ts` |
| The queue sends automatically only after a normal end; in other cases it pauses                                                        | `plugins/ai-chat-backend/src/application/afterRun.test.ts`                                                                                           |
| Across backends: the backend that continues the Run reads the inserted message; the queue sends with the identity of the last approver | `plugins/ai-chat-backend/src/integration/twoBackends.test.ts`                                                                                        |
| A failed Signals send does not affect the Run                                                                                          | `plugins/ai-chat-backend/src/adapters/backstage/SignalsNotifier.test.ts`                                                                             |
| The list poll makes the interval longer after a failure, and pauses while the tab is hidden                                            | `plugins/ai-chat/src/adapters/assistantUi/useThreadListLiveUpdates.test.tsx`                                                                         |

## Related

- [Use the chat](../user-guide/15-use-chat.md)
- [Attachments and input](../user-guide/09-attachments-and-input.md)
- [02 — The Loop of a Run](02-run-loop.md)
- [04 — Streaming and Reconnect](04-streaming-and-reconnect.md)
