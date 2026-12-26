[English](../../code-tour/05-queue-and-tabs.md) | 繁體中文

# 05 — 佇列、插入訊息和多分頁

- **涵蓋路徑**：
  - `plugins/ai-chat-backend/src/application/usecases/InsertMessage.ts`
  - `plugins/ai-chat-backend/src/application/usecases/QueueService.ts`
  - `plugins/ai-chat-backend/src/application/afterRun.ts`
  - `plugins/ai-chat-backend/src/adapters/persistence/KnexItemLog.ts`
  - `packages/ai-chat-harness/src/domain/inputs.ts`
  - `plugins/ai-chat-backend/src/adapters/backstage/SignalsNotifier.ts`
  - `plugins/ai-chat/src/application/useQueueActions.ts`
  - `plugins/ai-chat/src/application/useCrossTabSync.ts`
  - `plugins/ai-chat/src/adapters/assistantUi/useThreadListLiveUpdates.ts`
- **對照 commit**：`0cd9dd1`
- **讀法等級**：核心流程

## 問題

Run 還在跑時，使用者又打了一則訊息，這則訊息去哪裡？同一個對話開在兩個分頁，一邊的變化怎麼讓另一邊知道？

## 結論

Run 進行中的新訊息有兩條路。插入訊息直接寫成一筆 `delivery: 'inserted'` 的使用者紀錄，模型下一次呼叫就讀到。佇列訊息存在另一張表，等 Run 正常結束才由 `afterRun` 送出，開始下一個 Run。兩條路都只寫資料庫，所以任何後端都能接請求。分頁之間不直接溝通：後端用 Backstage Signals 告訴擁有者對話的活動變了，對話列表再用低頻輪詢補上，對話畫面看到活動變化時重新讀取或接上串流。

## 敘述

插入訊息不開新的 Run，也不開串流。它只是一筆紀錄，而迴圈每一輪都重讀紀錄，所以跑迴圈的後端自然讀得到。模型讀到哪裡，記在輸出的 `readUpToSeq` 上。Run 要結束時，還有沒讀的插入訊息，迴圈會再跑一次。

佇列是「這個 Run 結束後再說」。Run 失敗、被停止、或被上限切斷時，佇列不自動送出，改成暫停，等使用者按繼續。上一個 Run 出錯時自動送下一則，可能讓錯誤擴大。

## 流程圖

![佇列、插入訊息和多分頁](../images/code-tour-05-queue-and-tabs.excalidraw.svg)

## 逐步解釋

1. **插入一則訊息。**
   - **做什麼**：`POST /sessions/:id/runs/:runId/messages` 進到 `InsertMessage`。它確認擁有者和讀取權限，外部 AgentRuntime 沒宣告 `insertMessage` 時丟 `InsertNotSupported`，再寫一筆 `delivery: 'inserted'` 的 `user_message`。
   - **為什麼**：這個請求只寫入，不需要跑迴圈的那台後端。
   - **在哪裡**：`plugins/ai-chat-backend/src/application/usecases/InsertMessage.ts#InsertMessage`
2. **資料庫守住插入的條件。**
   - **做什麼**：`KnexItemLog.append` 在同一個交易裡確認 Run 是 `running`、租約沒過期，再檢查這個 Run 的插入數量沒超過 `maxInsertsPerRun`。
   - **為什麼**：檢查放在 `next_seq` 的 UPDATE 之後，兩個同時的插入不會都通過上限。
   - **在哪裡**：`plugins/ai-chat-backend/src/adapters/persistence/KnexItemLog.ts#KnexItemLog`
3. **模型讀到插入訊息。**
   - **做什麼**：`unreadInserted` 找出這個 Run 中，`seq` 大於所有輸出 `readUpToSeq` 的插入訊息。`inCausalOrder` 把每則插入訊息排到第一個讀到它的輸出之前。`callModel` 對第一次讀到的訊息送 `message.read` 事件。
   - **為什麼**：插入訊息的 `seq` 比它之前的輸出小，照 `seq` 排會放錯位置。只改位置、不改 `seq`，摘要仍然照 `seq` 覆蓋。
   - **在哪裡**：
     - `packages/ai-chat-harness/src/domain/inputs.ts#unreadInserted`
     - `packages/ai-chat-harness/src/domain/inputs.ts#inCausalOrder`
4. **還有沒讀的就不結束。**
   - **做什麼**：`decideNextAction` 只在沒有未讀插入訊息時回傳 `complete`。模型輸出寫入時，`KnexItemLog` 把 `runs.read_up_to_seq` 提高到輸出讀到的位置。結束時 `transition` 再檢查一次。
   - **為什麼**：模型回覆的同時插入的訊息，在迴圈決定結束時可能還沒寫入。結束前的檢查和插入在同一列上加鎖，兩者不會錯過彼此。
   - **在哪裡**：
     - `packages/ai-chat-harness/src/domain/nextAction.ts#decideNextAction`
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#transition`
5. **排進佇列。**
   - **做什麼**：`QueueService` 處理列出、排入、修改、刪除、重排和繼續。排入最多 `aiChat.input.queue.maxMessages` 則（預設 5）。`QueueService.insert` 把一則佇列訊息改成插入訊息。
   - **為什麼**：佇列存在自己的表，不是紀錄。使用者可以在送出前修改或刪除它。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/usecases/QueueService.ts#QueueService`
     - `plugins/ai-chat-backend/src/domain/queue.ts#DEFAULT_QUEUE_MAX_MESSAGES`
