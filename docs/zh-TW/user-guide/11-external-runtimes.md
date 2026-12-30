[English](../../user-guide/11-external-runtimes.md) | 繁體中文

# 11 — 連接外部 AgentRuntime

## 你要做的事

把一個 Agent 的每個 Run 交給外部平台回答，不走內建迴圈。外掛有三個選用的後端模組，各註冊一個 AgentRuntime：

| `runtime`          | 套件                                                            | 對方                                      |
| ------------------ | --------------------------------------------------------------- | ----------------------------------------- |
| `a2a`              | `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`      | 實作 Agent2Agent（A2A）協定的 Agent       |
| `workflow-webhook` | `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow` | 收 HTTP POST 的工作流程引擎或自建 webhook |
| `dify`             | `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`     | Dify App 的 `/v1/chat-messages` API       |

對話、Run、紀錄、租約、回應串流和停止，都和內建迴圈相同。差別是：模型、工具和核准都由外部平台決定。

**什麼時候用**

- 組織已經有一個 Agent 或工作流程，而且它自己有模型和工具。你要在 Backstage 裡用同一個對話畫面跟它對話。
- 要讓對話留在 Backstage 的資料庫裡，並受 Backstage 的權限、分享和保存期限管理。

**什麼時候不要用**

- 要用 Backstage action、MCP 工具、工具政策或核准：外部 runtime 的 Agent 不能設 `toolsets`、`skills`、`model`、`planning`。用內建迴圈，見 [02 — 設定 Agent](02-configure-agents.md)。
- 只要把一件長工作交出去，對話其他部分仍由內建迴圈回答：用長任務，見 [10 — 把長任務交給 Temporal 或 A2A](10-async-tasks.md)。
- 要在 Run 進行中插入訊息（`InsertMessage`）：三個 runtime 都不支援。至於圖片附件，僅 `a2a` 在設定 `runtimeOptions.images: true` 且遠端 Agent Card 的 `defaultInputModes` 宣告 `image/*` 時支援進線圖片。

## 前提

- 已完成 [01 — 安裝前後端與連接模型](01-install-and-connect.md)。內建的 `aiChat.llm` 仍然必須設定。
- 外部平台的 HTTPS 網址，以及它要的憑證。憑證存在環境變數。
- 名詞見[名詞表](../glossary.md)：Agent、AgentRuntime、內建迴圈、Run。

## 步驟

### 共通步驟

1. 在 `packages/backend` 安裝要用的模組，並在 `packages/backend/src/index.ts` 註冊。每個模組都要接在 `@kwkevinchan/backstage-plugin-ai-chat-backend` 後面：

   ```bash
   yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a
   ```

   ```ts
   backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
   backend.add(
     import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a'),
   );
   ```

   另外兩個模組的套件名稱見上表，安裝和註冊的方式相同。

2. 決定使用者從哪裡用這個 Agent：

   - 內建的聊天頁、側邊面板和實體頁分頁建立對話時，一律用 `default` Agent。要讓這些畫面用外部 runtime，把 `aiChat.agents.default` 設成外部 runtime 的 Agent。
   - 用其他 Agent id 時，你的程式要在 `POST /api/ai-chat/sessions` 的本文帶 `agentId`。

3. 依下面三節之一，設定 `runtime` 和 `runtimeOptions`。`runtimeOptions` 的欄位在每個 Run 開始時才檢查。欄位不對時，後端照常啟動，但那個 Run 失敗。

4. 重新啟動後端，在聊天頁送出一則訊息。

### A2A

A2A runtime 用官方的 `@a2a-js/sdk` 連到 A2A Agent。它支援 v0.3（`/.well-known/agent-card.json`、`message/stream`）和 v1.0（`SendStreamingMessage`、`A2A-Version: 1.0`）。

