[English](../../code-tour/04-streaming-and-reconnect.md) | 繁體中文

# 04 — 串流和斷線重連

- **涵蓋路徑**：
  - `plugins/ai-chat-backend/src/adapters/http/sse.ts`
  - `plugins/ai-chat-backend/src/adapters/http/presenters/uiMessageStream.ts`
  - `plugins/ai-chat-backend/src/adapters/http/controllers/runs.ts`
  - `plugins/ai-chat-backend/src/application/usecases/FollowSession.ts`
  - `plugins/ai-chat-backend/src/application/EventChannel.ts`
  - `plugins/ai-chat/src/adapters/AiChatTransport.ts`
  - `plugins/ai-chat/src/application/useStreamReconnect.ts`
- **對照 commit**：`0cd9dd1`
- **讀法等級**：核心流程

## 問題

模型的回覆怎麼一個字一個字送到頁面？連線斷掉、或是 Run 在另一台後端上跑時，頁面怎麼接回來，又不重複顯示？

## 結論

迴圈的事件先進 `RunSupervisor`，再分給每個訂閱者。HTTP 回應是其中一個訂閱者：`UiMessageStreamPresenter` 把事件轉成 Vercel AI SDK 的 UI message stream，`sendUiMessageStream` 用 SSE 送出。每筆紀錄都附上它的 `seq`，presenter 跳過已經送過的 `seq`。斷線後，頁面呼叫 `GET /sessions/:id/stream`，`FollowSession` 從這個 Run 的第一筆紀錄重送，再接上後面的事件。Run 在本機就訂閱事件；在別台後端就每秒讀一次資料庫。

## 敘述

斷線不會停掉 Run，迴圈不需要讀者。重連的頁面拿到的是「目前為止的紀錄」加上「之後的事件」，兩段之間可能重疊，所以去重複靠 `seq`，不靠時間。

這個串流不用 SSE 的 `id:` 欄位，也不讀 `Last-Event-ID`。路由接受 `afterSeq` 查詢參數，但前端重連時不帶它：AI SDK 要從整個 Run 找回工具的部分，所以後端每次都從 Run 的第一筆紀錄重送。

## 流程圖

![串流和斷線重連](../images/code-tour-04-streaming-and-reconnect.excalidraw.svg)

## 逐步解釋

1. **送出訊息，回應就是串流。**
   - **做什麼**：`AiChatTransport.sendMessages` 只送最後一則使用者訊息。後端回 503 時，`retryWhenBusy` 照 `Retry-After` 等待再送，最多 3 次。
   - **為什麼**：歷史在後端的紀錄裡，前端不用再送一次。503 表示這台後端名額滿了，換一次請求可能落到別台。
   - **在哪裡**：
     - `plugins/ai-chat/src/adapters/AiChatTransport.ts#AiChatTransport`
     - `plugins/ai-chat/src/adapters/busyRetry.ts#retryWhenBusy`
2. **一個 Run 有很多訂閱者。**
   - **做什麼**：`RunSupervisor` 把每個事件 `push` 進每個訂閱者的 `EventChannel`。`push` 不等待，讀者用 `for await` 依序取出。讀者停下時，channel 丟掉剩下的事件。
   - **為什麼**：一個慢的讀者不能拖慢迴圈。第一個訂閱者是發起請求的 HTTP 回應，重連的頁面是之後加入的訂閱者。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/EventChannel.ts#EventChannel`
     - `plugins/ai-chat-backend/src/application/RunSupervisor.ts#RunSupervisor`
3. **把事件轉成 UI message stream。**
   - **做什麼**：presenter 把模型文字轉成 `text-start`、`text-delta`、`text-end`，把推理內容轉成 `reasoning-*`。工具呼叫等紀錄完整才送。每筆紀錄送一個暫時的 `data-item`，帶它的 `seq`。
   - **為什麼**：只有 presenter 知道 AI SDK 的協定，其他層只看事件。工具輸入在呼叫完整之前還不知道，所以不先送。
   - **在哪裡**：`plugins/ai-chat-backend/src/adapters/http/presenters/uiMessageStream.ts#UiMessageStreamPresenter`
4. **用 SSE 送出。**
   - **做什麼**：`sendUiMessageStream` 每個 chunk 寫一行 `data:`，最後寫 `[DONE]`。沒有資料時，每 15 秒寫一行註解。
   - **為什麼**：註解行讓 proxy 不關掉閒置的連線。Run 失敗時，頁面只收到固定的文字，真正的錯誤只進 log。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/adapters/http/sse.ts#sendUiMessageStream`
     - `plugins/ai-chat-backend/src/adapters/http/sse.ts#DEFAULT_KEEP_ALIVE_MS`
