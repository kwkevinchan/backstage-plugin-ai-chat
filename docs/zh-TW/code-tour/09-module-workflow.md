[English](../../code-tour/09-module-workflow.md) | 繁體中文

# 09 — 模組：Workflow Webhook（`workflow-webhook`）

- **涵蓋路徑**：
  - `plugins/ai-chat-backend-module-workflow/src/module.ts`
  - `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts`
  - `plugins/ai-chat-backend-module-workflow/src/config.ts`
  - `plugins/ai-chat-backend-module-workflow/src/ssrf.ts`
- **對照 commit**：`0cd9dd1`
- **讀法等級**：外部模組（和其他模組同樣深度）

## 問題

`@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow` 怎麼把一則訊息交給一個只會回 HTTP 的流程引擎（n8n、自己寫的 webhook）？流程跑太久時怎麼辦？

## 結論

這個模組註冊 `workflow-webhook` 這個 AgentRuntime。每則訊息對設定的 `endpoint` 送一次 POST，不用串流，最多等 `syncWaitSeconds` 秒（預設 10）。在時間內收到完整回覆，就直接寫進對話。收到 HTTP 202、進行中的 `status`，或等超過時間，就交出一張長任務卡片，Run 馬上結束。這個模組只送一次請求，之後不輪詢任何網址。卡片要更新狀態，`aiChat.asyncTasks` 必須有一個 id 和 `source` 相同的來源。

## 敘述

很多流程引擎對快的工作直接回答，對慢的工作先回「收到了」。這個模組把兩種情形都對應到現有的東西：快的變成一般的模型回覆，慢的變成 [06 — 長任務](06-async-tasks.md) 的卡片。Run 不因為流程很慢而一直佔著名額。

等超過 `syncWaitSeconds` 時，後端中止這個 HTTP 請求。流程引擎收到中止後要不要繼續跑，由流程引擎自己決定。卡片上的摘要寫「流程在背景繼續」，但後端沒有確認這件事。

## 流程圖

![Workflow Webhook 模組](../images/code-tour-09-module-workflow.excalidraw.svg)

## 逐步解釋

1. **註冊。**
   - **做什麼**：`aiChatWorkflowModule` 在 `init` 裡呼叫 `addAgentRuntime(createWorkflowWebhookRuntime({ logger }))`。這個模組不讀全域設定，選項寫在每個 Agent 的 `runtimeOptions`。
   - **為什麼**：一個後端可以有好幾個 Agent，各接不同的流程。
   - **在哪裡**：`plugins/ai-chat-backend-module-workflow/src/module.ts#aiChatWorkflowModule`
2. **讀選項。**
   - **做什麼**：`parseWorkflowRuntimeOptions` 讀 `endpoint`、`syncWaitSeconds`（必須是正數）、`source`（預設 `workflow-webhook`）、`detailUrlTemplate`、`auth`（`bearer` 或 `apiKey`）、`allowHttp`、`allowPrivateNetwork`。
   - **為什麼**：選項在每個 turn 讀一次，設錯時那則訊息失敗，錯誤只進 log。
   - **在哪裡**：
     - `plugins/ai-chat-backend-module-workflow/src/config.ts#parseWorkflowRuntimeOptions`
     - `plugins/ai-chat-backend-module-workflow/src/config.ts#buildAuthHeaders`
3. **組出請求。**
   - **做什麼**：`buildRequestBody` 送對話 id、Run id、Agent id、是否第一則、`userEntityRef`、訊息文字，以及綁定的實體、頁面、實體摘要、引用和外部對話指標。
   - **為什麼**：流程拿到的是經過權限檢查的資料。使用者的 Backstage 權杖不會送出。
   - **在哪裡**：`plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts#buildRequestBody`