1. 設定 Agent：

   ```yaml
   aiChat:
     a2a:
       # 僅在任一 A2A Agent 或目標使用 auth.type: oauth2-user 時必填。
       oauth:
         encryptionKey: ${A2A_OAUTH_ENCRYPTION_KEY}
     agents:
       default:
         title: Deploy Assistant
         runtime: a2a
         runtimeOptions:
           agentCardUrl: https://agent.example.com
           auth:
             type: bearer
             token: ${A2A_AGENT_TOKEN}
           streaming: true
           cardCacheTtlSeconds: 300
           syncWaitSeconds: 60
           images: false
   ```

   - `agentCardUrl` 必填。它是 Agent 的 base URL，或完整的 Agent Card 網址。路徑以 `.json` 結尾時，後端把它當成完整的 Agent Card 網址。
   - `agentCardPath`：`agentCardUrl` 是 base URL 時，Agent Card 的路徑。不設時，用 SDK 的預設路徑。
   - `auth.type` 支援五種認證模式。`runtime: a2a` 五種都能用；`a2a:*` Actions 不支援 `oauth2-token-exchange`：
     - `bearer`：固定 `Authorization: Bearer <token>`。
     - `apiKey`：固定 API key，放在 `headerName` 標頭（預設 `X-API-Key`）。
     - `oauth2-client-credentials`：M2M OAuth 2.0 `client_credentials`，具備快取、single-flight 刷新與 401 重試一次。
     - `oauth2-token-exchange`：RFC 8693 OAuth 2.0 權杖交換，以登入使用者的 IdP token 換取指定 `audience` 的下游存取權杖（可繼承 `aiChat.tokenExchange` 全域設定或於目標個別覆寫）；缺少使用者 IdP token 時嚴格 Fail-Closed。僅限 `runtime: a2a`：Backstage Actions 無法傳遞使用者的 IdP token，`aiChat.a2a.targets` 設這個類型時後端啟動失敗。
     - `oauth2-user`：個人 OAuth 2.1 Authorization Code + PKCE，支援 Agent Card `securitySchemes.oauth2SecurityScheme`／`oauth2MetadataUrl` 自動探索或靜態覆寫、`expectedIssuer` 與 RFC 9207 `iss` 驗證、AES-256-GCM 靜態加密儲存、per-`(targetId, userRef)` single-flight 刷新與 RFC 7009 盡力撤銷；未授權時嚴格 Fail-Closed 並在對話中呈現授權引導卡片。
   - `streaming` 預設 `true`。Agent Card 也宣告支援串流時，才用串流。設 `false` 時，一律用同步的 `SendMessage`。
   - `cardCacheTtlSeconds` 是 Agent Card 的快取秒數，0 或正數，預設 300。
   - `syncWaitSeconds` 限制同步等待總秒數（包含串流結束仍為 `WORKING`／`SUBMITTED` 時的一次 `resubscribeTask` 重連），逾時即交棒給 `async.task` 進度卡片（預設 60）。
   - `asyncTaskSource` 與 `detailUrlTemplate` 用於自訂長任務交棒卡片的來源與詳情連結。
   - `images`：設為 `true` 且 Agent Card 的 `defaultInputModes` 宣告 `image/*` 時，會將使用者的圖片附件轉為 A2A `raw` 檔案段落送出。

2. 了解後端送出什麼。每個 Run 送出使用者訊息文字（啟用且支援 `images` 時一併附帶圖片 `raw` 段落）。`metadata` 帶：

   - `backstageUserRef`：使用者的實體 ref。`a2a:send-message` action 一律取自呼叫者的憑證；`metadata` 帶 `backstage` 或 `aiChat` 開頭的鍵，或 `aiChat.requestedBy` 不是呼叫者時，直接拒絕。使用者的 Backstage token 永遠不直接轉送（僅 `oauth2-token-exchange` 會以 IdP token 換取指定受眾的下游權杖）。
   - `backstageSessionId`、`backstageAgentId`。
   - `backstageEntityRef`、`backstagePagePath`：對話綁定實體或請求帶著頁面時才有。
   - `backstageEntitySummary`：只在第一則訊息帶，內容是實體的標題和說明。
   - `backstageReferences`：`@` 引用的目錄實體摘要（同時以有上限的上下文文字併入訊息）。

