[English](../../code-tour/10-module-dify.md) | 繁體中文

# 10 — 模組：Dify（`dify`）

- **涵蓋路徑**：
  - `plugins/ai-chat-backend-module-dify/src/module.ts`
  - `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts`
  - `plugins/ai-chat-backend-module-dify/src/config.ts`
  - `plugins/ai-chat-backend-module-dify/src/ssrf.ts`
- **對照 commit**：`0cd9dd1`
- **讀法等級**：外部模組（和其他模組同樣深度）

## 問題

`@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify` 怎麼把一則訊息交給 Dify 的對話 App？同一個對話的下一則訊息，怎麼接在 Dify 的同一個 conversation 後面？

## 結論

這個模組註冊 `dify` 這個 AgentRuntime。每則訊息呼叫 Dify 的 `POST /v1/chat-messages`。`responseMode` 預設 `streaming`，模組自己讀 SSE 的 `data:` 行；設成 `blocking` 時等完整的 JSON。Dify 回的 `conversation_id` 存進外部對話指標，下一則訊息帶回去。第一則訊息可以把 Backstage 的實體資訊放進 Dify 的 `inputs`。Run 被停止時，模組呼叫 Dify 的 `/stop`。

## 敘述

Dify 的對話 App 自己保存歷史，所以這個模組每次只送最新的一則訊息，不送整段對話。`inputs` 只在第一則訊息送，因為 Dify 在 conversation 建立時讀它。

這個模組不用 [08 — 模組：A2A](08-module-a2a.md) 的 SDK，自己解析 Dify 的 SSE。它只處理會影響畫面的事件，其他事件跳過。

## 流程圖

![Dify 模組](../images/code-tour-10-module-dify.excalidraw.svg)

## 逐步解釋

1. **註冊。**
   - **做什麼**：`aiChatDifyModule` 在 `init` 裡呼叫 `addAgentRuntime(createDifyAgentRuntime({ logger }))`。選項寫在每個 Agent 的 `runtimeOptions`。
   - **為什麼**：一個後端可以接好幾個 Dify App，每個 App 有自己的 API key。
   - **在哪裡**：`plugins/ai-chat-backend-module-dify/src/module.ts#aiChatDifyModule`
2. **讀選項。**
   - **做什麼**：`parseDifyRuntimeOptions` 要求 `baseUrl` 和 `apiKey` 都不是空的，去掉 `baseUrl` 結尾的斜線。`responseMode` 只能是 `streaming` 或 `blocking`。選用的有 `entityContextInputKey`、`defaultInputs`、`allowHttp`、`allowPrivateNetwork`。
   - **為什麼**：API key 以 `Authorization: Bearer` 送出，也列進要從 log 拿掉的密鑰。
   - **在哪裡**：`plugins/ai-chat-backend-module-dify/src/config.ts#parseDifyRuntimeOptions`
3. **第一則訊息的 `inputs`。**
   - **做什麼**：`buildFirstTurnInputs` 只在 `isFirstTurn` 時有內容：先放 `defaultInputs`，再把實體、頁面、實體摘要和引用組成一段文字，放進 `entityContextInputKey` 指定的變數。
   - **為什麼**：Dify App 用 `inputs` 的變數組 prompt。之後的訊息送空的 `inputs`，Dify 沿用 conversation 的值。
   - **在哪裡**：
     - `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts#buildFirstTurnInputs`
     - `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts#buildEntityContextValue`
4. **送出請求。**
   - **做什麼**：請求的 `query` 是訊息文字，`conversation_id` 來自外部對話指標（第一次是空字串），`user` 是 `userEntityRef`。請求經過 `safeFetchRequest`，帶著 Run 的 signal。
   - **為什麼**：`user` 讓 Dify 的紀錄對得上 Backstage 的使用者。Run 被停止時，signal 直接中止這個請求。
   - **在哪裡**：
     - `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts#createDifyAgentRuntime`
     - `plugins/ai-chat-backend-module-dify/src/ssrf.ts#safeFetchRequest`
5. **`blocking` 模式。**
   - **做什麼**：讀 JSON 的 `conversation_id` 寫成 `thread.state`，`answer` 寫成一個 `text.delta`。
   - **為什麼**：有些 Dify App 或 proxy 不支援串流，這是退路。
   - **在哪裡**：`plugins/ai-chat-backend-module-dify/src/difyRuntime.ts#createDifyAgentRuntime`
