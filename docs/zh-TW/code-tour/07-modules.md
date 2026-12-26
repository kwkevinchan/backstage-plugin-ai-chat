[English](../../code-tour/07-modules.md) | 繁體中文

# 07 — 外部 runtime 模組

- **涵蓋路徑**：
  - `plugins/ai-chat-node/src/agentRuntime.ts`
  - `plugins/ai-chat-node/src/extensionPoint.ts`
  - `plugins/ai-chat-node/src/safeExternalUrl.ts`
  - `plugins/ai-chat-backend/src/adapters/backstage/AiChatHarnessRegistry.ts`
  - `plugins/ai-chat-backend/src/adapters/backstage/agentShape.ts`
  - `plugins/ai-chat-backend/src/application/externalRuntime/AgentRuntimeDispatcher.ts`
  - `plugins/ai-chat-backend/src/application/externalRuntime/ExternalRuntimeRunner.ts`
  - `plugins/ai-chat-backend/src/adapters/persistence/KnexExternalThreadRepository.ts`
- **對照 commit**：`0cd9dd1`
- **讀法等級**：外部模組（總覽）

## 問題

一個後端模組怎麼把整個 Run 交給外部平台（A2A Agent、流程引擎、Dify）？哪些部分還是由這個外掛負責？

## 結論

模組實作 `AgentRuntime` 介面，用 `aiChatHarnessExtensionPoint.addAgentRuntime` 註冊。Agent 的 `runtime` 設成這個 id 時，`AgentRuntimeDispatcher` 把 Run 交給 `ExternalRuntimeRunner`，不交給內建迴圈。路由、擁有者檢查、Run、租約、名額、串流和停止都和內建迴圈一樣。外部平台只負責回答一則訊息。`ExternalRuntimeRunner` 把它送回的事件寫成紀錄：文字、推理、工具進度、產出物和長任務交接。

## 敘述

用 clean architecture 對照：`AgentRuntime` 是一個 port，三個模組是它的 adapter。`ExternalRuntimeRunner` 和 `AdvanceRun` 有同一個 `execute` 簽名，所以 `RunSupervisor` 不知道背後是哪一個。

外部平台自己決定要不要呼叫工具、怎麼呼叫。這個外掛不對外部平台的工具套用工具政策，也不要求核准，只把平台回報的工具進度記成唯讀、`allow` 的呼叫。所以用外部 runtime 的 Agent 不能同時設 `toolsets`、`skills`、`model`、`planning`。

## 流程圖

![外部 runtime 模組](../images/code-tour-07-modules.excalidraw.svg)

## 逐步解釋

1. **介面。**
   - **做什麼**：`AgentRuntime` 有 `id`、選用的 `capabilities`（`images`、`insertMessage`、`cancel`）、`runTurn` 和選用的 `cancel`。`runTurn` 收到一則使用者訊息和經過權限檢查的 context，回傳 `ExternalRuntimeEvent` 的 async iterable。
   - **為什麼**：一次 `runTurn` 對應一個 Run，不是一個 Step。模組不需要知道紀錄、租約或串流協定。
   - **在哪裡**：
     - `plugins/ai-chat-node/src/agentRuntime.ts#AgentRuntime`
     - `plugins/ai-chat-node/src/agentRuntime.ts#ExternalRuntimeEvent`
     - `plugins/ai-chat-node/src/agentRuntime.ts#AgentRuntimeTurnInput`
2. **註冊和設定。**
   - **做什麼**：`AiChatHarnessRegistry.addAgentRuntime` 檢查 id 的格式，拒絕內建的 `harness`、沒有 `runTurn` 的物件和重複的 id。讀設定時，`assertExternalRuntime` 拒絕同時設了 `toolsets`、`skills`、`model` 或 `planning` 的 Agent，也拒絕沒註冊的 runtime。
   - **為什麼**：設錯在啟動時就失敗，管理者不會以為本機的工具或模型還在作用。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/adapters/backstage/AiChatHarnessRegistry.ts#AiChatHarnessRegistry`
     - `plugins/ai-chat-backend/src/adapters/backstage/agentShape.ts#assertExternalRuntime`
3. **分派。**
   - **做什麼**：`AgentRuntimeDispatcher.execute` 看 `agent.runtime`。沒設或是 `harness` 就交給 `AdvanceRun`，其他交給 `ExternalRuntimeRunner`。
   - **為什麼**：`RunSupervisor` 只看到一個 `execute`，名額、續租約、停止和關機都不用分兩套。
   - **在哪裡**：`plugins/ai-chat-backend/src/application/externalRuntime/AgentRuntimeDispatcher.ts#AgentRuntimeDispatcher`