3. 了解後端怎麼讀回應：

   - 文字段落成為 Agent 的回覆。
   - 串流 `artifactUpdate` 分片（`append`／`lastChunk`）會依 `artifactId` 在記憶體上限內緩衝合併後輸出。
   - 文字／JSON 類 `raw` 段落解碼後套用 `aiChat.toolOutput` 與 `aiChat.maxToolOutputChars` 規則（`a2a:artifact`）。
   - 圖片／二進位 `raw` 段落（如 PNG／JPEG／WebP／GIF、PDF 等）在大小上限內會寫入主機 `AttachmentStore`（絕不將裸 base64 寫入 `items` 資料表），並以固定外顯的 `a2a:artifact` 卡片呈現：點陣圖片直接顯示安全預覽，所有二進位產物皆可透過帶權限驗證的 `GET /api/ai-chat/sessions/:id/attachments/:attachmentId` 下載（非圖片檔案一律回傳 `Content-Disposition: attachment`、`nosniff` 與 sandbox CSP）。未掛接 `AttachmentStore` 時則降級為 `{ filename, mediaType, bytes }` 摘要紀錄。超過 5 MB 的檔案不會只存一部分，紀錄會寫明超過大小上限。
   - 後端會把外部執行緒指標（`contextId` 與 `taskId`）依對話存在 `ai_chat_external_threads` 資料表（複製對話時不會複製此表）。
   - 任務停在 `input-required` 時，下一則使用者訊息帶著那個任務的 `taskId` 送出，接著同一個任務。
   - 當任務進入 `auth-required`（`TASK_STATE_AUTH_REQUIRED`）或 `oauth2-user` 目標尚未授權時，後端保留 `externalTaskId` 並呈現固定外顯的 **Authorization required** 卡片（`a2a:auth-required`）。只有 `oauth2-user` 的 agent 卡片上才有 **Authorize & continue** 按鈕。點擊後會帶上 `externalTaskId` 啟動 `/api/ai-chat/a2a/targets/:targetId/oauth/start`，完成 `/api/ai-chat/a2a/oauth/callback` 導回（`?a2aAuthConnected=`）後，前端會清除查詢參數並自動以原本保留的 `externalTaskId` 續跑任務；遠端 agent 還沒有任務時，改為重新送出原本的提問；若回呼失敗（`?a2aAuthError=`）則顯示可關閉的警示列。
   - A2A runtime 呼叫時送出 `returnImmediately: false` 以等待該輪回覆；相對地，用於長任務的 `a2a:send-message` Backstage action（見 [10 — 把長任務交給 Temporal 或 A2A](10-async-tasks.md)）則會帶 `returnImmediately: true` 立即回傳。
   - 任務以 `FAILED` 或 `REJECTED` 結束時，遠端原因經遮蔽與 500 字元截斷後會透傳至失敗的 Run 訊息。

4. 停止時，後端對還沒結束的任務送一次 `cancelTask`。對方拒絕也不影響本地：Run 照樣結束為 `cancelled`。

### Workflow webhook

Workflow webhook runtime 對一個 HTTP 端點送 POST，不用串流。工作流程在 `syncWaitSeconds` 內回答時，回答直接寫進對話。來不及時，它改成一張長任務的進度卡片，Run 立刻結束。

1. 設定 Agent：

   ```yaml
   aiChat:
     agents:
       default:
         title: Ops Workflow
         runtime: workflow-webhook
         runtimeOptions:
           endpoint: https://workflows.example.com/hooks/ops
           syncWaitSeconds: 10
           source: ops-engine
           detailUrlTemplate: https://workflows.example.com/runs/{taskId}
           auth:
             type: apiKey
             apiKey: ${WORKFLOW_WEBHOOK_KEY}
             headerName: X-API-Key
   ```

   - `endpoint` 必填。
   - `syncWaitSeconds` 是同步等待的秒數，正數，預設 10。
   - `source` 是進度卡片上的來源 id，預設 `workflow-webhook`。
   - `detailUrlTemplate` 的 `{taskId}` 換成 URL 編碼後的任務 id，成為卡片的 **Open details** 連結。回應有 `detailUrl` 時，用回應的值。
   - `auth` 的欄位和 A2A 相同。

