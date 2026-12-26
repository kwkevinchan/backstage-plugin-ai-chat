English | [繁體中文](../zh-TW/code-tour/04-streaming-and-reconnect.md)

# 04 — Streaming and Reconnect

- **Covered paths**:
  - `plugins/ai-chat-backend/src/adapters/http/sse.ts`
  - `plugins/ai-chat-backend/src/adapters/http/presenters/uiMessageStream.ts`
  - `plugins/ai-chat-backend/src/adapters/http/controllers/runs.ts`
  - `plugins/ai-chat-backend/src/application/usecases/FollowSession.ts`
  - `plugins/ai-chat-backend/src/application/EventChannel.ts`
  - `plugins/ai-chat/src/adapters/AiChatTransport.ts`
  - `plugins/ai-chat/src/application/useStreamReconnect.ts`
- **Reference commit**: `0cd9dd1`
- **Reading depth**: Core flow

## Question

How does the model reply get to the page piece by piece? When the connection breaks, or the Run runs on another backend, how does the page connect again without showing content two times?

## Summary

The loop events go to `RunSupervisor` first, and it gives them to each subscriber. The HTTP response is one of the subscribers. `UiMessageStreamPresenter` changes the events into the UI message stream of the Vercel AI SDK, and `sendUiMessageStream` sends it with SSE. Each item carries its `seq`, and the presenter skips a `seq` that it sent already. After a disconnect, the page calls `GET /sessions/:id/stream`. `FollowSession` sends the items again from the first item of this Run, and then continues with the events that follow. If the Run is on this backend, it subscribes to the events. If the Run is on another backend, it reads the database every second.

## Narrative

A disconnect does not stop the Run, because the loop does not need a reader. A page that connects again gets "the items until now" and then "the events after that". The two parts can overlap. Thus the duplicates are removed by `seq`, not by time.

This stream does not use the SSE `id:` field, and it does not read `Last-Event-ID`. The route accepts an `afterSeq` query parameter, but the frontend does not send it when it connects again. The AI SDK must find the tool parts in the full Run, so the backend always sends the items again from the first item of the Run.

## Diagram

![Streaming and reconnect](../images/code-tour-04-streaming-and-reconnect.excalidraw.svg)

## Step-by-step

1. **Send a message, and the response is the stream.**
   - **What**: `AiChatTransport.sendMessages` sends only the last user message. When the backend returns 503, `retryWhenBusy` waits for `Retry-After` and sends again, at most 3 times.
   - **Why**: The history is in the backend log, so the frontend does not send it again. A 503 means that all slots of this backend are in use. A new request can go to another backend.
   - **Where**:
     - `plugins/ai-chat/src/adapters/AiChatTransport.ts#AiChatTransport`
     - `plugins/ai-chat/src/application/busyRetry.ts#retryWhenBusy`
2. **One Run has many subscribers.**
   - **What**: `RunSupervisor` uses `push` to put each event into the `EventChannel` of each subscriber. `push` does not wait. The reader takes the events out in order with `for await`. When the reader stops, the channel discards the remaining events.
   - **Why**: A slow reader must not make the loop slow. The first subscriber is the HTTP response of the request that started the Run. A page that connects again is a subscriber that joins later.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/EventChannel.ts#EventChannel`
     - `plugins/ai-chat-backend/src/application/RunSupervisor.ts#RunSupervisor`
3. **Change the events into a UI message stream.**
   - **What**: The presenter changes the model text into `text-start`, `text-delta` and `text-end`, and the reasoning into `reasoning-*`. It sends a tool call only when its item is complete. For each item, it sends a transient `data-item` that carries the `seq` of the item.
   - **Why**: Only the presenter knows the AI SDK protocol. The other layers see only events. The tool input is not known before the call is complete, so the presenter does not send it early.
   - **Where**: `plugins/ai-chat-backend/src/adapters/http/presenters/uiMessageStream.ts#UiMessageStreamPresenter`
4. **Send with SSE.**
   - **What**: `sendUiMessageStream` writes one `data:` line for each chunk, and writes `[DONE]` at the end. When there is no data, it writes a comment line every 15 seconds.
   - **Why**: The comment lines prevent a proxy from closing the idle connection. When a Run fails, the page gets only a fixed text. The real error goes only to the log.
   - **Where**:
     - `plugins/ai-chat-backend/src/adapters/http/sse.ts#sendUiMessageStream`
     - `plugins/ai-chat-backend/src/adapters/http/sse.ts#DEFAULT_KEEP_ALIVE_MS`
