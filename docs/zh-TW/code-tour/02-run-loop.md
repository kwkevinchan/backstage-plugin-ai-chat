[English](../../code-tour/02-run-loop.md) | 繁體中文

# 02 — 一個 Run 的迴圈

- **涵蓋路徑**：
  - `plugins/ai-chat-backend/src/application/run/RunSupervisor.ts`
  - `packages/ai-chat-harness/src/application/AdvanceRun.ts`
  - `packages/ai-chat-harness/src/domain/nextAction.ts`
  - `packages/ai-chat-harness/src/application/steps/callModel.ts`
  - `packages/ai-chat-harness/src/application/steps/executeTools.ts`
  - `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts`
  - `plugins/ai-chat-backend/src/adapters/persistence/KnexItemLog.ts`
- **對照 commit**：`0cd9dd1`
- **讀法等級**：核心流程

## 問題

一個 Run 開始以後，誰在推它往前走？好幾個後端共用一個資料庫時，怎麼確定只有一個後端在寫？

## 結論

`RunSupervisor` 在一個後端裡管理 Run：保留名額、續租約、處理停止和關機。核心的 `AdvanceRun` 是一個 async generator，每一輪先叫 `heartbeat`，再從資料庫重讀紀錄，交給 `decideNextAction` 決定下一步。迴圈本身不留狀態，所以任何拿到租約的後端都能接著跑。每次寫入都帶 fence，失去租約的後端寫不進去。Run 要以 `completed` 結束時，還有沒讀的使用者訊息，`RunSupervisor` 會重新啟動迴圈再讀一次，最多 20 次。

## 敘述

用 web MVC 對照：`SendMessage` 這個 use case 檢查完權限、建好 Run 之後，把工作交給 `RunSupervisor.launch`，HTTP 回應只是迴圈事件的一個訂閱者。使用者關掉頁面，迴圈照樣跑完。

迴圈每一輪都只看紀錄。紀錄裡最後是模型回覆，就結束。有工具呼叫在等核准，就停下來。有工具呼叫沒有結果，就執行工具。其他情形就呼叫模型。核准之後由另一個後端接手，也是同一套規則。

## 流程圖

![一個 Run 的迴圈](../images/code-tour-02-run-loop.excalidraw.svg)

## 逐步解釋

1. **保留名額，再建立 Run。**
   - **做什麼**：`SendMessage` 先呼叫 `RunSupervisor.reserve`。名額滿了就丟 `BackendBusy`，關機中就丟 `ShuttingDown`。拿到名額才呼叫 `KnexRunRepository.start` 建 Run。
   - **為什麼**：被拒絕的請求什麼都不寫。`concurrentRunsLimit` 只算這個後端，`runsPerUser` 在 `start` 的交易裡算所有後端。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/run/SendMessage.ts#SendMessage`
     - `plugins/ai-chat-backend/src/application/run/RunSupervisor.ts#RunSupervisor`
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#KnexRunRepository`
2. **組出這個 Run 需要的東西。**
   - **做什麼**：`buildRunRequest` 讀 Agent、模型、工具政策和上限。`runLimits` 讓工作時間在使用者權杖到期前 30 秒結束。
   - **為什麼**：工具用使用者的權杖執行。權杖過期之後還在跑的工具會失敗。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/run/buildRunRequest.ts#buildRunRequest`
     - `plugins/ai-chat-backend/src/domain/runLimits.ts#runLimits`
3. **啟動迴圈。**
   - **做什麼**：`launch` 為這個 Run 開一個 `AbortController`，把 fence 和 signal 交給 `AdvanceRun.execute`，再每 10 秒用計時器續一次租約。
   - **為什麼**：模型呼叫可能比租約（30 秒）還久。計時器讓租約不在呼叫中途過期。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/run/RunSupervisor.ts#RunSupervisor`
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#heartbeat`
4. **每一輪先問 `heartbeat`，再重讀紀錄。**
   - **做什麼**：`AdvanceRun` 每輪呼叫 `heartbeat`，拿到 `cancelRequested` 就以 `cancelled` 結束。接著它用 `fromLatestSummary` 讀紀錄，只讀最新摘要之後的部分。
   - **為什麼**：停止請求可能存在別的後端。只讀摘要之後的紀錄，長對話每輪的讀取量才不會一直變大。
   - **在哪裡**：
     - `packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun`
     - `packages/ai-chat-harness/src/application/ports/ItemLog.ts#ItemLog`
5. **決定下一步。**
   - **做什麼**：`decideNextAction` 依序檢查五條規則：模型已回覆且沒有未讀的插入訊息就 `complete`；工作時間用完就 `stop`；有呼叫等核准就 `wait_approval`；有呼叫沒結果就 `execute_tools`；其他情形 `call_model`，但 Step 或工具呼叫用完就 `stop`。
   - **為什麼**：規則只看紀錄，所以同一份紀錄在哪個後端都得到同一個答案。
   - **在哪裡**：`packages/ai-chat-harness/src/domain/nextAction.ts#decideNextAction`