2. 了解後端送出什麼。本文是 JSON，`Content-Type: application/json`：

   | 欄位                                       | 內容                                                                  |
   | ------------------------------------------ | --------------------------------------------------------------------- |
   | `sessionId`、`runId`、`agentId`            | 這個 Run 的 id                                                        |
   | `isFirstTurn`                              | 這是不是對話的第一則訊息                                              |
   | `userEntityRef`                            | 使用者的實體 ref。使用者的 token 不送出                               |
   | `message.text`                             | 使用者訊息的文字                                                      |
   | `context`                                  | `sessionEntityRef`、`page`、`entitySummary`、`references`，有值時才送 |
   | `externalConversationId`、`externalTaskId` | 上一次回應給的值，有值時才送                                          |

3. 了解後端怎麼讀回應：

   | 回應                                                                                                                                                          | 結果                                                                           |
   | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
   | 不是 2xx                                                                                                                                                      | Run 結束為 `failed`                                                            |
   | 2xx，類型不是 JSON                                                                                                                                            | 本文的文字成為回覆                                                             |
   | JSON，`status` 是 `failed`、`error`、`canceled` 或 `cancelled`                                                                                                | Run 結束為 `failed`                                                            |
   | HTTP 202，或 `status` 是 `submitted`、`pending`、`queued`、`accepted`、`working`、`running`、`in_progress`、`in-progress`、`input-required`、`input_required` | 改成進度卡片。任務 id 是 `taskId`、`externalTaskId`，都沒有時用 Run id         |
   | 其他 JSON                                                                                                                                                     | `text`、`answer` 或 `reply` 成為回覆；`artifact` 和 `artifacts` 各寫成一筆紀錄 |
   | `syncWaitSeconds` 到了還沒回應                                                                                                                                | 後端中止這個請求，改成狀態 `working` 的進度卡片                                |

   - JSON 回應可以帶 `externalConversationId`、`externalTaskId`、`awaitingInput`、`state`。後端記住它們，下一則訊息帶回 `externalConversationId` 和 `externalTaskId`。
   - `syncWaitSeconds` 到了時，後端關掉 HTTP 連線。工作流程引擎必須在呼叫端斷線後繼續跑。

4. 顯示進度卡片。卡片的工具 id 是 `workflow-webhook:dispatch-task`。照 [10 — 把長任務交給 Temporal 或 A2A](10-async-tasks.md) 的步驟 6，用這個 id 註冊 `AsyncTaskResult`。

   - 卡片一開始顯示交接時的狀態和摘要。
   - 只有 `aiChat.asyncTasks` 有一個 id 等於 `source` 的來源時，後端才用那個來源的 `statusAction` 更新狀態。沒有時，卡片一直顯示交接時的狀態。

5. 停止時，後端不通知端點。Run 在本地結束為 `cancelled`。

### Dify

Dify runtime 呼叫一個 Dify App 的 `POST <baseUrl>/v1/chat-messages`。

1. 設定 Agent：

   ```yaml
   aiChat:
     agents:
       default:
         title: Dify Assistant
         runtime: dify
         runtimeOptions:
           baseUrl: https://api.dify.ai
           apiKey: ${DIFY_APP_API_KEY}
           responseMode: streaming
           entityContextInputKey: backstage_context
           defaultInputs:
             team: platform
   ```

   - `baseUrl` 必填。結尾的 `/` 會被去掉。
   - `apiKey` 必填。它是 Dify App 的 API key，以 `Authorization: Bearer <apiKey>` 送出。它是密鑰欄位。
   - `responseMode` 是 `streaming` 或 `blocking`，預設 `streaming`。
   - `entityContextInputKey`：第一則訊息時，後端把實體 ref、頁面路徑、實體說明和引用寫成一段文字，放進 Dify `inputs` 的這個變數。不設時不放。
   - `defaultInputs`：第一則訊息時，併進 `inputs` 的固定鍵值。值必須是字串。