6. **Run 結束後決定佇列怎麼辦。**
   - **做什麼**：`createAfterRun` 依序判斷：等核准就不動；佇列空了就不動；Run 用的是委派憑證就暫停；不是正常結束就暫停；權杖撐不過下一個 Run 就暫停；後端關機中就暫停；其他情形用剛結束的 Run 的身分送出第一則。結果以 `queue.state` 事件送給訂閱者。
   - **為什麼**：自動送出的 Run 沒有使用者在旁邊看。權杖不夠撐完一個 Run，工具會在中途失敗。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/afterRun.ts#createAfterRun`
     - `plugins/ai-chat-backend/src/domain/queue.ts#canAutoStart`
     - `plugins/ai-chat-backend/src/application/usecases/StartNextQueued.ts#StartNextQueued`
7. **前端的佇列。**
   - **做什麼**：`useQueueActions` 呼叫佇列的路由。`createQueueAdapter` 把佇列和未讀的插入訊息接成 assistant-ui 的兩條佇列，自己不存狀態。
   - **為什麼**：兩條佇列的內容都以後端為準，另一個分頁改過的佇列重新讀取就一致。
   - **在哪裡**：
     - `plugins/ai-chat/src/application/useQueueActions.ts#useQueueActions`
     - `plugins/ai-chat/src/adapters/assistantUi/queueAdapter.ts#createQueueAdapter`
8. **後端通知活動變化。**
   - **做什麼**：`RunSupervisor` 在 Run 開始、等核准、回覆完成、結束時呼叫 `notifyActivity`。`SignalsNotifier` 在 `ai-chat` 頻道發送給擁有者，活動是 `running`、`waiting_approval`、`replied` 或 `idle`。
   - **為什麼**：Signals 沒裝或發送失敗時，Run 不能因此失敗，所以失敗只寫 log。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/notifyActivity.ts#notifyActivity`
     - `plugins/ai-chat-backend/src/adapters/backstage/SignalsNotifier.ts#SignalsNotifier`
     - `plugins/ai-chat-common/src/signals.ts#AI_CHAT_SIGNAL_CHANNEL`
9. **分頁之間保持一致。**
   - **做什麼**：`useThreadListLiveUpdates` 訂閱 Signals，另外每 15 秒輪詢一次對話列表，分頁隱藏時暫停。沒有 Signals 而有對話在跑時，改成每 3 秒。`useCrossTabSync` 在視窗取得焦點時重讀佇列；看到這個對話變成 `running`、而畫面不在串流中，就重新讀取再接上串流。
   - **為什麼**：分頁之間沒有直接的管道。以後端為準，任何分頁、任何裝置都得到同樣的結果。
   - **在哪裡**：
     - `plugins/ai-chat/src/adapters/assistantUi/useThreadListLiveUpdates.ts#useThreadListLiveUpdates`
     - `plugins/ai-chat/src/application/useCrossTabSync.ts#useCrossTabSync`

## 規則表

| 規則                                                             | 守住它的測試                                                                                                                                         |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 未讀的插入訊息由 `readUpToSeq` 算出，並排到讀到它的輸出之前      | `packages/ai-chat-harness/src/domain/inputs.test.ts`、`packages/ai-chat-harness/src/application/insertedMessages.test.ts`                            |
| 有未讀的插入訊息時，Run 以同一個租約再跑一次                     | `plugins/ai-chat-backend/src/application/RunSupervisor.queue.test.ts`                                                                                |
| 插入上限和佇列上限，同時的請求也不會超過                         | `plugins/ai-chat-backend/src/integration/inputFlows.test.ts`、`plugins/ai-chat-backend/src/adapters/persistence/KnexQueuedMessageRepository.test.ts` |
| 佇列只在正常結束後自動送出，其他情形暫停                         | `plugins/ai-chat-backend/src/application/afterRun.test.ts`                                                                                           |
| 跨後端：插入訊息被接手的後端讀到；佇列用最後一個核准者的身分送出 | `plugins/ai-chat-backend/src/integration/twoBackends.test.ts`                                                                                        |
| Signals 發送失敗不影響 Run                                       | `plugins/ai-chat-backend/src/adapters/backstage/SignalsNotifier.test.ts`                                                                             |
| 列表輪詢在失敗時延長間隔，分頁隱藏時暫停                         | `plugins/ai-chat/src/adapters/assistantUi/useThreadListLiveUpdates.test.tsx`                                                                         |

## 延伸

- [使用對話](../user-guide/15-use-chat.md)
- [附件和輸入](../user-guide/09-attachments-and-input.md)
- [02 — 一個 Run 的迴圈](02-run-loop.md)
- [04 — 串流和斷線重連](04-streaming-and-reconnect.md)
