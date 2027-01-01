# 概念對照表

[English](../concepts-to-plugin.md) | 繁體中文

名詞寫法統一以[名詞表](glossary.md)為準。

這篇回答：[AI Chat 入門](primer.md)裡的每個概念，對到哪個設定鍵、哪個 HTTP 路由、哪個權限、哪個前端元件？內容以入門的名詞為前提，這裡只點名，不重複解釋。

- [怎麼讀這張表](#怎麼讀這張表)
- [設定：模型、Agent、工具](#設定模型agent工具)
- [控制：工具政策、核准、權限](#控制工具政策核准權限)
- [對話、Run、Step](#對話runstep)
- [Run 進行中的輸入](#run-進行中的輸入)
- [分享、複製、保存期限](#分享複製保存期限)
- [長任務和外部 AgentRuntime](#長任務和外部-agentruntime)
- [後端模組和擴充點](#後端模組和擴充點)
- [外掛不做的事](#外掛不做的事)

## 怎麼讀這張表

- **設定鍵**都在 `aiChat` 底下，例如「`maxSteps`」是 `aiChat.maxSteps`。每個鍵的說明在 [`config.d.ts`](../../plugins/ai-chat-backend/config.d.ts)。
- **路由**都在 `/api/ai-chat` 底下。路由的完整規格在 [`openapi.yaml`](../../plugins/ai-chat-backend/src/schema/openapi.yaml)。
- **檢查**欄寫後端在這條路由上檢查什麼：
  - 「擁有者」：只有對話的擁有者可以，而且後端也會問 `ai-chat.session.read`。其他人或讀取被拒絕時都收到 404，和對話不存在一樣。
  - 「讀取」：`ai-chat.session.read`。權限框架關著時，擁有者和被分享的人可以。
  - 「擁有者讀取」：先問 `ai-chat.session.read`，再確認是擁有者。
- **前端**欄只寫套件匯出的元件和 API。畫面的內部元件不在這裡列出。

## 設定：模型、Agent、工具

| 概念             | 設定鍵                                             | 路由                                                        | 權限                  | 前端                                                      |
| ---------------- | -------------------------------------------------- | ----------------------------------------------------------- | --------------------- | --------------------------------------------------------- |
| 模型             | `llm`、`models.<id>`                               | —                                                           | —                     | —                                                         |
| 圖片能不能送     | `llm.images`、`models.<id>.images`、`input.images` | `GET /input-config`                                         | —                     | —                                                         |
| Agent            | `agents.<id>`、`systemPrompt`                      | `POST /sessions` 的 `agentId`                               | —                     | —                                                         |
| 工具集           | `toolsets.<id>`                                    | `GET /toolsets`；`PATCH /sessions/:id` 的 `enabledToolsets` | `ai-chat.toolset.use` | —                                                         |
| 對話目前的工具   | —                                                  | `GET /sessions/:id/tools`（擁有者）                         | `ai-chat.toolset.use` | —                                                         |
| Backstage action | `toolsets.<id>.actions`、`toolsets.<id>.exclude`   | —                                                           | —                     | —                                                         |
| MCP server       | `mcpServers.<id>`、`mcp.boundarySecret`            | —                                                           | —                     | —                                                         |
| Skill            | `skills.directories`、`agents.<id>.skills`         | —                                                           | —                     | —                                                         |
| 工具輸出         | `maxToolOutputChars`、`toolOutput`                 | —                                                           | —                     | `AiChatToolResultBlueprint`、`createAiChatToolResultsApi` |

- 模型的 API key 只在後端。前端從 `GET /input-config` 讀輸入的上限：圖片的開關和上限、插入訊息、佇列和引用的上限。
- `GET /toolsets` 只列出使用者有 `ai-chat.toolset.use` 的工具集。
- 每個工具呼叫都有一列，顯示狀態、標題、原始的輸入和輸出。某個 action 要多一個結果元件時，新前端系統用 `@kwkevinchan/backstage-plugin-ai-chat-react/alpha` 的 `AiChatToolResultBlueprint`，舊前端系統用 `createAiChatToolResultsApi` 換掉 API。結果元件顯示在那一列下面，不取代核准卡片。

## 控制：工具政策、核准、權限

| 概念            | 設定鍵                          | 路由                                             | 檢查                            | 稽核事件                              |
| --------------- | ------------------------------- | ------------------------------------------------ | ------------------------------- | ------------------------------------- |
| 工具政策        | `policy`                        | —                                                | —                               | —                                     |
| egress          | `toolsets.<id>.egress`          | —                                                | —                               | —                                     |
| 唯讀的 MCP 工具 | `mcpServers.<id>.readOnlyTools` | —                                                | —                               | —                                     |
| 核准            | —                               | `POST /sessions/:id/tool-calls/:callId/decision` | 擁有者                          | `tool-call-approve`、`tool-call-deny` |
| 核准後接著跑    | —                               | `POST /sessions/:id/resume`                      | 擁有者                          | —                                     |
| 寫入次數上限    | `writesPerMinute`               | —                                                | —                               | —                                     |
| 讀對話          | —                               | `GET /sessions/:id`、`GET /sessions/:id/stream`  | `ai-chat.session.read`          | —                                     |
| 停止 Run        | —                               | `POST /sessions/:id/runs/:runId/cancel`          | 讀取，再加 `ai-chat.run.cancel` | `run-cancel`                          |
| 用工具集        | —                               | 每個 Step 列工具時                               | `ai-chat.toolset.use`           | —                                     |

三個權限的條件規則：

| 權限                   | 資源類型          | 條件規則                                                               | 匯出的條件工廠                                                      |
| ---------------------- | ----------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `ai-chat.session.read` | `ai-chat-session` | `IS_SESSION_OWNER`、`IS_SHARED_WITH`、`IS_SHARED_WITH_SIGNED_IN_USERS` | `aiChatSessionConditions`、`createAiChatConditionalDecision`        |
| `ai-chat.run.cancel`   | `ai-chat-session` | `IS_SESSION_OWNER`、`IS_SHARED_WITH`、`IS_SHARED_WITH_SIGNED_IN_USERS` | `aiChatSessionConditions`、`createAiChatConditionalDecision`        |
| `ai-chat.toolset.use`  | `ai-chat-toolset` | `IS_TOOLSET`                                                           | `aiChatToolsetConditions`、`createAiChatToolsetConditionalDecision` |

- 權限定義在 `plugins/ai-chat-common/src/permissions.ts#aiChatSessionReadPermission`、`plugins/ai-chat-common/src/permissions.ts#aiChatRunCancelPermission`、`plugins/ai-chat-common/src/permissions.ts#aiChatToolsetUsePermission`。
- 條件規則和工廠在 `plugins/ai-chat-backend/src/adapters/backstage/sessionAccess.ts#isSessionOwnerRule` 和 `plugins/ai-chat-backend/src/adapters/backstage/toolsetAccess.ts#isToolsetRule`。

## 對話、Run、Step

| 概念                 | 設定鍵                                                                          | 路由                                                         | 檢查                 | 前端                        |
| -------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------ | -------------------- | --------------------------- |
| 對話                 | —                                                                               | `GET /sessions`（自己的對話）、`POST /sessions`              | —                    | `AiChatPage`、`AiChatPanel` |
| 一個對話             | —                                                                               | `GET /sessions/:id`                                          | 讀取                 | `AiChatPage`                |
| 改標題、釘選、封存   | —                                                                               | `PATCH /sessions/:id`                                        | 擁有者               | —                           |
| 刪除對話             | —                                                                               | `DELETE /sessions/:id`                                       | 擁有者               | —                           |
| 綁定實體的對話       | —                                                                               | `POST /sessions` 的 `entityRef`；送訊息時的 `page.entityRef` | 使用者讀得到那個實體 | `EntityAiChatContent`       |
| Run                  | `runTimeoutSeconds`、`maxToolCallsPerRun`、`runsPerUser`、`concurrentRunsLimit` | `POST /sessions/:id/runs`                                    | 擁有者               | —                           |
| Run 的串流           | —                                                                               | `GET /sessions/:id/stream`                                   | 讀取                 | —                           |
| Step                 | `maxSteps`、`maxToolCallsPerStep`、`readConcurrency`、`toolTimeoutSeconds`      | —                                                            | —                    | —                           |
| 模型輸入的長度       | `context.tokenBudget`、`context.keepRecentSteps`                                | —                                                            | —                    | —                           |
| 每個 Step 的模型輸入 | —                                                                               | `GET /sessions/:id/runs/:runId/model-inputs`                 | 擁有者讀取           | —                           |
| 模型呼叫的速率       | `llm.requestsPerMinute`、`models.<id>.requestsPerMinute`                        | —                                                            | —                    | —                           |

各上限超過時的回應：

| 情形                                        | 狀態碼                | `error.name`        |
| ------------------------------------------- | --------------------- | ------------------- |
| 這個對話已經有沒結束的 Run                  | 409                   | —                   |
| 使用者沒結束的 Run 已經有 `runsPerUser` 個  | 429                   | `TooManyActiveRuns` |
| 這個後端已經跑 `concurrentRunsLimit` 個 Run | 503，帶 `Retry-After` | `BackendBusy`       |
| 後端正在關機                                | 503，帶 `Retry-After` | —                   |

錯誤轉換的完整規則在 `plugins/ai-chat-backend/src/adapters/http/errorMapping.ts#toHttpError`。

## Run 進行中的輸入

| 概念               | 設定鍵                                      | 路由                                                                                                                | 檢查                           |
| ------------------ | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| 插入訊息           | `input.insert.maxPerRun`                    | `POST /sessions/:id/runs/:runId/messages`                                                                           | 擁有者                         |
| 佇列               | `input.queue.maxMessages`                   | `GET`、`POST /sessions/:id/queue`；`PATCH`、`DELETE /sessions/:id/queue/:queuedId`；`PUT /sessions/:id/queue/order` | 列出是擁有者讀取，其他是擁有者 |
| 佇列的一則改成插入 | —                                           | `POST /sessions/:id/queue/:queuedId/insert`                                                                         | 擁有者                         |
| 繼續暫停的佇列     | —                                           | `POST /sessions/:id/queue/resume`                                                                                   | 擁有者                         |
| 立刻送出佇列的一則 | —                                           | `POST /sessions/:id/queue/:queuedId/send-now`                                                                       | 擁有者                         |
| 圖片               | `llm.images`、`input.images`、`attachments` | `POST /sessions/:id/attachments`；`GET`、`DELETE /sessions/:id/attachments/:attachmentId`                           | 上傳和刪除是擁有者，讀取是讀取 |
| 引用               | `input.references.maxPerMessage`            | 送訊息時的 `references`                                                                                             | 用使用者的身分讀實體           |

- 其他外掛可以加自己的引用來源：新前端系統用 `AiChatReferenceSourceBlueprint`，舊前端系統用 `createAiChatReferenceSourcesApi`。

## 分享、複製、保存期限

| 概念                          | 設定鍵                                                        | 路由                                                                                                         | 檢查                     |
| ----------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------ |
| 分享                          | `sharing.live`、`sharing.signedInUsers`、`sharing.recipients` | `GET /share-recipients`；`GET`、`POST /sessions/:id/shares`；`PATCH`、`DELETE /sessions/:id/shares/:shareId` | 擁有者；搜尋是任何登入者 |
| 複製                          | —                                                             | `POST /sessions/:id/fork`                                                                                    | 讀取                     |
| 保存期限                      | `retention.days`                                              | —                                                                                                            | —                        |
| 過期對話                      | `retention.expired`                                           | `GET /expired-sessions`、`GET /expired-sessions/:id`、`POST /expired-sessions/:id/fork`                      | 過期對話的擁有者         |
| Run 被標成 `expired` 時的通知 | `notifications.linkPath`                                      | —                                                                                                            | —                        |

- 通知要另外安裝後端模組 `aiChatNotificationsModule`，它透過 Backstage Notifications 送出。
- 對話的狀態改變時，後端模組 `aiChatSignalsModule` 透過 Backstage Signals 的 `ai-chat` 頻道告訴擁有者。狀態有四種：`running`、`waiting_approval`、`replied`、`idle`（Run 失敗、被停止或 `expired`）。沒有裝這個模組時，頁面定時重新讀對話列表。

## 長任務和外部 AgentRuntime

| 概念              | 設定鍵                                              | 路由                                    | 檢查 | 前端                                      |
| ----------------- | --------------------------------------------------- | --------------------------------------- | ---- | ----------------------------------------- |
| 長任務            | `asyncTasks.<sourceId>`                             | `GET /sessions/:id/async-tasks/:taskId` | 讀取 | `AsyncTaskResult`、`asyncTaskToolResults` |
| 外部 AgentRuntime | `agents.<id>.runtime`、`agents.<id>.runtimeOptions` | —                                       | —    | —                                         |

- 長任務的狀態路由受 `asyncTasks.<sourceId>.polling.maxPerMinute` 限制，超過時回 429 和 `Retry-After`。

## 後端模組和擴充點

後端模組只依賴 `@kwkevinchan/backstage-plugin-ai-chat-node`，用 `aiChatHarnessExtensionPoint` 加東西：

| 方法                 | 加什麼                                                                      | 對應的概念   |
| -------------------- | --------------------------------------------------------------------------- | ------------ |
| `addAgent`           | 一個 Agent                                                                  | Agent        |
| `addModelClient`     | 一個模型，用 id 讓 Agent 的 `model` 指定                                    | 模型         |
| `addModelProvider`   | 一個 provider 名稱，讓 `llm.provider` 或 `models.<id>.provider` 使用        | 模型         |
| `addSkill`           | 一個 Skill                                                                  | Skill        |
| `addHook`            | 一個 hook：`beforeModelCall`、`beforeToolCall`、`afterToolCall`、`onRunEnd` | Step、Run    |
| `addContextProvider` | 每個 Step 加進模型輸入的背景資料                                            | Step         |
| `addAgentRuntime`    | 一個外部 AgentRuntime                                                       | AgentRuntime |

- Agent、Skill、模型、模型 provider、context provider、AgentRuntime 用重複的 id 註冊時，後端啟動失敗。模型的 id 也不能和設定檔的 `default` 或 `models` 的鍵重複。
- 擴充點定義在 `plugins/ai-chat-node/src/extensionPoint.ts#aiChatHarnessExtensionPoint`，實作在 `plugins/ai-chat-backend/src/adapters/backstage/AiChatHarnessRegistry.ts#AiChatHarnessRegistry`。

其他外掛的前端要打開聊天面板並帶入問題時，用 `@kwkevinchan/backstage-plugin-ai-chat-react` 的 `useAiChatPanel` 或 `AiChatLauncher`。

## 外掛不做的事

- **不提供模型。** 你要自己準備 OpenAI 相容的伺服器，或安裝註冊其他 provider 的模組。
- **不提供 action。** 除了內建工具（例如 `load_skill`），工具都來自你安裝的其他外掛和 MCP server。
- **不判斷 action 安不安全。** action 有沒有標 `readOnly: true`，由提供它的外掛決定。沒標的 action 一律要核准。
- **不讓服務呼叫路由。** 路由只接受使用者的 token。
- **不連 Temporal。** 長任務透過既有的 action 啟動和查詢。
- **不刪 S3 裡的過期對話。** 要刪就用 bucket 的生命週期規則。

回到[文件索引](README.md)，或繼續讀[名詞表](glossary.md)。