2. 了解後端送出什麼：

   - `query`：使用者訊息的文字。
   - `inputs`：只在第一則訊息有內容。Dify 只在對話的第一則訊息讀 `inputs`。
   - `conversation_id`：Dify 上一次回的值。第一則訊息是空字串。
   - `user`：使用者的實體 ref。
   - `response_mode`：`responseMode` 的值。

3. 了解後端怎麼讀回應：

   - `streaming`：`message` 和 `agent_message` 事件的 `answer` 成為回覆。`agent_thought` 事件的 `thought` 成為推理內容。`error` 事件讓 Run 失敗。
   - `blocking`：回應的 `answer` 成為回覆。
   - 後端記住 `conversation_id`。同一個對話的下一則訊息帶同一個值。
   - HTTP 不是 2xx 時，Run 結束為 `failed`。

4. 停止時，後端送一次 `POST <baseUrl>/v1/chat-messages/<task_id>/stop`。失敗只寫警告，Run 照樣結束為 `cancelled`。

## 結果

- 使用者送出訊息後，Run 照常開始。外部平台的回覆一邊收到一邊顯示。
- 三個 runtime 的網址都經過同一套 SSRF 檢查：
  - 預設只允許 `https:`。
  - 網址不能帶帳號密碼。
  - 主機不能是 `localhost`、`.local`、`.internal`、雲端 metadata 位址或私有網段。解析 DNS 之後再檢查一次。
  - 最多跟隨 3 次重新導向，每次都重新檢查。跨來源的重新導向不帶憑證。
  - A2A 也檢查 Agent Card 列出的每個介面網址。
- `runtimeOptions` 的 `allowHttp: true` 允許 `http:`，`allowPrivateNetwork: true` 允許 loopback 和私有網段。兩者預設 `false`。只在受控的開發或測試環境開啟。
- `GET /api/ai-chat/sessions/<對話 id>/tools` 回空的清單，並帶 `externalRuntime: true`。
- 訊息帶圖片時回 400 `ImagesNotSupported`，除非該 runtime 支援圖片（`a2a` 設定 `images: true` 且 Agent Card 宣告 `image/*`）。Run 進行中插入訊息（不論直接插入或從佇列插入）都回 409 `InsertNotSupported`。
- 設了 `aiChat.llm.requestsPerMinute` 時，外部 runtime 的 Run 也受它限制。每個 runtime 各算一份。
- 外部平台失敗時，Run 結束為 `failed`。非預期錯誤一律呈現固定安全訊息並於後端遮蔽憑證記錄；明確的 A2A `FAILED`／`REJECTED` 原因經遮蔽與 500 字元截斷後透傳。

這一篇用到的 `runtimeOptions` 鍵：

| runtime                   | 鍵                      | 預設值             | 說明                                                                 |
| ------------------------- | ----------------------- | ------------------ | -------------------------------------------------------------------- |
| `a2a`                     | `agentCardUrl`          | 無，必填           | base URL 或完整的 Agent Card 網址                                    |
| `a2a`                     | `agentCardPath`         | SDK 的預設路徑     | Agent Card 的路徑                                                    |
| `a2a`                     | `streaming`             | `true`             | Agent Card 支援時用串流                                              |
| `a2a`                     | `cardCacheTtlSeconds`   | 300                | Agent Card 的快取秒數                                                |
| `a2a`                     | `syncWaitSeconds`       | 60                 | `WORKING`／`SUBMITTED` 任務轉交長任務前的同步等待上限秒數            |
| `a2a`                     | `asyncTaskSource`       | 不設               | 轉交長任務時使用的選填來源 id                                        |
| `a2a`                     | `detailUrlTemplate`     | 不設               | 選填任務詳情連結樣板（`{taskId}`）                                   |
| `a2a`                     | `images`                | `false`            | Agent Card 宣告 `image/*` 時轉送使用者圖片附件                       |
| `workflow-webhook`        | `endpoint`              | 無，必填           | 接收 POST 的網址                                                     |
| `workflow-webhook`        | `syncWaitSeconds`       | 10                 | 同步等待的秒數                                                       |
| `workflow-webhook`        | `source`                | `workflow-webhook` | 進度卡片的來源 id                                                    |
| `workflow-webhook`        | `detailUrlTemplate`     | 不設               | 進度卡片連結的樣板                                                   |
| `dify`                    | `baseUrl`               | 無，必填           | Dify API 的 base URL                                                 |
| `dify`                    | `apiKey`                | 無，必填           | Dify App 的 API key，密鑰欄位                                        |
| `dify`                    | `responseMode`          | `streaming`        | `streaming` 或 `blocking`                                            |
| `dify`                    | `entityContextInputKey` | 不設               | 放背景資料的 `inputs` 變數名稱                                       |
| `dify`                    | `defaultInputs`         | 不設               | 第一則訊息併進 `inputs` 的固定鍵值                                   |
| `a2a`、`workflow-webhook` | `auth`                  | 不設               | `bearer`／`apiKey`（兩者），`a2a` 另支援 OAuth 2.0／2.1 企業認證模式 |
| 三者                      | `allowHttp`             | `false`            | 允許 `http:`                                                         |
| 三者                      | `allowPrivateNetwork`   | `false`            | 允許 loopback 和私有網段                                             |

