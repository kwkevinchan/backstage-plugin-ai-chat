[English](../glossary.md) | 繁體中文

# 名詞表

這份名詞表規定文件裡每個名詞的寫法與意思。其他文件都以這份表為準。

- [怎麼寫](#怎麼寫)
- [容易混淆的詞](#容易混淆的詞)：對話、Run、Step；工具、工具集、Backstage action；Agent、AgentRuntime；工具政策、權限、核准；分享、複製；過期
- [外掛的名詞](#外掛的名詞)
- [程式裡的名詞](#程式裡的名詞)

## 怎麼寫

- 設定鍵、路由、權限名稱、程式識別字照原樣寫在反引號裡，例如 `aiChat.maxSteps`、`ai-chat.session.read`。
- 下表「寫法」欄是內文用的詞。該欄是中文時，內文寫中文。該欄是英文時，內文寫英文。
- 第一次出現時，可以在括號裡加上另一種語言，例如「對話（session）」。
- 一個意思只用一個詞。「對話」一律指 session，不指一般的聊天。
- 新增名詞時，先加進這份表，再在其他文件使用。

## 容易混淆的詞

同一個字在不同地方指不同的東西。寫文件時，用「寫法」欄的詞把它們分開。

### 對話、Run、Step

| 意思                                                                                           | 寫法         | 範圍                                     | 程式碼位置                                                              |
| ---------------------------------------------------------------------------------------------- | ------------ | ---------------------------------------- | ----------------------------------------------------------------------- |
| 一位使用者擁有的一串訊息，存在資料庫裡                                                         | 對話         | 很多個 Run                               | `plugins/ai-chat-backend/src/domain/session.ts#Session`                 |
| 使用者送出一則訊息之後，直到回覆完成、停下等核准或結束為止的工作；核准後接著跑的還是同一個 Run | Run          | 很多個 Step；受 `runTimeoutSeconds` 限制 | `packages/ai-chat-harness/src/domain/run.ts#RunStatus`                  |
| 一次模型呼叫，以及它要求的工具呼叫                                                             | Step         | 一個 Run 最多 `maxSteps` 個（預設 10）   | `packages/ai-chat-harness/src/application/steps/callModel.ts#callModel` |
| 對話裡的一筆紀錄：訊息、工具呼叫、工具結果、核准決定                                           | 紀錄（item） | 每個對話從 `seq` 1 開始遞增              | `packages/ai-chat-harness/src/domain/item.ts#ItemBody`                  |

- 一個對話同一時間最多只有一個沒結束的 Run。
- 摘要和標題也會呼叫模型，但它們不算 Step。
- 設定鍵是 `maxSteps`。文件不用 turn 指 Step。
- 外部 runtime 的 `runTurn` 處理一則使用者訊息，對應的是一個 Run，不是一個 Step。

### 工具、工具集、Backstage action

| 意思                                                                                         | 寫法              | 程式碼位置                                                                                |
| -------------------------------------------------------------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------- |
| 模型可以要求呼叫的任何東西：Backstage action、MCP 工具、內建的 `load_skill` 和 `update_plan` | 工具（tool）      | `packages/ai-chat-harness/src/domain/tool.ts#ToolDescriptor`                              |
| 註冊在 Backstage actions registry 的動作，由別的外掛提供                                     | Backstage action  | `plugins/ai-chat-backend/src/adapters/backstage/ActionsToolGateway.ts#ActionsToolGateway` |
| MCP server 提供的工具，id 是 `<prefix>:<遠端名稱>`                                           | MCP 工具          | `plugins/ai-chat-backend/src/adapters/mcp/McpToolGateway.ts#McpToolGateway`               |
| 管理者在 `aiChat.toolsets` 定義的一組工具 id 樣式                                            | 工具集（toolset） | `plugins/ai-chat-backend/src/domain/toolset.ts#Toolset`                                   |

- 不在任何工具集裡的 action 和 MCP 工具，不會給模型。
- 沒有設 `aiChat.toolsets` 時，有一個 id 為 `default` 的工具集，包含所有 action，每個對話都開著。
- 「action」單獨出現時，指 Backstage action。

### Agent、AgentRuntime

| 意思                                                                                                                    | 寫法         | 設定或介面                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------- | ------------ | --------------------------------------------------------------------------------------------------- |
| 一組設定：system prompt、模型、工具集、Skill。內建畫面一律用 `default`；其他 Agent 要在 `POST /sessions` 指定 `agentId` | Agent        | `aiChat.agents.<id>`；`packages/ai-chat-harness/src/domain/agent.ts#AgentDefinition`                |
| 內建的 Agent 迴圈，在這個後端裡呼叫模型和工具                                                                           | 內建迴圈     | `runtime` 不設，或設 `harness`；`packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun` |
| 把一個 Run 交給外部平台處理的程式，由後端模組註冊                                                                       | AgentRuntime | `aiChat.agents.<id>.runtime`；`plugins/ai-chat-node/src/agentRuntime.ts#AgentRuntime`               |

- 一個 Agent 用哪個 AgentRuntime，由它的 `runtime` 決定。
- 用外部 AgentRuntime 的 Agent 不能同時設 `toolsets`、`skills`、`model`、`planning`。

### 工具政策、權限、核准

| 意思                                                                      | 寫法     | 誰決定                   | 設定或程式碼位置                                                                                                                             |
| ------------------------------------------------------------------------- | -------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 模型呼叫某個工具時，直接執行、先問使用者，還是不准                        | 工具政策 | 管理者，寫在設定檔       | `aiChat.policy`；`packages/ai-chat-harness/src/domain/policy.ts#decidePolicy`                                                                |
| Backstage 權限框架裡的一個權限，由權限政策回答 ALLOW、DENY 或 CONDITIONAL | 權限     | 管理者，寫在權限政策程式 | `ai-chat.session.read`、`ai-chat.run.cancel`、`ai-chat.toolset.use`；`plugins/ai-chat-common/src/permissions.ts#aiChatSessionReadPermission` |
| 使用者對一個等待中的工具呼叫按允許或拒絕                                  | 核准     | 對話的擁有者，在畫面上   | `POST /sessions/:id/tool-calls/:callId/decision`；`plugins/ai-chat-backend/src/application/usecases/DecideApproval.ts#DecideApproval`        |
| Backstage 的 `PermissionPolicy`                                           | 權限政策 | 管理者                   | Backstage 的權限框架                                                                                                                         |

- `aiChat.policy` 的鍵是完整的工具 id，值是 `allow`、`ask` 或 `deny`。鍵不能有 `*`。
- 工具政策寫 `allow`，只對唯讀、而且不在 `egress` 工具集裡的工具有效。其他工具一律要核准。
- 權限決定使用者能用哪些工具集、能讀哪些對話、能不能停止 Run。權限不決定一個工具呼叫要不要核准。

### 分享、複製

| 意思                                             | 寫法     | 結果                                              | 程式碼位置                                                                                                   |
| ------------------------------------------------ | -------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 讓另一位使用者或一個群組唯讀地看一個對話         | 分享     | 對話還是原擁有者的；被分享的人不能送訊息          | `POST /sessions/:id/shares`；`plugins/ai-chat-backend/src/application/usecases/ShareService.ts#ShareService` |
| 只分享建立當下為止的紀錄                         | 快照分享 | 分享有 `upToSeq`                                  | `plugins/ai-chat-backend/src/domain/share.ts#shareScope`                                                     |
| 分享會跟著對話更新，直到 `expiresAt`             | 即時分享 | 分享沒有 `upToSeq`；受 `aiChat.sharing.live` 限制 | `plugins/ai-chat-backend/src/domain/share.ts#shareModeOf`                                                    |
| 把看得到的對話複製成一個新對話，擁有者是複製的人 | 複製     | 只複製使用者訊息、模型回覆和計畫                  | `POST /sessions/:id/fork`；`plugins/ai-chat-backend/src/application/fork.ts#forkedItems`                     |

- 複製不帶走工具呼叫、工具結果、核准、摘要、推理內容、佇列和分享。
- 被分享的人也可以複製。複製出來的對話屬於他自己。
- 指名分享只存 `user:` 或 `group:`。對象必須在 Catalog 裡，而且 `aiChat.sharing.recipients` 允許（預設：每一個 User 和 Group）。不在 Catalog 的 ref 以前會被接受，現在會被拒絕。其他 Catalog kind 在建立時跟著 `ownedBy`，之後擁有者換人，存下來的對象不跟著改。讀取分享不查 Catalog。分享給上層群組時，只有直接成員讀得到，除非登入設定會展開上層群組。

### 過期

「過期」有三個意思。文件裡寫完整的詞，不單獨寫「過期」。

| 意思                                                                                                                   | 寫法                 | 程式碼位置                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------- |
| Run 的狀態 `expired`：執行它的後端停了（租約沒有續）、後端關機時還沒跑完，或等核准超過 `aiChat.approvalTimeoutSeconds` | Run 被標成 `expired` | `plugins/ai-chat-backend/src/application/usecases/ExpireStaleRuns.ts#ExpireStaleRuns`           |
| 對話超過 `aiChat.retention.days` 沒有變動，被保存期限刪除；設了 `retention.expired.store: s3` 時，刪除前先存進 S3      | 過期對話             | `plugins/ai-chat-backend/src/application/usecases/PurgeExpiredSessions.ts#PurgeExpiredSessions` |
| 即時分享到了 `expiresAt`，內容停在那一刻，被分享的人還是讀得到                                                         | 即時分享到期         | `plugins/ai-chat-backend/src/domain/share.ts#isShareExpired`                                    |

- 過期對話的擁有者可以在 `/expired-sessions` 唯讀地讀它，也可以複製它。
- 分享到期不會取消分享。取消分享要另外做。

## 外掛的名詞

| 名詞                 | 寫法         | 意思                                                                                                               |
| -------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------ |
| model                | 模型         | 回答訊息的 LLM 伺服器。`aiChat.llm` 是 id 為 `default` 的模型，`aiChat.models` 加別的模型                          |
| system prompt        | 保留英文     | 送給模型的固定指示。寫了 Agent 的 `systemPrompt`（或 `aiChat.systemPrompt`）時整包取代內建規則；沒寫時使用內建規則 |
| Skill                | 保留英文     | 一份 `SKILL.md` 指示。模型先只看到名稱和說明，需要時用 `load_skill` 讀全文                                         |
| MCP server           | 保留英文     | 外部的 Model Context Protocol 伺服器，設在 `aiChat.mcpServers`                                                     |
| 唯讀                 | 唯讀         | action 自己標 `readOnly: true`，或 MCP 工具符合 `readOnlyTools`。其他工具都不是唯讀                                |
| egress               | 保留英文     | 工具集標 `egress: true`，表示工具會把資料送出組織。這種工具一律要核准                                              |
| 等待核准             | 等待核准     | Run 的狀態 `waiting_approval`：Step 裡有工具呼叫在等使用者決定。這時沒有後端在跑它                                 |
| 佇列                 | 佇列         | Run 進行中，使用者先排好、等 Run 結束才送出的訊息。上限 `aiChat.input.queue.maxMessages`                           |
| 插入訊息             | 插入訊息     | Run 進行中，使用者送進同一個 Run 的訊息，模型下一次呼叫時讀到。上限 `aiChat.input.insert.maxPerRun`                |
| 引用                 | 引用         | 訊息裡附上的 catalog 實體或一段文字。後端用使用者的身分讀實體。上限 `aiChat.input.references.maxPerMessage`        |
| 附件                 | 附件         | 對話裡上傳的圖片。存在資料庫，或設 `aiChat.attachments.store: s3` 時存在 S3                                        |
| 長任務（async task） | 長任務       | 交給既有 action 去跑、Run 不等它結束的工作，例如 Temporal 流程。設在 `aiChat.asyncTasks`                           |
| 計畫                 | 計畫         | 模型用內建的 `update_plan` 寫下的步驟清單，存成 `plan_update` 紀錄                                                 |
| 摘要                 | 摘要         | 模型輸入超過 `aiChat.context.tokenBudget` 時，舊的 Step 被換成的一段文字，存成 `summary` 紀錄                      |
| 寫入次數上限         | 寫入次數上限 | `aiChat.writesPerMinute`：每位使用者每分鐘最多執行幾次不是唯讀的工具（action 和 MCP 工具）                         |

## 程式裡的名詞

這些詞出現在原始碼和程式導讀裡。

| 名詞              | 寫法        | 意思                                                                                      | 位置                                                                                                |
| ----------------- | ----------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| harness           | 核心        | 不依賴 Backstage 的 Agent 迴圈套件                                                        | `packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun`                                 |
| item log          | 紀錄        | 對話裡只會往後加的紀錄，每筆有 `seq`                                                      | `packages/ai-chat-harness/src/application/ports/ItemLog.ts#ItemLog`                                 |
| next action       | 下一步      | 迴圈每一輪只讀紀錄，決定呼叫模型、執行工具、等待核准或結束                                | `packages/ai-chat-harness/src/domain/nextAction.ts#decideNextAction`                                |
| run supervisor    | 保留英文    | 在一個後端裡跑 Run 的迴圈、續租約、處理停止和關機                                         | `plugins/ai-chat-backend/src/application/RunSupervisor.ts#RunSupervisor`                            |
| lease、fence      | 租約、fence | 跑 Run 的後端在資料庫上持有的租約。每次寫入都要帶 fence，別的後端接手後，舊的寫入會被拒絕 | `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#KnexRunRepository`           |
| heartbeat         | 保留英文    | 續租約，同時讀取停止請求                                                                  | `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#heartbeat`                   |
| tool gateway      | 保留英文    | 列出工具、檢查輸入、執行工具的介面。action、MCP、長任務各有一個實作                       | `packages/ai-chat-harness/src/application/ports/ToolGateway.ts#ToolGateway`                         |
| access control    | 保留英文    | 向 Backstage 權限框架詢問三個權限的介面                                                   | `plugins/ai-chat-backend/src/adapters/backstage/PermissionAccessControl.ts#PermissionAccessControl` |
| UI message stream | 回應串流    | 後端用 SSE 送出的 Vercel AI SDK UI message stream                                         | `plugins/ai-chat-backend/src/adapters/http/sse.ts#sendUiMessageStream`                              |
| context provider  | 保留英文    | 每個 Step 呼叫模型前，加進輸入的背景資料，例如使用者、對話綁定的實體、計畫                | `packages/ai-chat-harness/src/application/ports/extensions.ts#ContextProvider`                      |
| extension point   | 擴充點      | 後端模組加 Agent、模型、Skill、hook、context provider、AgentRuntime 的地方                | `plugins/ai-chat-node/src/extensionPoint.ts#aiChatHarnessExtensionPoint`                            |
