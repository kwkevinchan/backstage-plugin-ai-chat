[English](../../code-tour/06-async-tasks.md) | 繁體中文

# 06 — 長任務

- **涵蓋路徑**：
  - `plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts`
  - `plugins/ai-chat-backend/src/adapters/asyncTasks/envelope.ts`
  - `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.ts`
  - `plugins/ai-chat-backend/src/adapters/asyncTasks/syncSessionTasks.ts`
  - `plugins/ai-chat-backend/src/application/usecases/ReadAsyncTask.ts`
  - `plugins/ai-chat-backend/src/asyncTasksConfig.ts`
  - `plugins/ai-chat-common/src/asyncTask.ts`
  - `plugins/ai-chat-common/src/asyncTaskGrant.ts`
  - `plugins/ai-chat-react/src/ui/AsyncTaskResult.tsx`
- **對照 commit**：`0cd9dd1`
- **讀法等級**：核心流程

## 問題

一個要跑幾分鐘甚至幾小時的工作（例如 Temporal 流程），怎麼從對話裡交出去，而不讓 Run 一直等？交出去之後，畫面和模型怎麼知道它跑到哪裡？

## 結論

`aiChat.asyncTasks` 的每個來源指定一個派工 action 和一個狀態 action。`AsyncTaskToolGateway` 包在 action 的 tool gateway 外面：派工時它擋掉憑證、寫入身分信封、需要時簽一張短期 grant，再呼叫派工 action，馬上回傳一份任務快照。Run 不等任務。之後有兩條路刷新狀態：畫面上的卡片輪詢 `GET /sessions/:id/async-tasks/:taskId`；每個 Step 呼叫模型前，context provider `async-tasks` 讀一次沒完成的任務，把變化寫成 `note` 紀錄並加進模型輸入。

## 敘述

用 web MVC 對照：派工像一個背景 job 的 enqueue，回傳 job id 就結束請求。卡片像前端輪詢 job 狀態的頁面。這裡的差別是 job 由別的外掛的 action 執行，聊天外掛只負責「誰要求、誰核准」這兩件事的證明，以及把狀態讀回來。

任務快照的形狀照 A2A 的 `Task`。快照裡每個字串都視為不可信的資料。

## 流程圖

![長任務](../images/code-tour-06-async-tasks.excalidraw.svg)

## 逐步解釋

1. **設定決定哪些 action 是派工。**
   - **做什麼**：`readAsyncTasks` 讀出每個來源的派工 action、狀態 action 和 JSON pointer。`preset: temporal` 和 `preset: a2a` 填好常用的 pointer。
   - **為什麼**：外掛不知道每個流程引擎的輸入形狀。pointer 只接受名稱組成的路徑，不會被當成程式執行。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/asyncTasksConfig.ts#readAsyncTasks`
     - `plugins/ai-chat-backend/src/asyncTasksConfig.ts#a2aAsyncTaskPreset`
     - `plugins/ai-chat-backend/src/adapters/asyncTasks/pointer.ts#writePointer`
2. **檢查模型給的輸入。**
   - **做什麼**：`validate` 和 `execute` 都先找憑證形狀的字串：使用者的權杖、`Bearer ...`、JWT 形狀的字串。找到就拒絕。接著刪掉模型寫在信封和 grant 位置的值。
   - **為什麼**：模型可能把它看到的權杖抄進輸入。信封和 grant 必須由後端寫，模型給的值不能留下。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.ts#containsCredential`
     - `plugins/ai-chat-backend/src/adapters/asyncTasks/envelope.ts#stripEnvelopeKeys`
3. **確認核准。**
   - **做什麼**：派工 action 通常不是唯讀，所以要核准。`execute` 從紀錄找這個呼叫的 `allow` 決定；需要核准卻找不到，就不派工。
   - **為什麼**：迴圈已經擋過一次。這裡再擋一次，是因為信封要寫下核准者是誰。
   - **在哪裡**：`plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts#AsyncTaskToolGateway`
4. **寫入信封，需要時簽 grant。**
   - **做什麼**：信封有 `requestedBy`、`approvedBy`、時間、`correlationId` 和 `policy`。設定開了 `humanIdentity` 時，後端用只存在後端的密鑰，以 HMAC 簽一張 grant，綁定任務 id、action 和 audience，最長 300 秒。
   - **為什麼**：worker 之後要知道是誰核准的。grant 不是 OAuth，worker 用 `verifyAsyncTaskGrant` 檢查，再用自己的服務帳號做事。grant 不存進對話、稽核、模型輸入和 log，只存它的 id、到期時間和指紋。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/adapters/asyncTasks/envelope.ts#TaskEnvelope`
     - `plugins/ai-chat-common/src/asyncTaskGrant.ts#mintAsyncTaskGrant`
     - `plugins/ai-chat-common/src/asyncTaskGrant.ts#verifyAsyncTaskGrant`