完整的鍵見[設定參考](../reference/configuration.md#外部-agentruntime-的-runtimeoptions)。

## 出問題時

| 情況                                                                                                       | 原因與處理方式                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 後端啟動失敗，訊息是 `aiChat.agents.<id>.runtime: unknown runtime <runtime>`                               | 沒有安裝或沒有註冊對應的模組。見共通步驟 1                                                                                                                      |
| 後端啟動失敗，訊息是 `aiChat.agents.<id>: external runtime <runtime> cannot be combined with toolsets`     | 外部 runtime 的 Agent 設了 `toolsets`、`skills`、`model` 或 `planning`。刪掉這些欄位                                                                            |
| 每個 Run 都失敗，後端記錄只有 `External agent runtime turn failed`                                         | `runtimeOptions` 不對，例如缺了 `agentCardUrl`、`endpoint`、`baseUrl` 或 `apiKey`，或 `auth` 缺了憑證。欄位在 Run 開始時才檢查                                  |
| 後端記錄有 `A2A runtime turn failed`、`Workflow webhook runtime turn failed` 或 `Dify runtime turn failed` | 呼叫外部平台失敗。記錄的 `error` 是遮掉憑證的原因，`endpoint` 是不含查詢字串的網址。原因寫著 `targets a blocked ...` 或 `must use https` 時，是 SSRF 檢查擋下的 |
| A2A 記錄的原因是 `A2A Agent Card does not declare any supported interface`                                 | Agent Card 沒有列出介面。檢查 `agentCardUrl` 和 `agentCardPath` 指到的是不是 Agent Card                                                                         |
| A2A Agent 的回覆一次全部出現，沒有逐字顯示                                                                 | `streaming` 是 `false`，或 Agent Card 沒有宣告支援串流                                                                                                          |
| Workflow webhook 每次都變成進度卡片                                                                        | 工作流程在 `syncWaitSeconds` 內沒有回答，或回了 202 或進行中的 `status`。要直接回答，提高 `syncWaitSeconds`，或讓工作流程先回答再背景處理                       |
| Workflow webhook 的進度卡片不更新                                                                          | 見 Workflow webhook 步驟 4：`aiChat.asyncTasks` 要有一個 id 等於 `source` 的來源                                                                                |
| Dify 的背景資料沒有作用                                                                                    | 後端只在第一則訊息送 `inputs`。檢查 `entityContextInputKey` 是不是 Dify App 定義的變數名稱                                                                      |
| 在聊天頁看不到外部 runtime 的 Agent                                                                        | 內建畫面一律用 `default`。把外部 runtime 設在 `aiChat.agents.default`，或用自己的程式在建立對話時帶 `agentId`                                                   |

---

上一篇：[10 — 把長任務交給 Temporal 或 A2A](10-async-tasks.md) ｜ 下一篇：[12 — 資料庫、保存期限與多個 replica](12-storage-retention-and-replicas.md) ｜ 回到[使用手冊索引](README.md)
