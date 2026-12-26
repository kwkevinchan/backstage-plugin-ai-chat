[English](../../code-tour/08-module-a2a.md) | 繁體中文

# 08 — 模組：A2A（`a2a`）

- **涵蓋路徑**：
  - `plugins/ai-chat-backend-module-a2a/src/module.ts`
  - `plugins/ai-chat-backend-module-a2a/src/a2aRuntime.ts`
  - `plugins/ai-chat-backend-module-a2a/src/a2aClient.ts`
  - `plugins/ai-chat-backend-module-a2a/src/a2aEvents.ts`
  - `plugins/ai-chat-backend-module-a2a/src/actions.ts`
  - `plugins/ai-chat-backend-module-a2a/src/config.ts`
  - `plugins/ai-chat-backend-module-a2a/src/ssrf.ts`
  - `plugins/ai-chat-backend-module-a2a/config.d.ts`
- **對照 commit**：`0cd9dd1`
- **讀法等級**：外部模組（和其他模組同樣深度）

## 問題

`@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a` 怎麼把一則訊息交給遠端的 A2A Agent？遠端要求補充資料（`input-required`）時，下一則訊息怎麼接回同一個任務？

## 結論

這個模組做兩件事。第一，註冊 `a2a` 這個 AgentRuntime：每則訊息先讀 Agent Card，再用官方的 `@a2a-js/sdk` 送出，支援 v0.3 和 v1.0。遠端有宣告串流就用串流，沒有就等完整的回覆。第二，設了 `aiChat.a2a.targets` 時，再註冊 `a2a:send-message` 和 `a2a:get-task` 兩個 Backstage action，讓內建迴圈把 A2A 任務當成長任務派出去。兩條路的所有網址都經過 SSRF 檢查。

## 敘述

用 runtime 時，整個 Run 由遠端 Agent 回答，這個外掛只轉送訊息、記錄結果。用 action 時，模型在內建迴圈裡決定要不要派工，派工要核准，任務狀態由 [06 — 長任務](06-async-tasks.md) 的卡片讀回來。

A2A 的對話靠 `contextId` 串起來，任務靠 `taskId`。runtime 把兩者存在外部對話指標裡。只有遠端回 `input-required` 時，下一則訊息才帶上 `taskId` 接回同一個任務；其他時候只帶 `contextId`，遠端會開新任務。

## 流程圖

![A2A 模組](../images/code-tour-08-module-a2a.excalidraw.svg)

## 逐步解釋

1. **註冊。**
   - **做什麼**：`aiChatA2AModule` 在 `init` 裡呼叫 `addAgentRuntime(createA2AAgentRuntime(...))`。`readA2ATargetsFromConfig` 讀到至少一個 target 時，`registerA2AActions` 註冊兩個 action。
   - **為什麼**：runtime 不需要設定就能註冊，設定寫在每個 Agent 的 `runtimeOptions`。action 需要預先設好的 target，模型只能選 target 的 id，不能給網址。
   - **在哪裡**：
     - `plugins/ai-chat-backend-module-a2a/src/module.ts#aiChatA2AModule`
     - `plugins/ai-chat-backend-module-a2a/src/actions.ts#readA2ATargetsFromConfig`
2. **讀 runtime 的選項。**
   - **做什麼**：`parseA2ARuntimeOptions` 讀 `agentCardUrl`、`agentCardPath`、`auth`、`streaming`（預設 true）、`cardCacheTtlSeconds`（預設 300）、`allowHttp`、`allowPrivateNetwork`。
   - **為什麼**：認證只用設定裡的固定值。使用者的 Backstage 權杖不會送給遠端。
   - **在哪裡**：
     - `plugins/ai-chat-backend-module-a2a/src/config.ts#parseA2ARuntimeOptions`
     - `plugins/ai-chat-backend-module-a2a/src/config.ts#buildAuthHeaders`
3. **讀 Agent Card，建 client。**
   - **做什麼**：先檢查 `agentCardUrl`，再用 SDK 的 `DefaultAgentCardResolver` 讀 Agent Card。Card 沒宣告任何介面就失敗。Card 裡每個介面的網址都再檢查一次。Card 依網址快取 `cardCacheTtlSeconds` 秒。`ClientFactory` 用 JSON-RPC 和 REST 兩種 transport，兩者都走同一個安全的 fetch。
   - **為什麼**：Card 是遠端給的資料，裡面的網址可能指向內部服務。`legacyCompat` 讓同一份程式讀得懂 v0.3 的 Card。
   - **在哪裡**：
     - `plugins/ai-chat-backend-module-a2a/src/a2aClient.ts#createA2AClientResolver`
     - `plugins/ai-chat-backend-module-a2a/src/ssrf.ts#assertSafeA2AUrl`
     - `plugins/ai-chat-backend-module-a2a/src/ssrf.ts#createSafeFetch`