4. **送出，等待有上限。**
   - **做什麼**：`runTurn` 開一個自己的 `AbortController`，Run 被停止或超過 `syncWaitSeconds` 時中止它。請求經過 `safeFetchRequest`，也就是共用的 `safeExternalFetch`。
   - **為什麼**：每一跳轉址都重新做 SSRF 檢查，轉到別的來源時不帶認證標頭。`capabilities.cancel` 是 false，因為沒有遠端可以取消的東西。
   - **在哪裡**：
     - `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts#createWorkflowWebhookRuntime`
     - `plugins/ai-chat-backend-module-workflow/src/ssrf.ts#safeFetchRequest`
5. **在時間內回答。**
   - **做什麼**：回應不是 JSON 時，整段文字就是回覆。JSON 時，`mapSyncCompletion` 取 `text`、`answer` 或 `reply` 當回覆，`artifact` 和 `artifacts` 當產出物，外部對話欄位寫成 `thread.state`。`status` 是 `failed`、`error`、`canceled` 或 `cancelled` 時丟出錯誤。
   - **為什麼**：不同的流程引擎用不同的欄位名稱，三個名稱涵蓋常見的寫法。
   - **在哪裡**：`plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts#mapSyncCompletion`
6. **進行中就交接。**
   - **做什麼**：HTTP 202，或 `status` 在 `ASYNC_STATUS_MAP` 裡（`submitted`、`pending`、`queued`、`accepted`、`working`、`running`、`in_progress`、`in-progress`、`input-required`、`input_required`），`mapAsyncHandoff` 送出 `thread.state` 和 `async.task`。任務 id 依序取 `taskId`、`externalTaskId`、Run id。`detailUrl` 沒給時，用 `detailUrlTemplate` 代入任務 id。
   - **為什麼**：`async.task` 讓 `ExternalRuntimeRunner` 寫出工具 id `workflow-webhook:dispatch-task` 的卡片，Run 以 `completed` 結束。
   - **在哪裡**：
     - `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts#mapAsyncHandoff`
     - `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts#ASYNC_STATUS_MAP`
7. **等太久也交接。**
   - **做什麼**：中止的原因是超過時間時，`runTurn` 不丟錯誤，改送一張狀態 `working` 的卡片。任務 id 是存下的 `externalTaskId`，沒有就用 Run id。
   - **為什麼**：慢不是錯誤。使用者看到卡片，而不是「無法完成」。
   - **在哪裡**：`plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts#createWorkflowWebhookRuntime`
8. **卡片之後怎麼更新。**
   - **做什麼**：這個模組沒有狀態 action，也不讀任何狀態網址。`ReadAsyncTask` 刷新時找 id 等於快照 `sourceId` 的長任務來源；找不到，就回傳交接時存下的快照。
   - **為什麼**：狀態要由一個唯讀的 Backstage action 讀，才會套用權限、政策和讀取次數上限。管理者把流程的狀態查詢包成 action，設成 `aiChat.asyncTasks.<source>`。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/usecases/ReadAsyncTask.ts#ReadAsyncTask`
     - `plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts#AsyncTaskToolGateway`

## 規則表

| 規則                                                         | 守住它的測試                                                             |
| ------------------------------------------------------------ | ------------------------------------------------------------------------ |
| 時間內完成：直接寫回覆和產出物                               | `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.test.ts`    |
| HTTP 202 或進行中的 `status`：交出卡片                       | `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.test.ts`    |
| 超過 `syncWaitSeconds`：交出狀態 `working` 的卡片            | `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.test.ts`    |
| 指向內部網段或雲端 metadata 的 `endpoint` 被拒絕             | `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.test.ts`    |
| 錯誤 log 裡沒有設定的密鑰；頁面只看到固定文字                | `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.test.ts`    |
| 模組在擴充點上註冊 `workflow-webhook`                        | `plugins/ai-chat-backend-module-workflow/src/module.test.ts`             |

## 延伸

- [連接外部 AgentRuntime：Workflow webhook](../user-guide/11-external-runtimes.md)
- [06 — 長任務](06-async-tasks.md)
- [07 — 外部 runtime 模組](07-modules.md)
- [08 — 模組：A2A](08-module-a2a.md)
- [10 — 模組：Dify](10-module-dify.md)