6. **呼叫模型或執行工具。**
   - **做什麼**：`callModel` 做一個 Step，把回覆和工具呼叫一次寫進紀錄，每筆輸出都帶 `readUpToSeq`。`executeTools` 執行沒有結果的呼叫，不是唯讀的工具執行前先寫 `tool_started`。
   - **為什麼**：`readUpToSeq` 記下模型讀到哪裡。`tool_started` 讓接手的後端知道這個呼叫可能已經跑過，改寫 `unknown` 結果，不再跑一次。
   - **在哪裡**：
     - `packages/ai-chat-harness/src/application/steps/callModel.ts#callModel`
     - `packages/ai-chat-harness/src/application/steps/executeTools.ts#executeTools`
7. **寫入都帶 fence。**
   - **做什麼**：`ItemLog.append` 和 `recordUsage` 都要 `RunFence`。fence 的 `leaseOwner` 不是目前持有租約的值，就丟 `LeaseLost`，這次寫入完全不生效。
   - **為什麼**：一個卡住的舊後端醒來時，別的後端可能已經接手。fence 讓舊後端的寫入失敗，而不是弄亂對話。
   - **在哪裡**：
     - `packages/ai-chat-harness/src/application/ports/ItemLog.ts#RunFence`
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexItemLog.ts#KnexItemLog`
8. **寫入結束狀態，必要時重讀。**
   - **做什麼**：迴圈送出 `run.ended` 後，`settle` 寫入狀態。正常結束時帶 `requireAllRead`。這個 Run 還有 `seq` 大於 `read_up_to_seq` 的使用者訊息時，`transition` 丟 `UnreadMessages`，`settle` 回 `'unread'`，`RunSupervisor` 用同一個租約重新啟動迴圈。超過 `MAX_REREADS`（20）次就以錯誤結束。
   - **為什麼**：模型回覆的同時，使用者可能插入了一則訊息。重讀讓模型在結束前讀到它。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/run/RunSupervisor.ts#MAX_REREADS`
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#transition`
9. **停止、卡住和關機。**
   - **做什麼**：停止請求讓 `AbortController` 中止。Step 在 10 秒內沒停，`stopWatch` 放棄等待，直接寫 `cancelled`。`shutdown` 先拒絕新 Run，最多等 20 秒，再把沒結束的 Run 標成 `expired`。
   - **為什麼**：不看 signal 的工具不能讓名額一直被佔住。關機時留下的 Run 必須有結束狀態，畫面才不會一直顯示執行中。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/run/RunSupervisor.ts#DEFAULT_STOP_GRACE_MS`
     - `plugins/ai-chat-backend/src/application/run/ExpireStaleRuns.ts#ExpireStaleRuns`

## 規則表

| 規則                                                         | 守住它的測試                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 下一步只由紀錄決定，五條規則照順序                           | `packages/ai-chat-harness/src/domain/nextAction.test.ts`                                                                                                                                                                                                                                                                                                                            |
| 一個對話同時只有一個沒結束的 Run；失去租約的寫入一律被拒絕   | `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.test.ts`                                                                                                                                                                                                                                                                                                        |
| 每種 `ItemLog` 實作都符合同一份契約                          | `packages/ai-chat-harness/src/testing/InMemoryItemLog.test.ts`、`plugins/ai-chat-backend/src/adapters/persistence/KnexItemLog.test.ts`                                                                                                                                                                                                                                              |
| 名額、停止寬限、關機和重讀的行為                             | `plugins/ai-chat-backend/src/application/run/RunSupervisor.test.ts`、`plugins/ai-chat-backend/src/application/run/RunSupervisor.cancel.test.ts`、`plugins/ai-chat-backend/src/application/run/RunSupervisor.shutdown.test.ts`、`plugins/ai-chat-backend/src/application/run/RunSupervisor.model.test.ts`、`plugins/ai-chat-backend/src/application/run/RunSupervisor.queue.test.ts` |
| 兩個後端共用資料庫：接手、關機只結束自己的 Run、沒關機就停掉 | `plugins/ai-chat-backend/src/integration/twoBackends.test.ts`                                                                                                                                                                                                                                                                                                                       |
| 中止之後，模型串流不再送出任何內容                           | `packages/ai-chat-harness/src/application/abortStall.test.ts`                                                                                                                                                                                                                                                                                                                       |

## 延伸

- [一則訊息怎麼跑](../how-it-works.md)
- [01 — 程式地圖](01-map.md)
- [03 — 核准和權限](03-approvals-and-permissions.md)
- [05 — 佇列和多分頁](05-queue-and-tabs.md)