6. **`streaming` 模式。**
   - **做什麼**：`parseSseDataLines` 逐行讀回應，只取 `data:` 行。`message` 和 `agent_message` 的 `answer` 變成 `text.delta`；`agent_thought` 的 `thought` 變成 `reasoning.delta`；`message_end` 清掉任務 id；`error` 丟出錯誤。不是 JSON 的行和其他事件都跳過。
   - **為什麼**：Dify 的每個片段都帶 `conversation_id` 和 `task_id`。模組記下最新的值，停止時才找得到要停的任務。
   - **在哪裡**：`plugins/ai-chat-backend-module-dify/src/difyRuntime.ts#parseSseDataLines`
7. **接回同一個 conversation。**
   - **做什麼**：每個 `thread.state` 更新 `ExternalRuntimeRunner` 手上的外部對話指標。`runTurn` 跑完時，`ExternalRuntimeRunner` 用 `KnexExternalThreadRepository` 把它存起來；`runTurn` 出錯時不存。下一則訊息的 `thread.externalConversationId` 就是上次的 `conversation_id`。對話裡沒有存下的指標、也沒有任何 `agent_message` 時，`isFirstTurn` 才是 true。
   - **為什麼**：Dify 用 `conversation_id` 找回歷史。指標存在資料庫，換一台後端接下一則訊息也接得上。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexExternalThreadRepository.ts#KnexExternalThreadRepository`
     - `plugins/ai-chat-node/src/agentRuntime.ts#AgentRuntimeTurnInput`
8. **停止。**
   - **做什麼**：`capabilities.cancel` 是 true。`cancel` 對 `/v1/chat-messages/{task_id}/stop` 送 POST，`user` 用送出時記下的值；記不到時用 `backstage`。這份對照表在記憶體裡，最多 256 筆。失敗只寫警告。
   - **為什麼**：Dify 要求停止請求的 `user` 和送出時相同。對照表有上限，長時間執行的後端記憶體不會一直增加。
   - **在哪裡**：`plugins/ai-chat-backend-module-dify/src/difyRuntime.ts#createDifyAgentRuntime`
9. **錯誤。**
   - **做什麼**：HTTP 狀態不是 2xx、串流沒有 body、或收到 `error` 事件時，`runTurn` 先用 `sanitizeErrorForLog` 拿掉 API key 再寫 log，再丟出固定的 `Dify upstream request failed`。Run 被停止造成的錯誤不寫 log。
   - **為什麼**：Dify 的錯誤訊息可能包含 App 的設定。頁面只看到 `ExternalRuntimeRunner` 的固定文字。
   - **在哪裡**：`plugins/ai-chat-node/src/safeExternalUrl.ts#sanitizeErrorForLog`

## 規則表

| 規則                                                                | 守住它的測試                                                                            |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 實體資訊只在第一則訊息放進 `inputs`；之後的訊息帶 `conversation_id` | `plugins/ai-chat-backend-module-dify/src/difyRuntime.test.ts`                           |
| `blocking` 模式讀完整的 JSON                                        | `plugins/ai-chat-backend-module-dify/src/difyRuntime.test.ts`                           |
| `cancel` 呼叫 `/v1/chat-messages/{task_id}/stop`                    | `plugins/ai-chat-backend-module-dify/src/difyRuntime.test.ts`                           |
| 指向內部網段的 `baseUrl` 被拒絕；log 裡沒有 API key                 | `plugins/ai-chat-backend-module-dify/src/difyRuntime.test.ts`                           |
| 模組在擴充點上註冊 `dify`                                           | `plugins/ai-chat-backend-module-dify/src/module.test.ts`                                |
| 外部對話指標的讀寫                                                  | `plugins/ai-chat-backend/src/adapters/persistence/KnexExternalThreadRepository.test.ts` |

## 延伸

- [連接外部 AgentRuntime：Dify](../user-guide/11-external-runtimes.md)
- [07 — 外部 runtime 模組](07-modules.md)
- [08 — 模組：A2A](08-module-a2a.md)
- [09 — 模組：Workflow Webhook](09-module-workflow.md)