4. **組出一次 turn 的輸入。**
   - **做什麼**：`ExternalRuntimeRunner` 透過 `ThreadPointer` 讀存好的外部對話指標，套用 `requestsPerMinute`（鍵是 `runtime:<id>`），再交由 `buildTurnInput` 找出最新的使用者訊息、用使用者的身分讀綁定的實體做成摘要，並附上引用和附件。附件的內容要呼叫 `bytes()` 才讀。
   - **為什麼**：外部平台拿不到使用者的 Backstage 權杖，只拿到 `userEntityRef` 和已經過權限檢查的內容。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/externalRuntime/turnInput.ts#buildTurnInput`
     - `plugins/ai-chat-backend/src/application/externalRuntime/threadPointer.ts#ThreadPointer`
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexExternalThreadRepository.ts#KnexExternalThreadRepository`
5. **把事件寫成紀錄。**
   - **做什麼**：`TurnRecorder` 先把 `text.delta` 和 `reasoning.delta` 送給頁面，結束時各寫一筆 `agent_message` 和 `reasoning`。`tool.progress` 寫成唯讀、`allow` 的 `tool_call` 和 `tool_result`，輸出先套用 `toolOutput` 規則再截斷。`artifact` 寫成 `note`。`thread.state` 更新 `ThreadPointer`，`runTurn` 跑完時存起來。
   - **為什麼**：寫成和內建迴圈一樣的紀錄，畫面、分享和複製就不用分辨 Run 的來源。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/externalRuntime/turnRecorder.ts#TurnRecorder`
     - `plugins/ai-chat-backend/src/application/externalRuntime/threadPointer.ts#ThreadPointer`
6. **長任務交接。**
   - **做什麼**：`async.task` 事件寫成一組 `tool_call` 和 `tool_result`，工具 id 是 `<runtime id>:dispatch-task`，結果是 `AsyncTaskSnapshot`。寫完就停止讀 `runTurn`，Run 以 `completed` 結束。
   - **為什麼**：交接之後不必佔著名額等外部平台。卡片和狀態刷新走 [06 — 長任務](06-async-tasks.md) 的路。
   - **在哪裡**：`plugins/ai-chat-common/src/asyncTask.ts#ASYNC_TASK_KIND`
7. **停止和錯誤。**
   - **做什麼**：Run 的 signal 中止時，`ExternalRuntimeRunner` 呼叫 `runtime.cancel`，帶上目前的外部對話 id 和任務 id；失敗只寫 log。`runTurn` 丟出錯誤時，Run 以 `failed` 結束，頁面只看到固定文字。
   - **為什麼**：遠端取消是盡力而為，Run 不因此卡住。錯誤原文可能帶有外部平台的內部資訊。
   - **在哪裡**：`plugins/ai-chat-backend/src/application/externalRuntime/ExternalRuntimeRunner.ts#ExternalRuntimeRunner`
8. **能力的檢查。**
   - **做什麼**：沒宣告 `images` 的 runtime，帶圖片的訊息被拒絕。沒宣告 `insertMessage` 的 runtime，`POST /sessions/:id/runs/:runId/messages` 回 409 `InsertNotSupported`。
   - **為什麼**：三個模組都宣告 `images: false`、`insertMessage: false`，使用者要先知道訊息送不進去。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/attachments/attachments.ts#assertRuntimeSupportsImages`
     - `plugins/ai-chat-backend/src/application/run/InsertMessage.ts#InsertMessage`
9. **共用的 SSRF 防護。**
   - **做什麼**：三個模組都經過 `safeExternalFetch`。它預設只接受 `https:`，拒絕網址裡的帳密、`localhost` 和內部網段，手動跟隨轉址，每一跳都重新檢查，轉址到別的來源時不帶設定的認證標頭。
   - **為什麼**：設定裡的網址和遠端回傳的網址都可能指向內部服務。檢查時解析一次 DNS，之後的 `fetch` 會自己再解析一次。
   - **在哪裡**：
     - `plugins/ai-chat-node/src/safeExternalUrl.ts#safeExternalFetch`
     - `plugins/ai-chat-node/src/safeExternalUrl.ts#isBlockedIpAddress`

## 規則表

| 規則                                                                                     | 守住它的測試                                                                                                    |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 事件對應到紀錄；工具進度是唯讀呼叫；交接後停止讀 `runTurn`；錯誤只露出固定文字           | `plugins/ai-chat-backend/src/application/externalRuntime/ExternalRuntimeRunner.test.ts`                         |
| 經過 `RunSupervisor` 時外部 runtime 推進 `readUpToSeq`、每則只跑一次、消化佇列並拒絕插入 | `plugins/ai-chat-backend/src/integration/externalRuntimeFlows.test.ts`                                          |
| 註冊時拒絕 `harness`、重複的 id 和沒有 `runTurn` 的物件                                  | `plugins/ai-chat-backend/src/adapters/backstage/AiChatHarnessRegistry.test.ts`                                  |
| 外部 runtime 的 Agent 不能設 `toolsets`、`skills`、`model`、`planning`                   | `plugins/ai-chat-backend/src/integration/externalRuntimeConfig.test.ts`                                         |
| SSRF：協定、帳密、內部位址、每一跳的轉址                                                 | `plugins/ai-chat-node/src/safeExternalUrl.test.ts`、`plugins/ai-chat-node/src/safeExternalUrl.property.test.ts` |
| 外部對話指標的讀寫                                                                       | `plugins/ai-chat-backend/src/adapters/persistence/KnexExternalThreadRepository.test.ts`                         |

## 延伸

- [連接外部 AgentRuntime](../user-guide/11-external-runtimes.md)
- [02 — 一個 Run 的迴圈](02-run-loop.md)
- [08 — 模組：A2A](08-module-a2a.md)
- [09 — 模組：Workflow Webhook](09-module-workflow.md)
- [10 — 模組：Dify](10-module-dify.md)