4. **組出訊息。**
   - **做什麼**：`buildSendMessageRequest` 只送一段文字。metadata 帶 `backstageUserRef`、對話 id、Agent id、綁定的實體和頁面路徑；第一則訊息再加實體摘要。`contextId` 來自外部對話指標。
   - **為什麼**：遠端 Agent 需要知道是誰、在哪個實體的頁面問的，但不需要權杖。`taskId` 只在等補充資料時才帶，避免把新問題接到已結束的任務上。
   - **在哪裡**：`plugins/ai-chat-backend-module-a2a/src/a2aRuntime.ts#buildSendMessageRequest`
5. **串流或一次回覆。**
   - **做什麼**：選項 `streaming` 是 true 而且 Card 宣告了串流，就用 `sendMessageStream`，`mapStreamChunk` 處理 `message`、`statusUpdate`、`artifactUpdate`、`task` 四種片段。否則用 `sendMessage`，結果是任務時交給 `mapTaskSnapshot`。
   - **為什麼**：串流讓文字邊產生邊顯示。同一個產出物可能在串流和最後的任務裡各出現一次，所以依 `artifactId` 只寫一次。
   - **在哪裡**：
     - `plugins/ai-chat-backend-module-a2a/src/a2aEvents.ts#mapStreamChunk`
     - `plugins/ai-chat-backend-module-a2a/src/a2aEvents.ts#mapTaskSnapshot`
6. **任務狀態對應到外部對話指標。**
   - **做什麼**：每個狀態都送一個 `thread.state`：`contextId`、還沒結束時的 `taskId`，以及是否 `input-required`。狀態是 `failed` 或 `rejected` 時丟出錯誤，Run 以 `failed` 結束。
   - **為什麼**：任務到終態後清掉 `taskId`，下一則訊息就不會接回已結束的任務。
   - **在哪裡**：`plugins/ai-chat-backend-module-a2a/src/a2aEvents.ts#mapTaskSnapshot`
7. **停止和錯誤。**
   - **做什麼**：`capabilities.cancel` 是 true。Run 被停止時，`cancel` 用存下的 `taskId` 呼叫 `cancelTask`，失敗只寫警告。`runTurn` 的錯誤先經 `sanitizeErrorForLog` 拿掉密鑰再寫 log，再丟出固定的 `A2A upstream request failed`。
   - **為什麼**：遠端的錯誤訊息可能帶有認證資訊或內部位址。
   - **在哪裡**：`plugins/ai-chat-node/src/safeExternalUrl.ts#sanitizeErrorForLog`
8. **兩個 action。**
   - **做什麼**：`a2a:send-message` 不是唯讀，用 `returnImmediately: true` 送出，回傳任務參照；它把聊天外掛寫的信封和 grant 放進 metadata。`a2a:get-task` 是唯讀，讀任務的狀態和產出物。`preset: a2a` 把它們接成一個長任務來源。
   - **為什麼**：派工會讓遠端做事，所以要核准。讀狀態不改任何東西，卡片才能自動刷新。
   - **在哪裡**：
     - `plugins/ai-chat-backend-module-a2a/src/actions.ts#registerA2AActions`
     - `plugins/ai-chat-backend/src/config/asyncTaskPresets.ts#a2aAsyncTaskPreset`

## 規則表

| 規則                                                                                                   | 守住它的測試                                                        |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| v0.3 和 v1.0 的 Card；串流和一次回覆；`input-required` 接回同一個任務；Card 介面網址指向內部位址時拒絕 | `plugins/ai-chat-backend-module-a2a/src/a2aRuntime.test.ts`         |
| 網址的 SSRF 檢查：協定、帳密、內部位址                                                                 | `plugins/ai-chat-backend-module-a2a/src/ssrf.test.ts`               |
| action 只接受設定好的 target；送出後馬上回傳；錯誤訊息拿掉密鑰                                         | `plugins/ai-chat-backend-module-a2a/src/actions.test.ts`            |
| 設了 target 時，模組註冊 runtime 和兩個 action                                                         | `plugins/ai-chat-backend-module-a2a/src/module.test.ts`             |
| `preset: a2a` 的 pointer                                                                               | `plugins/ai-chat-backend/src/adapters/asyncTasks/a2aPreset.test.ts` |

## 延伸

- [連接外部 AgentRuntime](../user-guide/11-external-runtimes.md)
- [把長任務交給 Temporal 或 A2A](../user-guide/10-async-tasks.md)
- [07 — 外部 runtime 模組](07-modules.md)
- [09 — 模組：Workflow Webhook](09-module-workflow.md)
- [10 — 模組：Dify](10-module-dify.md)
