# 一則訊息怎麼跑完

[English](../how-it-works.md) | 繁體中文

名詞寫法統一以[名詞表](glossary.md)為準。

這篇回答：從使用者按下送出，到畫面收到回覆，中間經過哪些程式？內容沿用[AI Chat 入門](primer.md)的例子。第一則訊息「payments 服務現在狀態如何？」走完一般的路徑。第二則訊息「請重啟 payments」多了停下來等核准。最後幾節說明斷線、停止、逾時，以及有多個後端 replica 時誰在跑 Run。

- [整體分工](#整體分工)
- [第一則訊息：直接跑完](#第一則訊息直接跑完)
- [第二則訊息：停下來等核准](#第二則訊息停下來等核准)
- [斷線和重新接上](#斷線和重新接上)
- [停止和逾時](#停止和逾時)
- [多個 replica 時誰在跑](#多個-replica-時誰在跑)
- [外部 AgentRuntime 的 Run](#外部-agentruntime-的-run)

## 整體分工

後端照 clean architecture 分層。對照 web MVC：路由和 controller 是 C，use case 是 service 層，repository 是 model 層。

| 層         | 做什麼                                            | 主要程式                                                                                  |
| ---------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 前端       | 把訊息送給後端，讀回應串流                        | `plugins/ai-chat/src/adapters/AiChatTransport.ts#AiChatTransport`                         |
| 路由       | 認出使用者、解析請求、把錯誤轉成 HTTP 狀態        | `plugins/ai-chat-backend/src/adapters/http/router.ts#createRouter`                        |
| use case   | 檢查擁有者和權限、建立 Run、寫第一筆紀錄          | `plugins/ai-chat-backend/src/application/run/SendMessage.ts#SendMessage`                  |
| supervisor | 在這個後端裡跑 Run 的迴圈、續租約、處理停止和關機 | `plugins/ai-chat-backend/src/application/run/RunSupervisor.ts#RunSupervisor`              |
| 核心迴圈   | 每一輪讀紀錄、決定下一步、呼叫模型或工具          | `packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun`                       |
| 資料庫     | 對話、Run、紀錄、租約                             | `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#KnexRunRepository` |

核心迴圈不記任何狀態。每一輪都從資料庫讀紀錄，再由 `packages/ai-chat-harness/src/domain/nextAction.ts#decideNextAction` 決定下一步。所以任何一個後端都可以接著跑同一個 Run，例如核准之後。

## 第一則訊息：直接跑完

### 1. 送出

1. 前端的 `AiChatTransport.sendMessages` 只送最後一則使用者訊息，不送整段歷史。後端自己有歷史。
2. 請求是 `POST /api/ai-chat/sessions/:id/runs`。後端回 503 時，前端依 `Retry-After` 等一下再送，最多重送 3 次（`plugins/ai-chat/src/application/busyRetry.ts#retryWhenBusy`）。

### 2. 路由和檢查

1. 路由用 `plugins/ai-chat-backend/src/adapters/backstage/principalFromRequest.ts#principalFromRequest` 認出使用者。只接受使用者的 token，不接受服務的 token。它也讀出 token 什麼時候到期。
2. 請求內容超過 256 KB 時回 413。格式不對時回 400。
3. `SendMessage` 依序檢查：
   1. 對話存在、使用者是擁有者，而且 `ai-chat.session.read` 允許這個使用者。否則回 404，和對話不存在的回應一樣。
   2. 這個後端還有空位（`RunSupervisor.reserve`）。滿了回 503 `BackendBusy`，關機中回 503，兩者都帶 `Retry-After`。
   3. 圖片和引用合乎上限。引用的實體用使用者的身分讀取。
   4. 建立 Run（`KnexRunRepository.start`）。這個對話已經有沒結束的 Run 時回 409。使用者沒結束的 Run 已經有 `runsPerUser` 個時回 429。
4. 以上任何一項失敗，都不會寫下任何紀錄，也不會開始 Run。

### 3. 開始 Run

1. `SendMessage` 寫一筆稽核紀錄 `run-start`。
2. 對話還沒綁定實體、這是第一則訊息、請求帶著實體頁，而且使用者讀得到那個實體時，對話綁定那個實體。
3. `plugins/ai-chat-backend/src/application/run/buildRunRequest.ts#buildRunRequest` 組出這個 Run 要的東西：Agent、模型、工具政策、上限。工作時間的上限會縮短到使用者 token 到期前 30 秒（`plugins/ai-chat-backend/src/domain/runLimits.ts#runLimits`）。
4. 使用者訊息以 `user_message` 寫進紀錄。這次寫入帶著 Run 的 fence。
5. `RunSupervisor.launch` 在背景開始迴圈，並把 Run 的事件交給這個 HTTP 回應。

### 4. 迴圈的每一輪

`AdvanceRun` 每一輪做這些事：

1. 呼叫 `heartbeat`：續租約，並讀取有沒有停止請求。
2. 從最新的摘要之後讀紀錄。
3. `decideNextAction` 決定下一步。規則依序是：
   1. 最後一筆是模型的回覆，沒有沒結果的工具呼叫，插入的訊息都讀過了：結束（`completed`）。
   2. 工作時間用完：停止。
   3. 有工具呼叫要核准、還沒有決定：等待核准。
   4. 有工具呼叫還沒有結果：執行工具。
   5. 其他情形：呼叫模型。Step 或工具呼叫用完時改為停止。

第一則訊息的紀錄只有使用者訊息，所以第一輪是呼叫模型。

### 5. 呼叫模型（Step 1）

`packages/ai-chat-harness/src/application/steps/callModel.ts#callModel` 做一個 Step：

1. 列出這個對話能用的工具。工具集要同時符合三個條件：對話開著它、Agent 有列它、使用者有 `ai-chat.toolset.use` 權限（`plugins/ai-chat-backend/src/application/ToolsetScope.ts#ToolsetScope`）。權限每個 Step 都重新問一次。
2. 拿掉工具政策是 `deny` 的工具。
3. 執行 context provider，加入使用者、對話綁定的實體、目前的計畫。
4. 模型輸入超過 `context.tokenBudget` 時，先把舊的 Step 摘要成一筆 `summary`。
5. 呼叫模型。設了 `requestsPerMinute` 時，超過上限的呼叫等到下一分鐘。模型的文字一邊收到一邊送給畫面。
6. 模型要求呼叫 `dev-actions:list-services`。迴圈用 `packages/ai-chat-harness/src/domain/policy.ts#decidePolicy` 記下這個呼叫的工具政策：它是唯讀的，所以是 `allow`。
7. 模型的回答和工具呼叫一起寫進紀錄。

### 6. 執行工具

下一輪，`decideNextAction` 看到一個沒結果的呼叫，交給 `packages/ai-chat-harness/src/application/steps/executeTools.ts#executeTools`：

1. 連續的唯讀呼叫同時執行，最多 `readConcurrency` 個。不是唯讀的呼叫一次只跑一個。
2. 執行前，後端用當下的設定再檢查一次（`plugins/ai-chat-backend/src/adapters/tools/toolGuard.ts#runGuardedExecute`）：工具還在不在、還是不是唯讀、輸入還符不符合 schema、工具政策有沒有改。
3. 後端用使用者的身分呼叫 action（`plugins/ai-chat-backend/src/adapters/backstage/ActionsToolGateway.ts#ActionsToolGateway`）。
4. 輸出先拿掉 `toolOutput` 指定的欄位，再截到字元上限，然後寫成 `tool_result`。

### 7. 回答和結束（Step 2）

1. 下一輪又是呼叫模型。模型讀到工具結果，回答「payments 正在執行」。
2. 再下一輪，`decideNextAction` 看到最後一筆是模型的回覆，Run 結束。
3. `RunSupervisor` 把 Run 寫成 `completed`，放出空位。
4. 佇列有訊息、而且 Run 是正常結束時，後端送出佇列的第一則，開始下一個 Run（`plugins/ai-chat-backend/src/application/run/afterRun.ts#createAfterRun`）。
5. 畫面收到 Run 結束的事件，串流結束。
6. 這是對話第一個正常結束的 Run，而且對話還沒有標題時，後端再呼叫一次模型取標題。這不算 Step。

### 8. 回應串流

1. `plugins/ai-chat-backend/src/adapters/http/sse.ts#sendUiMessageStream` 用 SSE 送出 Vercel AI SDK 的 UI message stream。最後一行是 `[DONE]`。
2. 沒有資料時，每 15 秒送一行註解，避免 proxy 關掉連線。
3. 串流開始後才發生的錯誤，畫面只收到固定的文字 "The run stopped."。原本的錯誤只寫在 log。

## 第二則訊息：停下來等核准

### 1. 模型要求重啟

1. 第二則訊息開始 Run 2。Step 1 的模型要求呼叫 `dev-actions:restart-service`。
2. 這個 action 不是唯讀，`decidePolicy` 記下 `ask`。
3. 下一輪，`decideNextAction` 看到要核准、沒有決定的呼叫，Run 的結果是 `waiting_approval`。
4. `RunSupervisor` 把 Run 寫成 `waiting_approval`，同時清掉租約，放出空位。
5. 串流結束。畫面顯示這個呼叫和它的輸入，等使用者決定。
6. 這時沒有任何後端在跑 Run 2，也沒有計時器會結束它。

### 2. 使用者決定

1. 畫面送出 `POST /api/ai-chat/sessions/:id/tool-calls/:callId/decision`。
2. `plugins/ai-chat-backend/src/application/run/DecideApproval.ts#DecideApproval` 依序做：
   1. 確認使用者是擁有者，而且 `ai-chat.session.read` 允許這個使用者。
   2. 確認這個呼叫要核准、還沒有結果，而且 Run 正在 `waiting_approval`。否則回 409。
   3. 寫稽核紀錄 `tool-call-approve` 或 `tool-call-deny`，再寫一筆 `approval` 紀錄。兩個請求同時決定同一個呼叫時，先寫進去的決定有效。
3. `plugins/ai-chat-backend/src/application/run/resumeIfDecided.ts#resumeIfDecided` 檢查：這個 Step 所有要核准的呼叫都有決定了嗎？
   - 還有呼叫在等：回 JSON，Run 繼續等。
   - 都有決定：搶 Run 的租約。搶到的請求開始迴圈，它的回應就是 Run 的串流。

### 3. 繼續跑

1. 迴圈從紀錄接著跑。`decideNextAction` 看到呼叫有了 `allow` 決定、還沒有結果，所以執行工具。
2. 不是唯讀的工具執行前，迴圈先問一次 `heartbeat`。使用者已經要求停止時，工具不執行。
3. 執行前先寫一筆 `tool_started`。迴圈看到有 `tool_started`、沒有結果的呼叫時，不會再執行它，而是寫一個 `unknown` 結果。所以同一個寫入不會執行兩次。
4. 設了 `writesPerMinute` 時，這次執行先用掉一次額度。沒有額度時不執行，結果寫明原因，Run 繼續。
5. 工具用做決定的那個請求的使用者身分執行。只有擁有者能做決定，所以還是擁有者。
6. 模型讀到結果，回報重啟完成。Run 2 結束。

### 決定之後請求斷掉

決定寫進去了、迴圈還沒開始，請求就斷了：Run 停在 `waiting_approval`，但所有呼叫都有決定。畫面送 `POST /api/ai-chat/sessions/:id/resume`，`plugins/ai-chat-backend/src/application/run/ResumeRun.ts#ResumeRun` 用同樣的 `resumeIfDecided` 接著跑。

## 斷線和重新接上

1. 畫面斷線不會停止 Run。迴圈不依賴任何讀者。
2. Run 還在跑時，前端等一下再接上：第一次等 1 秒，每次加倍，最多 15 秒，最多試 5 次（`plugins/ai-chat/src/application/useStreamReconnect.ts#useStreamReconnect`）。
3. 重新接上用 `GET /api/ai-chat/sessions/:id/stream`，由 `plugins/ai-chat-backend/src/application/run/FollowSession.ts#FollowSession` 處理：
   - Run 在這個後端上跑：先訂閱事件，再讀紀錄。正在打的那段模型文字也一起送。
   - Run 在別的後端上跑：先重播已存的紀錄，之後每秒讀一次紀錄，只送已完成的紀錄。
   - 沒有 Run、Run 已結束，或在等核准：回 204。
4. 後端從這個 Run 的第一筆紀錄重播，畫面不會重複顯示。
5. 被分享的人也可以跟著看，只看得到分享範圍內的紀錄。

## 停止和逾時

### 使用者停止

1. 畫面送 `POST /api/ai-chat/sessions/:id/runs/:runId/cancel`，回 202。Run 已經結束時回 409。
2. `plugins/ai-chat-backend/src/application/run/CancelRun.ts#CancelRun` 先確認使用者讀得到這個對話，再確認有 `ai-chat.run.cancel`。不通過時回 404。
3. 它寫稽核紀錄 `run-cancel`，在資料庫的 Run 上記下停止請求。
4. 迴圈在這個後端上：馬上停止。
5. 迴圈在別的後端上：用 PostgreSQL 時，`plugins/ai-chat-backend/src/adapters/persistence/PgRunCancelSignal.ts#PgRunCancelSignal` 用 `LISTEN`／`NOTIFY` 通知那個後端。用 SQLite 時，那個後端在下一次 `heartbeat` 讀到。
6. Run 在等核准：直接改成 `cancelled`。
7. 已經存下來的結果會留著。
8. 迴圈被要求停止後 10 秒內還沒停的 Step，supervisor 不再等它，直接把 Run 寫成 `cancelled`。

### 逾時

| 上限                             | 到了之後                                                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `runTimeoutSeconds`              | 進行中的模型呼叫和工具呼叫都被中止。Run 結束為 `completed`，結束原因 `timeout`                               |
| `toolTimeoutSeconds`             | 這個工具呼叫得到 `timeout` 結果，Run 繼續。不是唯讀的工具逾時後，同一個 Step 後面不是唯讀的呼叫不執行        |
| `llm.timeoutSeconds`             | 這次模型呼叫失敗，Run 結束為 `failed`                                                                        |
| `maxSteps`、`maxToolCallsPerRun` | 不再呼叫模型。Run 結束為 `completed`，結束原因 `max_steps` 或 `max_tool_calls`。已要求的工具呼叫還是會有結果 |

工作時間到了時，等待核准或核准過但還沒執行的呼叫都不執行。工具用的是使用者的 token，時間到了以後 token 可能已經到期。

## 多個 replica 時誰在跑

幾個後端共用同一個資料庫時，規則如下。

### 租約

1. 開始迴圈的後端持有 Run 的租約。租約 30 秒，迴圈每 10 秒續一次。
2. 每次寫紀錄都帶 fence。租約換人之後，舊後端的寫入會被拒絕。
3. 等核准的 Run 沒有租約。做決定時，搶到租約的那個後端接著跑，任何一個後端都可以。

### 後端停了

1. Backstage 排程器（`scheduler.scheduleTask`）每 30 秒由其中一個 replica 跑一次 `plugins/ai-chat-backend/src/application/run/ExpireStaleRuns.ts#ExpireStaleRuns`（同一時間只有一個 replica 執行）。它把租約過期、還在 `running` 的 Run，或等核准超過 `aiChat.approvalTimeoutSeconds` 的 Run 標成 `expired`。
2. 這個 Run 不會被別的後端接著跑。對話可以開始新的 Run。
3. 有安裝 Notifications 模組時，擁有者收到通知，連結指向 `aiChat.notifications.linkPath`（預設 `/ai-chat`）加上對話 id。

### 後端關機

1. 關機前，`RunSupervisor.shutdown` 先拒絕新的 Run（回 503 和 `Retry-After: 1`）。
2. 它最多等 20 秒，讓進行中的 Run 跑完。
3. 還沒跑完的 Run 被中止，標成 `expired`，結束原因 `shutdown`。

### 哪些上限算全部後端，哪些算單一後端

| 上限                                   | 範圍                                             |
| -------------------------------------- | ------------------------------------------------ |
| `runsPerUser`                          | 全部後端（資料庫）                               |
| `llm.requestsPerMinute`                | 全部後端（資料庫）                               |
| `writesPerMinute`                      | 全部後端（資料庫）                               |
| `concurrentRunsLimit`                  | 單一後端                                         |
| `asyncTasks.<id>.polling.maxPerMinute` | 單一後端；N 個 replica 時，一位使用者最多讀 N 倍 |

## 外部 AgentRuntime 的 Run

Agent 設了 `runtime` 時，`plugins/ai-chat-backend/src/application/externalRuntime/AgentRuntimeDispatcher.ts#AgentRuntimeDispatcher` 把 Run 交給 `plugins/ai-chat-backend/src/application/externalRuntime/ExternalRuntimeRunner.ts#ExternalRuntimeRunner`，不走內建迴圈。前面的路由、擁有者檢查、Run、租約、串流和停止都一樣。外部平台怎麼呼叫工具，由它自己決定。

回到[文件索引](README.md)，或繼續讀[概念對照表](concepts-to-plugin.md)。