5. **呼叫派工 action，馬上回傳快照。**
   - **做什麼**：內層的 gateway 執行派工 action。`mapStartOutput` 把輸出轉成 `AsyncTaskSnapshot`，狀態預設 `working`。輸出和錯誤訊息裡的憑證和 grant 都被換成 `[redacted]`。最後寫一筆 `async-task-dispatch` 稽核事件。
   - **為什麼**：Run 不輪詢、不等待，名額在這個 Step 結束後就可以給別的 Run。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/adapters/asyncTasks/mapTask.ts#mapStartOutput`
     - `plugins/ai-chat-common/src/asyncTask.ts#AsyncTaskSnapshot`
6. **卡片輪詢狀態。**
   - **做什麼**：`AsyncTaskResult` 第一次等 1 秒，之後間隔加倍，最多 20 秒。收到 429 時照 `Retry-After` 等。401、403、404 不再重試。任務到終態就停止。
   - **為什麼**：一個長任務可能開著很久，固定的短間隔會一直打後端和流程引擎。
   - **在哪裡**：
     - `plugins/ai-chat-react/src/ui/AsyncTaskResult.tsx#AsyncTaskResult`
     - `plugins/ai-chat-common/src/asyncTask.ts#ASYNC_TASK_POLL_MAX_MS`
7. **後端讀一次狀態。**
   - **做什麼**：`ReadAsyncTask` 檢查讀取權限，只找這個對話裡看得到的派工結果。`MemoryAsyncTaskPollLimit` 限制每位使用者每個來源每分鐘的讀取次數。狀態 action 必須唯讀且政策是 `allow`，否則略過。來源失敗或太慢時，回傳存好的快照。
   - **為什麼**：讀取次數上限只在一個後端裡算，N 台後端時一位使用者最多可以讀 N 倍。快照分享只回存好的快照，不讀即時狀態。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/usecases/ReadAsyncTask.ts#ReadAsyncTask`
     - `plugins/ai-chat-backend/src/adapters/asyncTasks/MemoryAsyncTaskPollLimit.ts#MemoryAsyncTaskPollLimit`
8. **模型也知道進度。**
   - **做什麼**：`asyncTaskContextProvider` 在模型輸入組好之前，讀這個對話中沒完成的任務，問狀態 action。狀態變了，就寫一筆 `note` 紀錄，再把結果加在動態 context 的最後面。
   - **為什麼**：使用者問「剛剛那個流程好了沒」時，模型要有答案。`note` 讓 `latestAsyncTask` 之後讀得到最新的狀態。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/adapters/asyncTasks/syncSessionTasks.ts#asyncTaskContextProvider`
     - `plugins/ai-chat-backend/src/application/asyncTaskNotes.ts#latestAsyncTask`

## 規則表

| 規則                                                                       | 守住它的測試                                                                                     |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 輸入裡有憑證形狀的字串就拒絕；巢狀太深也當成憑證                           | `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.property.test.ts`                    |
| 派工馬上回傳快照；信封由後端寫，模型給的值被刪掉                           | `plugins/ai-chat-backend/src/adapters/asyncTasks/asyncTasks.test.ts`                             |
| grant 的簽章、到期、綁定和最長 300 秒                                      | `plugins/ai-chat-common/src/asyncTaskGrant.test.ts`                                              |
| 讀狀態要有讀取權限；快照分享不讀即時狀態；來源失敗回存好的快照             | `plugins/ai-chat-backend/src/application/usecases/ReadAsyncTask.test.ts`                         |
| 每個 Step 前同步沒完成的任務，變化寫成 `note`                              | `plugins/ai-chat-backend/src/adapters/asyncTasks/syncSessionTasks.test.ts`                       |
| A2A preset 的 pointer                                                      | `plugins/ai-chat-backend/src/adapters/asyncTasks/a2aPreset.test.ts`                              |
| 卡片的退避、`Retry-After` 和終態                                           | `plugins/ai-chat-react/src/ui/AsyncTaskResult.test.tsx`                                          |
| 從派工到卡片讀狀態的整段流程                                               | `plugins/ai-chat-backend/src/integration/asyncTasks.test.ts`                                     |

## 延伸

- [把長任務交給 Temporal 或 A2A](../user-guide/10-async-tasks.md)
- [03 — 核准和權限](03-approvals-and-permissions.md)
- [08 — 模組：A2A](08-module-a2a.md)
- [09 — 模組：Workflow Webhook](09-module-workflow.md)