5. **After a disconnect, schedule a reconnect.**
   - **What**: When the connection breaks while the Run still runs, `useStreamReconnect` waits and then connects again. The first wait is 1 second. Each wait is two times the last one, at most 15 seconds, for at most 5 tries.
   - **Why**: A network change, a laptop that sleeps, or a proxy that closes long connections can break the stream. The doubled wait prevents continuous requests to the backend.
   - **Where**:
     - `plugins/ai-chat/src/application/useStreamReconnect.ts#useStreamReconnect`
     - `plugins/ai-chat/src/application/sessionChatHelpers.ts#MAX_STREAM_RECONNECTS`
6. **Connect again to the same Run.**
   - **What**: `reconnectToStream` calls `GET /sessions/:id/stream`. `FollowSession` checks the read permission and finds the `running` Run. If there is no Run, the Run ended, or the Run waits for approval, the response is 204.
   - **Why**: If the stream stays open for a Run that waits for approval, `useChat` stays in `streaming`, and the approval cannot be sent.
   - **Where**:
     - `plugins/ai-chat/src/adapters/AiChatTransport.ts#AiChatTransport`
     - `plugins/ai-chat-backend/src/application/usecases/FollowSession.ts#FollowSession`
7. **The Run is on this backend: subscribe first, then read the items.**
   - **What**: `FollowSession` first calls `subscribe`, then reads the items. The model text that is in progress is not in the log yet, so it takes this text separately and gives it to the presenter as `resumeText`.
   - **Why**: Because it subscribes first, it does not miss items that are written during the read. Such an item appears both in the items and in the events, and the presenter uses the `seq` to skip the second one.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/usecases/FollowSession.ts#FollowSession`
     - `plugins/ai-chat-backend/src/adapters/http/controllers/runs.ts#RunsController`
8. **The Run is on another backend: read every second.**
   - **What**: `FollowSession` first sends the stored items again. Then, every second, it reads the items that are newer than the cursor, and sends only complete items. When the Run leaves `running`, it sends the same end as on this backend, and stops the reads. It also stops after 3 failed reads in a row.
   - **Why**: The events are only in the memory of the backend that runs the loop. All backends can see the database.
   - **Where**: `plugins/ai-chat-backend/src/application/usecases/FollowSession.ts#FollowSession`
9. **A person who has a share always reads the database.**
   - **What**: A person who has a share can follow only a live share. Even when the loop is on this backend, the reads happen every second, and each read reads the share again.
   - **Why**: The loop events carry tool output and text pieces that are outside the scope of the share. When the share is removed or expires, the stream ends within one interval.
   - **Where**: `plugins/ai-chat-backend/src/application/sessionRead.ts#shareeView`

## Rules

| Rule                                                                                                  | Test that guards it                                                            |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| The items sent again and the events after them do not repeat; items whose `seq` was sent are skipped  | `plugins/ai-chat-backend/src/adapters/http/presenters/uiMessageStream.test.ts` |
| `[DONE]` ends the stream; comment lines are sent while idle                                           | `plugins/ai-chat-backend/src/adapters/http/sse.test.ts`                        |
| No `running` Run means no stream; the two ways to follow, on this backend and on another backend      | `plugins/ai-chat-backend/src/application/usecases/FollowSession.test.ts`       |
| The stream of a Run on another backend sends no text pieces                                           | `plugins/ai-chat-backend/src/integration/twoBackends.test.ts`                  |
| When the reader stops, the channel closes only one time and discards the remaining events             | `plugins/ai-chat-backend/src/application/EventChannel.test.ts`                 |
| A 503 is sent again after `Retry-After`, at most 3 times                                              | `plugins/ai-chat/src/application/busyRetry.test.ts`                            |
| The AI SDK parser can read the stream content, and the content does not carry the original error text | `plugins/ai-chat-backend/src/integration/http.test.ts`                         |

## Related

- [How one message runs: Disconnect and reconnect](../how-it-works.md#disconnect-and-reconnect)
- [02 — The Loop of a Run](02-run-loop.md)
- [05 — Queue, Inserted Messages and Tabs](05-queue-and-tabs.md)