5. **斷線後排一次重連。**
   - **做什麼**：Run 還在跑時連線斷了，`useStreamReconnect` 等待後再接。第一次等 1 秒，每次加倍，最多 15 秒，最多試 5 次。
   - **為什麼**：網路切換、筆電睡眠、proxy 切斷長連線都會讓串流斷掉。等待加倍避免一直打後端。
   - **在哪裡**：
     - `plugins/ai-chat/src/application/useStreamReconnect.ts#useStreamReconnect`
     - `plugins/ai-chat/src/application/sessionChatHelpers.ts#MAX_STREAM_RECONNECTS`
6. **接回同一個 Run。**
   - **做什麼**：`reconnectToStream` 呼叫 `GET /sessions/:id/stream`。`FollowSession` 檢查讀取權限，找出 `running` 的 Run。沒有 Run、Run 已結束、或 Run 在等核准時，回應是 204。
   - **為什麼**：等核准的 Run 如果還開著串流，`useChat` 會停在 `streaming`，核准就送不出去。
   - **在哪裡**：
     - `plugins/ai-chat/src/adapters/AiChatTransport.ts#AiChatTransport`
     - `plugins/ai-chat-backend/src/application/usecases/FollowSession.ts#FollowSession`
7. **Run 在這台後端：先訂閱，再讀紀錄。**
   - **做什麼**：`FollowSession` 先 `subscribe`，再讀紀錄。正在產生的模型文字還沒寫進紀錄，所以它另外取出這段文字，以 `resumeText` 送給 presenter。
   - **為什麼**：先訂閱才不會漏掉讀取期間寫入的紀錄。這筆紀錄會同時出現在紀錄和事件裡，presenter 靠 `seq` 跳過第二次。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/usecases/FollowSession.ts#FollowSession`
     - `plugins/ai-chat-backend/src/adapters/http/controllers/runs.ts#RunsController`
8. **Run 在別台後端：每秒讀一次。**
   - **做什麼**：`FollowSession` 先重送存好的紀錄，再每秒讀一次比游標新的紀錄，只送完整的紀錄。Run 離開 `running` 時，送出和本機一樣的結束，停止讀取。連續讀取失敗 3 次也停止。
   - **為什麼**：事件只在跑迴圈的那台後端的記憶體裡。資料庫是所有後端都看得到的東西。
   - **在哪裡**：`plugins/ai-chat-backend/src/application/usecases/FollowSession.ts#FollowSession`
9. **被分享的人一律讀資料庫。**
   - **做什麼**：被分享的人只能跟隨即時分享。即使迴圈在這台後端，也用每秒讀取，而且每次讀取都重新讀分享。
   - **為什麼**：迴圈的事件帶有分享範圍外的工具輸出和文字片段。分享被取消或到期時，串流在一個間隔內結束。
   - **在哪裡**：`plugins/ai-chat-backend/src/application/sessionRead.ts#shareeView`

## 規則表

| 規則                                                         | 守住它的測試                                                                     |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| 重送的紀錄和之後的事件不重複；`seq` 已送過的紀錄被跳過       | `plugins/ai-chat-backend/src/adapters/http/presenters/uiMessageStream.test.ts`   |
| `[DONE]` 收尾，閒置時送註解行                                | `plugins/ai-chat-backend/src/adapters/http/sse.test.ts`                          |
| 沒有 `running` 的 Run 就沒有串流；本機和別台後端的兩種跟隨   | `plugins/ai-chat-backend/src/application/usecases/FollowSession.test.ts`         |
| 別台後端在跑的 Run 串流時不送文字片段                        | `plugins/ai-chat-backend/src/integration/twoBackends.test.ts`                    |
| 讀者停下時，channel 只關一次並丟掉剩下的事件                 | `plugins/ai-chat-backend/src/application/EventChannel.test.ts`                   |
| 503 依 `Retry-After` 重送，最多 3 次                         | `plugins/ai-chat/src/adapters/busyRetry.test.ts`                                 |
| 串流的內容用 AI SDK 的 parser 讀得回來，不帶出錯誤的原文     | `plugins/ai-chat-backend/src/integration/http.test.ts`                           |

## 延伸

- [一則訊息怎麼跑：斷線和重新接上](../how-it-works.md#斷線和重新接上)
- [02 — 一個 Run 的迴圈](02-run-loop.md)
- [05 — 佇列和多分頁](05-queue-and-tabs.md)
