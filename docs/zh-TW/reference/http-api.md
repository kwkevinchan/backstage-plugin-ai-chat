[English](../../reference/http-api.md) | 繁體中文

# HTTP API 參考

本頁列出 AI Chat 後端的 46 條 HTTP 路由。每條路由寫出方法、路徑、誰可以呼叫、請求、回應、會回的錯誤和 `Retry-After`。名詞的寫法以[名詞表](../glossary.md)為準。

- 欄位的完整定義在 `plugins/ai-chat-backend/src/schema/openapi.yaml`。本頁寫出每個欄位的限制和行為，不重複每個回應物件的所有欄位。
- 路由的實作在 `plugins/ai-chat-backend/src/adapters/http/routes/`。
- 每條路由詢問哪個權限，見[權限參考](permissions.md)。

## 共通規則

### 路徑和憑證

- 路徑都相對於後端外掛的基底 URL。預設的後端是 `/api/ai-chat`。
- 每條路由都需要已登入使用者的 Backstage 憑證（identity API 給的使用者 token）。`GET /delegations/oauth/callback` 與 `GET /mcp/oauth/callback` 是例外：身分提供者把瀏覽器導回來時不會帶 Backstage token。一次性的 OAuth `state` 記著發起流程的使用者。`GET /mcp/oauth/callback` 與 `GET /a2a/oauth/callback` 另外要求該使用者的 Backstage 使用者 cookie，這個 cookie 由開始授權的請求設定。`GET /delegations/oauth/callback` 則核對新 token 的擁有者。
- 沒有憑證時，Backstage 回 401 `AuthenticationError`。`GET /delegations/oauth/callback` 與 `GET /mcp/oauth/callback` 不套用這條規則。
- 服務 token 回 403 `NotAllowedError`。
- 委派憑證（例如 `delegated: true`、limited user token、代表使用者的 token）只能讀。所有 `POST`、`PATCH`、`PUT`、`DELETE` 路由都回 403 `DelegatedApprovalForbidden`。`ai-chat:deliver-delegation-result` 是 action，不是路由，不受影響。

### 擁有者和 404

- 對話屬於建立它的使用者。
- 別的使用者讀這個對話時，後端回 404。回應和對話不存在時一樣。
- 被分享的人只能用 6 條路由，見[被分享的人能用的路由](#被分享的人能用的路由)。其他路由對被分享的人回 404。
- `ai-chat.session.read` 或 `ai-chat.run.cancel` 沒有通過時，路由也回 404。`ai-chat.toolset.use` 沒有通過時，見各路由的說明。

### 請求本文

- 請求本文是 JSON。上傳圖片的路由例外，它的本文是圖片的位元組。
- JSON 本文最大 256 KB。超過時回 413。
- 每個文字欄位都不能有 NUL 字元（`\u0000`）。有時回 400。
- 本文不符合規則時，回 400 `InputError`。訊息的格式是 `Invalid request: <欄位>: <原因>`，多個原因用 `; ` 分開。

### 錯誤本文

錯誤的本文是 Backstage 後端的格式：

```json
{
  "error": { "name": "QueueFull", "message": "..." },
  "request": { "method": "POST", "url": "/sessions/s1/queue" },
  "response": { "statusCode": 409 }
}
```

- `error.name` 分辨同一個狀態碼的不同原因。名稱的清單見[錯誤名稱](#錯誤名稱)。
- `error.message` 給人看。不要依賴它的文字。
- `error.code` 選填。它分辨名稱相同的錯誤，例如 `RUN_ALREADY_ACTIVE` 和 `RUN_NOT_WAITING`，讓用戶端顯示自己的文字。`error.params` 是訊息裡的值，例如 `{ "limit": 3 }`。

### `Retry-After`

下列回應帶 `Retry-After` 標頭。標頭的值是秒數。後端也把 `Retry-After` 加進 `Access-Control-Expose-Headers`，所以瀏覽器裡的程式讀得到它。

| 狀態 | `error.name`              | `Retry-After` | 原因                                                     |
| ---- | ------------------------- | ------------- | -------------------------------------------------------- |
| 503  | `BackendBusy`             | `3`           | 這個後端執行中的 Run 已經到 `aiChat.concurrentRunsLimit` |
| 503  | `ServiceUnavailableError` | `1`           | 這個後端正在關閉                                         |
| 429  | `AsyncTaskPollLimited`    | `60`          | 同一位使用者一分鐘內讀同一個長任務來源的次數超過上限     |

- 收到 503 時，在 `Retry-After` 秒後送同一個請求。負載平衡器可能把它送到別的後端。後端沒有開始任何事。
- 429 `TooManyActiveRuns` 不帶 `Retry-After`。等其他對話的 Run 結束再送。

### 串流回應

送訊息、核准、繼續、跟隨等路由用串流回應。串流是 AI SDK 的 UI message stream：

- `Content-Type: text/event-stream`。
- `X-Vercel-AI-UI-Message-Stream: v1`。
- `Cache-Control: no-cache, no-transform` 和 `X-Accel-Buffering: no`，讓代理伺服器不壓縮、不緩衝串流。
- 每一個 chunk 是一行 `data: <JSON>`。最後一行是 `data: [DONE]`。
- 15 秒沒有 chunk 時，後端送一行註解 `: keep-alive`。註解不是事件。
- 用戶端斷線時，Run 不停止。
- 串流開始後，後端不能再改狀態碼。模型呼叫失敗時，先送 `data-run`，`status` 是 `failed`，`endReason` 是 `model_<reason>`（沒有分類時是 `error`），再送 `{ "type": "error", "errorText": "<固定句子>" }` 和 `[DONE]`。句子是那個原因的共用文字，例如 `The model server had an error.`。串流沒有 `run.ended` 就結束時，`endReason` 是 `error`，`errorText` 是 `The run stopped.`。模型伺服器的回應本文不會送出。細節只留在日誌。

串流的 chunk 類型：`start`、`start-step`、`text-start`、`text-delta`、`text-end`、`reasoning-start`、`reasoning-delta`、`reasoning-end`、`tool-input-available`、`tool-approval-request`、`tool-approval-response`、`tool-output-available`、`tool-output-error`、`tool-output-denied`、`finish-step`、`finish`、`error`、`abort`。資料 chunk：`data-run`、`data-item`、`data-notice`、`data-queue`（這四個不存進訊息）、`data-plan`、`data-inserted`。

### 分頁

`GET /sessions` 和 `GET /expired-sessions` 分頁回傳：

- `limit`：一頁最多幾列。範圍 1 到 200。預設 50。
- `cursor`：上一頁的 `nextCursor`。原樣送回。最長 512 字元。不是這個清單的 cursor 時回 400。
- 一頁可能比 `limit` 少，甚至是空的，但仍有 `nextCursor`。讀到沒有 `nextCursor` 為止。

### 訊息本文

送訊息、插入訊息、排入佇列的本文相同：

| 欄位            | 型別     | 限制                                                                                                                                |
| --------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `text`          | string   | 最長 8000 字元，前後空白會去掉。只有圖片時可以是空字串                                                                              |
| `attachmentIds` | string[] | 最多 100 個，不能重複。每個 id 是這個對話裡、還沒用過的圖片                                                                         |
| `page`          | object   | `{ path, entityRef? }`。`path` 以 `/` 開頭，最長 2000 字元，不能有空白或控制字元                                                    |
| `references`    | object[] | 最多 5 個，而且不超過 `aiChat.input.references.maxPerMessage`。見下表                                                               |
| `portal`        | object   | 選填的 `PortalSummary`，只用於送出和插入。不合法的項目會略過；不寫入資料庫。只有 `describe_portal` 會交給模型。插入訊息收下但不使用 |

- `text` 是空的、而且沒有圖片時，回 400 `Invalid request: text: must have text or at least one image`。
- `references` 的每一項是下列兩種之一：

| `kind`   | 欄位                                                                        | 說明                                                                     |
| -------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `entity` | `entityRef`：要有 kind 的實體 ref，例如 `component:default/name`            | 後端用使用者的憑證讀這個實體。讀不到時不回錯誤，紀錄寫 `readable: false` |
| `text`   | `text`（1 到 4000 字元）、`title`（1 到 200 字元，可省略）、`url`（可省略） | `url` 是 http 或 https 的 URL，或以 `/` 開頭的路徑                       |

## 路由總覽

| 方法     | 路徑                                                     | 成功            | 誰可以呼叫                                            |
| -------- | -------------------------------------------------------- | --------------- | ----------------------------------------------------- |
| `GET`    | `/sessions`                                              | 200             | 使用者，只列自己的對話                                |
| `POST`   | `/sessions`                                              | 201             | 使用者                                                |
| `GET`    | `/sessions/{id}`                                         | 200             | 擁有者、被分享的人                                    |
| `PATCH`  | `/sessions/{id}`                                         | 200             | 擁有者                                                |
| `DELETE` | `/sessions/{id}`                                         | 204             | 擁有者                                                |
| `GET`    | `/sessions/{id}/tools`                                   | 200             | 擁有者                                                |
| `GET`    | `/sessions/{id}/async-tasks/{taskId}`                    | 200             | 擁有者、被分享的人                                    |
| `POST`   | `/sessions/{id}/async-tasks`                             | 201             | 擁有者                                                |
| `POST`   | `/sessions/{id}/async-tasks/{taskId}/reauth`             | 202             | 啟動該任務的擁有者                                    |
| `GET`    | `/background-tasks`                                      | 200             | 使用者（只列出自己的）                                |
| `GET`    | `/share-recipients`                                      | 200             | 任何登入者                                            |
| `GET`    | `/sessions/{id}/shares`                                  | 200             | 擁有者                                                |
| `POST`   | `/sessions/{id}/shares`                                  | 201             | 擁有者                                                |
| `PATCH`  | `/sessions/{id}/shares/{shareId}`                        | 200             | 擁有者                                                |
| `DELETE` | `/sessions/{id}/shares/{shareId}`                        | 204             | 擁有者                                                |
| `POST`   | `/sessions/{id}/fork`                                    | 201             | 擁有者、被分享的人                                    |
| `GET`    | `/expired-sessions`                                      | 200             | 使用者，只列自己的過期對話                            |
| `GET`    | `/expired-sessions/{id}`                                 | 200             | 擁有者                                                |
| `POST`   | `/expired-sessions/{id}/fork`                            | 201             | 擁有者                                                |
| `GET`    | `/toolsets`                                              | 200             | 使用者                                                |
| `GET`    | `/input-config`                                          | 200             | 使用者                                                |
| `POST`   | `/sessions/{id}/attachments`                             | 201             | 擁有者                                                |
| `GET`    | `/sessions/{id}/attachments/{attachmentId}`              | 200、304        | 擁有者、被分享的人                                    |
| `DELETE` | `/sessions/{id}/attachments/{attachmentId}`              | 204             | 擁有者                                                |
| `POST`   | `/sessions/{id}/runs`                                    | 200 串流        | 擁有者                                                |
| `POST`   | `/sessions/{id}/runs/{runId}/messages`                   | 201             | 擁有者                                                |
| `GET`    | `/sessions/{id}/runs/{runId}/model-inputs`               | 200             | 擁有者                                                |
| `POST`   | `/sessions/{id}/runs/{runId}/retry`                      | 200 串流        | 擁有者                                                |
| `POST`   | `/sessions/{id}/runs/{runId}/cancel`                     | 202             | 讀得到對話、而且能停止 Run 的人                       |
| `POST`   | `/sessions/{id}/tool-calls/{callId}/decision`            | 200 JSON 或串流 | 擁有者                                                |
| `POST`   | `/sessions/{id}/resume`                                  | 200 串流、204   | 擁有者                                                |
| `GET`    | `/sessions/{id}/queue`                                   | 200             | 擁有者                                                |
| `POST`   | `/sessions/{id}/queue`                                   | 201             | 擁有者                                                |
| `PUT`    | `/sessions/{id}/queue/order`                             | 200             | 擁有者                                                |
| `POST`   | `/sessions/{id}/queue/resume`                            | 200 串流、204   | 擁有者                                                |
| `PATCH`  | `/sessions/{id}/queue/{queuedId}`                        | 200             | 擁有者                                                |
| `DELETE` | `/sessions/{id}/queue/{queuedId}`                        | 204             | 擁有者                                                |
| `POST`   | `/sessions/{id}/queue/{queuedId}/send-now`               | 200 串流        | 擁有者                                                |
| `POST`   | `/sessions/{id}/queue/{queuedId}/insert`                 | 201             | 擁有者                                                |
| `GET`    | `/sessions/{id}/stream`                                  | 200 串流、204   | 擁有者、被分享的人                                    |
| `POST`   | `/sessions/{id}/delegations/draft`                       | 201             | 擁有者                                                |
| `GET`    | `/sessions/{id}/delegations/drafts`                      | 200             | 擁有者                                                |
| `POST`   | `/sessions/{id}/delegations/drafts/{draftId}/authorize`  | 200             | 擁有者                                                |
| `GET`    | `/delegations/oauth/callback`                            | 302             | 身分提供者導回的瀏覽器，不需要 Backstage 使用者 token |
| `POST`   | `/sessions/{id}/delegations/drafts/{draftId}/confirm`    | —               | 擁有者                                                |
| `POST`   | `/sessions/{id}/delegations/drafts/{draftId}/reject`     | 204             | 擁有者                                                |
| `GET`    | `/sessions/{id}/delegations`                             | 200             | 擁有者                                                |
| `POST`   | `/sessions/{id}/delegations/{delegationId}/approve-step` | 200             | 擁有者                                                |
| `POST`   | `/sessions/{id}/delegations/{delegationId}/messages`     | 200             | 擁有者                                                |
| `POST`   | `/sessions/{id}/delegations/{delegationId}/stop`         | 200             | 擁有者                                                |
| `GET`    | `/mcp/servers`                                           | 200             | 已登入使用者                                          |
| `POST`   | `/mcp/servers/{serverId}/oauth/start`                    | 200             | 已登入使用者                                          |
| `GET`    | `/mcp/oauth/callback`                                    | 302             | 身分提供者導回的瀏覽器，不需要 Backstage 使用者 token |
| `DELETE` | `/mcp/servers/{serverId}/oauth`                          | 204             | 已登入使用者                                          |

### 被分享的人能用的路由

被分享的人只能用下列 6 條路由，而且只看到分享範圍內的內容：

- `GET /sessions/{id}`
- `GET /sessions/{id}/stream`
- `GET /sessions/{id}/attachments/{attachmentId}`
- `GET /sessions/{id}/async-tasks/{taskId}`
- `POST /sessions/{id}/fork`
- `POST /sessions/{id}/runs/{runId}/cancel`（只在權限框架開啟、而且權限政策允許被分享的人時）

## 對話

### `GET /sessions`

列出自己的對話。釘選的在前，其他依最後變更時間排列。

- 誰可以呼叫：任何使用者。只列自己擁有的對話。分享給自己的對話不列出。
- 查詢參數：

| 參數              | 說明                                                                           |
| ----------------- | ------------------------------------------------------------------------------ |
| `includeArchived` | `true` 時也列出封存的對話。預設不列                                            |
| `entityRef`       | 只列綁定這個實體的對話。要有 kind。後端轉成小寫，沒寫 namespace 時用 `default` |
| `q`               | 只列標題包含這段文字的對話。最長 200 字元                                      |
| `limit`、`cursor` | 見[分頁](#分頁)                                                                |

- 回應 200：`{ items: ChatSession[], nextCursor? }`。
- 錯誤：400（參數不符合規則）。
- 權限：每一列各詢問一次 `ai-chat.session.read`。沒通過的列不列出。

### `POST /sessions`

建立一個空的對話。

- 請求本文：

| 欄位              | 說明                                                       |
| ----------------- | ---------------------------------------------------------- |
| `agentId`         | 1 到 255 字元。省略時用預設的 Agent                        |
| `title`           | 1 到 200 字元，前後空白會去掉                              |
| `entityRef`       | 綁定一個實體，之後不能改。要有 kind                        |
| `enabledToolsets` | 最多 100 個工具集 id。省略時，開啟使用者可以用的預設工具集 |
| `modelId`         | 選填，Agent 允許的模型 id                                  |
| `reasoningEffort` | 選填，推理強度（`low`、`medium`、`high`），省略時用預設    |

- 回應 201：`ChatSession`。
- 錯誤：
  - 400 `InputError`：工具集不存在，或使用者不能用它。
  - 400 `InputError`：Agent 不存在。
  - 400 `InputError`：實體不存在，或使用者讀不到它。兩種情況的訊息相同。
  - 400 `ModelNotAllowed`：Agent 不允許該 `modelId`。
  - 400 `ReasoningNotSupported`：選用模型不支援 `reasoningEffort`。
  - 400 `ModelSelectionNotSupported`：Agent 使用外部執行環境，不能指定 `modelId` 或 `reasoningEffort`。

### `GET /sessions/{id}`

讀一個對話，包含紀錄和還沒結束的 Run。

- 誰可以呼叫：擁有者、被分享的人。
- 查詢參數：`afterSeq`（0 到 2147483647）只回傳序號大於它的紀錄。它不會讓被分享的人看到分享以外的紀錄。
- 回應 200：`ChatSessionDetail`。
- 被分享的人：
  - 只看到分享範圍內的紀錄：快照到 `upToSeq`，即時分享到到期時間。
  - 超過 `outputsUpToSeq` 的工具結果只留狀態，輸出寫 `not shared`。
  - 佇列和等待核准的呼叫是空的，`resumable` 是 `false`。
- 錯誤：400（`afterSeq` 不符合規則）、404。

### `PATCH /sessions/{id}`

改標題、釘選、封存狀態、工具集、模型選擇或自動核准設定。只改本文裡有的欄位。

- 請求本文：`title`（1 到 200 字元；`null` 移除標題）、`pinned`、`archived`、`enabledToolsets`（最多 100 個）、`modelId`、`reasoningEffort`（`low`、`medium`、`high` 或 `null`）、`autoApproveTasks`（布林值，預設 `false`；複製出的新對話一律從 `false` 開始）。
- 回應 200：改過的 `ChatSession`。
- 錯誤：
  - 400 `InputError`：工具集不存在。
  - 400 `InputError`：新加進 `enabledToolsets` 的工具集，使用者不能用。已經開著的工具集保留。
  - 400 `ModelNotAllowed`：Agent 不允許該 `modelId`。
  - 400 `ReasoningNotSupported`：選用模型不支援 `reasoningEffort`。
  - 400 `ModelSelectionNotSupported`：Agent 使用外部執行環境，不能指定 `modelId` 或 `reasoningEffort`。
  - 404。
  - 409 `DelegationAlreadyActive`：對尚未封存且仍有進行中（`running` 或 `waiting_approval`）背景委派的對話送出 `archived: true`。請先停止或等待委派完成再封存。

### `DELETE /sessions/{id}`

刪除對話和它的 Run、紀錄。

- 回應 204。
- 錯誤：404；409 `ConflictError`（對話有還沒結束的 Run）；409 `DelegationAlreadyActive`（對話有進行中的背景委派）。

### `GET /sessions/{id}/tools`

列出對話提供給模型的工具。後端用目前使用者的憑證，從對話開著的工具集列出工具。

- 回應 200：`{ items: ChatTool[], externalRuntime }`。當對話目前使用的模型啟用漸進式工具載入時，放入隨需目錄的工具會帶有 `onDemand: true`，且 `items` 包含內建工具 `load_tools`。
- 錯誤：404。

### `GET /sessions/{id}/async-tasks/{taskId}`

讀這個對話派出的一個長任務。

- 誰可以呼叫：擁有者、被分享的人。任務必須出現在呼叫者看得到的工具結果裡。
- 回應 200：`ChatAsyncTask`。任務還沒結束時，後端先用設定的狀態動作更新它，逾時依該來源的 `aiChat.asyncTasks.<id>.refresh.timeoutMs` 設定（預設 1500 毫秒）。狀態來源太慢或失敗時，回傳儲存的快照。
- 被分享的人：分享有 `upToSeq` 或 `outputsUpToSeq` 時，後端不更新，只回傳儲存的快照。
- 本文是動作回傳的資料，請當作不可信的資料處理。
- 有值時可出現：`note`、`reauthRequired`、`requestedBy`、`dispatchTrigger`（`user` 或 `model`）。
- 錯誤：
  - 404：任務不存在，或不是這個對話派出的。
  - 429 `AsyncTaskPollLimited`，`Retry-After: 60`：同一位使用者在一分鐘內讀同一個來源超過 `polling.maxPerMinute` 次。計數在每個後端各自保存。

### `POST /sessions/{id}/async-tasks`

從直接啟動表單派出一個長任務。沒有模型呼叫，也沒有核准提示。對話紀錄會留下一筆工具呼叫和擁有者自己的核准。

- 誰可以呼叫：擁有者。其他人得到 404。
- 標頭 `AI-Chat-IdP-Token`（可省略，最多 16384 字元）：這個請求的身份提供者 access token。權杖交換開啟時使用。不儲存。
- 請求本文：`sourceId`、`input`（物件）。`directStart.defaults` 淺層合併到 `input` 底下。
- 回應 201：`{ callId, runId, task?, error? }`。動作失敗或寫入配額用盡時，`error` 有值。
- 錯誤：
  - 400 `DirectStartRejected`：來源沒有直接啟動，或 `input` 不符合 schema。
  - 403 `DirectStartRejected`：工具政策是 `deny`。不會建立 Run。
  - 404：呼叫者不是擁有者。
  - 409：對話已有還沒結束的 Run。

### `POST /sessions/{id}/async-tasks/{taskId}/reauth`

交換一張新 ticket 並對 workflow 送 signal。交換失敗時不送 signal。

- 誰可以呼叫：啟動該任務的擁有者（`requestedBy`）。其他人得到 404。擁有者但不是啟動者得到 403 `NotTaskRequester`。
- 標頭 `AI-Chat-IdP-Token`，和直接啟動相同。
- 沒有請求本文。
- 回應 202：空物件。
- 錯誤：
  - 400 `AsyncTaskReauthFailed`：權杖交換沒開、沒送 token、任務無法接收 signal，或交換失敗。沒有送出 signal。
  - 403 `NotTaskRequester`：呼叫者是擁有者，但不是啟動者。
  - 404：任務不在這個對話，或呼叫者讀不到對話。
  - 502 `AsyncTaskReauthFailed`：交換成功後 signal 被拒絕。ticket 被丟棄。

## 分享與複製

### `GET /share-recipients`

搜尋可以把對話分享給哪些使用者和群組。前端不直接查 Catalog，搜尋和建立時的檢查用同一份 `aiChat.sharing.recipients`。

- 誰可以呼叫：任何登入者。回應只包含呼叫者在 Catalog 裡已經看得到的實體。
- 查詢參數 `q`：可省略的文字，最長 200 字元。更長是 400。空白的 `q` 列出最前面的實體，不會當成全文過濾送給 Catalog。`q` 比對 `metadata.name`、`metadata.title`、`spec.profile.displayName` 和 `spec.profile.email`。
- 用呼叫者自己的憑證查 Catalog。一次查詢涵蓋每一個設定的 kind，依 `metadata.name` 排序，最多讀 20 個 Catalog 實體。User 和 Group 以外的 kind，列出它的 `ownedBy` 關係指向的使用者或群組，每個擁有者一列。目標不存在、不是使用者或群組，或呼叫者看不到時，不列出。呼叫者自己不會出現。不回傳電子郵件。
- 回應 200：`ChatShareRecipientList`。每一項有 `subjectRef`（`user:` 或 `group:`，小寫）、`title` 和 `kind`。`title` 依序取 `spec.profile.displayName`、`metadata.title`、`metadata.name`。對象是從別的實體的擁有者找到時帶 `via`；分享不會存 `via`。Catalog 還有更多符合的結果時，`truncated` 是 true。
- 錯誤：`q` 超過 200 字元時 400。

### `GET /sessions/{id}/shares`

列出對話沒取消的分享，舊的在前。

- 回應 200：`ChatShareList`。
- 錯誤：404。

### `POST /sessions/{id}/shares`

把對話唯讀地分享給一位使用者、一個群組，或所有登入者。

- 請求本文：

| 欄位                      | 說明                                                                                                                                                                                      |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audience`                | `subject`（預設）或 `signed-in`。`subject` 指名一位使用者或一個群組。`signed-in` 是所有登入者                                                                                             |
| `subjectRef`              | `audience` 是 `subject` 時必填：`user:<namespace>/<name>` 或 `group:<namespace>/<name>`。不能是擁有者自己。`audience` 是 `signed-in` 時不得帶。兩者都沒帶是 400，不會變成分享給所有登入者 |
| `viaRef`                  | 可省略。呼叫者是從哪個實體找到對象，格式 `kind:namespace/name`。只用於檢查，然後丟棄，不儲存。`audience` 是 `signed-in` 時不得帶                                                          |
| `mode`                    | `snapshot`（預設）或 `live`                                                                                                                                                               |
| `includeToolOutputs`      | 快照是否包含工具輸出。預設包含                                                                                                                                                            |
| `includeLaterToolOutputs` | 即時分享是否包含分享之後的工具輸出。預設不包含                                                                                                                                            |
| `hours`                   | 即時分享的有效時數，1 到 100000，而且不超過 `aiChat.sharing.live.maxHours`。預設 `aiChat.sharing.live.defaultHours`                                                                       |

- 回應 201：`ChatShare`。一定有 `audience`。`audience` 是 `signed-in` 時沒有 `subjectRef`。回應不含 `viaRef`。
- 指名分享的對象在存下來之前，用呼叫者的憑證到 Catalog 再檢查一次。沒有 `viaRef` 時，`subjectRef` 必須存在，而且符合 `aiChat.sharing.recipients` 裡的 User 或 Group 那一項。有 `viaRef` 時，那個實體必須符合它的 kind 那一項，而且它的 `ownedBy` 指向 `subjectRef`；`subjectRef` 也必須存在。這時不再套用 Group 那一項自己的 `filter`。比對交給 Catalog。對象在建立時決定：之後實體換了擁有者，分享不跟著改。`audience: signed-in` 的分享不查 Catalog。Catalog 連不上時，指名分享不會建立。只有新建立的分享會檢查。讀取、Refresh 和停止已建立的分享都不查 Catalog。
- 錯誤：
  - 400 `InputError`：`audience` 是 `subject` 卻沒帶 `subjectRef`，或 `subjectRef`、`viaRef` 和 `audience: signed-in` 一起帶。
  - 400 `InvalidShare`：`subjectRef` 不是 `user:` 或 `group:`、是擁有者自己、欄位和模式不合，或對象不在 Catalog、或不被管理者允許。訊息不說後兩種是哪一種。
  - 400 `LiveSharingDisabled`：要建立即時分享，但管理者關閉了即時分享。
  - 400 `SignedInSharingDisabled`：要建立「所有登入者」的分享，但 `aiChat.sharing.signedInUsers.enabled` 是 false。
  - 404。

### `PATCH /sessions/{id}/shares/{shareId}`

改一個分享。本文至少要有一個欄位。

- 請求本文：
  - `refresh: true`：把快照移到現在。只用於快照。
  - `includeToolOutputs`：`false` 隱藏每個工具輸出；`true` 顯示快照的每個輸出，或即時分享到現在為止的輸出。
  - `includeLaterToolOutputs`：即時分享之後的輸出要不要顯示。
  - `hours`：即時分享從現在起的新有效時數。
- 回應 200：改過的 `ChatShare`。
- 錯誤：400；404 `ShareNotFound`（分享已取消或不存在）。

### `DELETE /sessions/{id}/shares/{shareId}`

取消一個分享。被分享的人從下一個請求起讀不到對話。

- 回應 204。
- 錯誤：404 `ShareNotFound`。

### `POST /sessions/{id}/fork`

把讀得到的對話複製成呼叫者擁有的新對話。

- 誰可以呼叫：擁有者、被分享的人。
- 請求內文（選填）：`{ upToSeq? }`。提供 `upToSeq`（正整數 `>= 1`）時，只複製呼叫者看得到且 `seq <= upToSeq` 的紀錄；省略或傳 `{}` 時複製整條可見對話。
- 只複製呼叫者看得到的 `user_message`、`agent_message`、`plan_update` 紀錄（有 `upToSeq` 時限於該序號以內）。
- 不複製工具呼叫、工具輸出、核准、摘要、推理、註記、佇列和分享。
- 複製的使用者訊息引用的圖片，複製成呼叫者擁有的新圖片。
- 新對話只保留呼叫者能用的工具集。一個都沒有時，用呼叫者能用的預設工具集。
- 回應 201：新的 `ChatSession`。
- 錯誤：400（`upToSeq` 不是正整數）、404。

## 過期對話

過期對話是保存期限到了、從資料庫移到物件儲存的對話。設定見[設定參考](configuration.md)的 `aiChat.retention`。

### `GET /expired-sessions`

列出自己的過期對話，最近移除的在前。

- 查詢參數：`limit`、`cursor`，見[分頁](#分頁)。
- 回應 200：`{ enabled, items: ChatExpiredSessionSummary[], nextCursor? }`。`aiChat.retention.expired.store` 是 `none` 時，`enabled` 是 `false`，`items` 是空的。
- 錯誤：400。

### `GET /expired-sessions/{id}`

從物件儲存讀一個自己的過期對話。

- 回應 200：`ChatExpiredSession`。
- 錯誤：404 `ExpiredSessionNotFound`。下列情況都回這個錯誤：
  - 沒有這個 id。
  - 是別的使用者的。對話過期前的被分享的人也一樣。
  - 物件已不在儲存裡。
  - 後端不保存過期對話。

### `POST /expired-sessions/{id}/fork`

把自己的過期對話複製成新對話。

- 複製 `user_message`、`agent_message`、`plan_update` 紀錄，和擁有者用 `POST /sessions/{id}/fork` 相同。
- 不複製圖片，因為後端不保存圖片的位元組。
- 過期對話不變。
- 回應 201：新的 `ChatSession`。
- 錯誤：404 `ExpiredSessionNotFound`，情況同 `GET /expired-sessions/{id}`。

## 工具集和輸入設定

### `GET /background-tasks`

列出呼叫者在所有對話的背景工作：待確認的計畫、委派和長任務。

- 誰可以呼叫：登入的使用者。只列出呼叫者擁有且可讀的對話；分享給他的對話一律不列。
- 查詢參數：`status`（預設 `all`，可為 `pending_confirm`、`running`、`waiting_approval`、`completed`、`failed`、`stopped`）和 `limit`（1 到 100，預設 50）。
- 回應 200：`{ counts, items }`。`counts` 有 `pendingConfirm`、`running`、`waitingApproval`、`totalAttention`，不受 `status` 影響。每筆有 `kind`（`delegation_draft`、`delegation` 或 `async_task`）和對應的 `draft`、`delegation` 或 `asyncTask`。等核准的排最前，接著是待確認、進行中，其餘在後，各組依最後變動時間排序。
- 進行中委派的狀態向 workflow 讀取，一次最多 4 個。長任務的狀態是後端最後一次讀到的值；`GET /sessions/{id}/async-tasks/{taskId}` 會重新讀取。
- 每筆的操作都走它所屬對話的路由。
- 文字內容是不可信的資料。
- 錯誤：`status` 或 `limit` 不合規定時回 400 `InputError`。

### `GET /toolsets`

列出管理者定義、而且使用者可以用的工具集。

- 回應 200：`{ items: ChatToolset[] }`。`default` 表示新對話是否預設開啟這個工具集。
- `ai-chat.toolset.use` 不允許的工具集不列出。

### `GET /input-config`

讀一則訊息可以帶什麼。用戶端上傳圖片前，用它檢查圖片。

- 回應 200：`ChatInputConfig`。內容包含圖片的上限、模型是否讀圖片、插入訊息和佇列的上限、引用的上限、選填的快捷提問 `quickPrompts`、上下文預算 `context.tokenBudget`（`aiChat.context.tokenBudget`）、目前頁面快照設定 `pageSnapshot`（`aiChat.input.pageSnapshot`）、生效中的 `pageContext.routes`（`aiChat.pageContext.routes` 與內建 Catalog、TechDocs 規則合併後的路由清單）、去敏的模型可用清單（`models`、`agentModels`、`defaultAgentId`，絕不含 `apiKey`、`baseUrl` 或供應商私有設定），以及 `sharing.signedInUsers`（`aiChat.sharing.signedInUsers.enabled`）。沒有 `sharing` 時，把每個分享選項都當成關閉。
- 錯誤：只有共通的 401、403。

## 圖片

### `POST /sessions/{id}/attachments`

上傳一張圖片到對話。

- 請求：
  - 本文是圖片的位元組，不是 multipart 表單。
  - `Content-Type` 是 `image/png`、`image/jpeg`、`image/webp` 或 `image/gif`。
  - 查詢參數 `name`：檔名，1 到 1000 字元。
- 後端先檢查擁有者和類型，再讀本文。
- 沒有訊息使用的圖片，24 小時後刪除。
- 回應 201：`ChatAttachment`。
- 錯誤：

| 狀態 | `error.name`                | 原因                                                                                                                               |
| ---- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 400  | `InvalidAttachment`         | 本文是空的、檔頭和類型不合，或 `name` 是空的                                                                                       |
| 400  | `ImagesNotSupported`        | `aiChat.llm.images` 不是 `true`，或 Agent 的外部執行環境不支援圖片                                                                 |
| 404  | `NotFoundError`             | 對話不是呼叫者的                                                                                                                   |
| 409  | `TooManyPendingAttachments` | 對話已有 `aiChat.input.images.maxPendingPerSession` 張還沒用的圖片                                                                 |
| 413  | `AttachmentTooLarge`        | `Content-Length` 超過 `aiChat.input.images.maxBytes`（不讀本文），或沒有 `Content-Length` 的本文讀到超過上限（停止讀取並關閉連線） |
| 415  | `UnsupportedAttachmentType` | 其他類型，包含 SVG                                                                                                                 |

### `GET /sessions/{id}/attachments/{attachmentId}`

讀對話的一張圖片。

- 誰可以呼叫：擁有者；被分享的人只能讀分享範圍內訊息的圖片。
- 回應 200：圖片的位元組，類型是上傳時的類型。回應標頭：
  - `X-Content-Type-Options: nosniff`
  - `Content-Disposition: inline`
  - `Content-Security-Policy: default-src 'none'; sandbox`
  - `Cache-Control: private, no-cache`
  - `ETag`：位元組的 SHA-256，加引號。
- 回應 304：請求的 `If-None-Match` 等於 `ETag`，而且圖片還在。後端每次都先檢查權限。
- 錯誤：404。下列情況都回 404：別的使用者、分享範圍外的訊息的圖片、沒有訊息使用的圖片（對被分享的人）、別的對話的圖片、已刪除的圖片。

### `DELETE /sessions/{id}/attachments/{attachmentId}`

刪除一張還沒用的圖片，空出一個名額。

- 回應 204。
- 錯誤：404（對話或圖片不存在，或屬於別人）；409 `AttachmentInUse`（圖片已在訊息或佇列訊息裡）。

## Run

### `POST /sessions/{id}/runs`

送一則訊息，開始一個 Run，回傳串流。

- 請求本文：見[訊息本文](#訊息本文)。這個路由另外接受：

| 欄位              | 說明                                                                         |
| ----------------- | ---------------------------------------------------------------------------- |
| `modelId`         | 選填，Agent 允許的模型 id，只用於這次 Run。省略時用對話選用的模型            |
| `reasoningEffort` | 選填，`low`、`medium` 或 `high`，只用於這次 Run。不接受 `null`               |
| `language`        | 選填，app 的語言，例如 `zh-TW`（最多 64 個字元）。後端存在對話上，用它寫通知 |

- 回應 200：串流。見[串流回應](#串流回應)。
- 被拒絕的訊息不儲存。
- 錯誤：

| 狀態 | `error.name`                 | 原因                                                                   |
| ---- | ---------------------------- | ---------------------------------------------------------------------- |
| 400  | `InputError`                 | 本文不符合規則，或沒有文字也沒有圖片                                   |
| 400  | `AttachmentNotFound`         | `attachmentIds` 的圖片不存在，或不在這個對話                           |
| 400  | `TooManyAttachments`         | 圖片超過 `aiChat.input.images.maxPerMessage`                           |
| 400  | `ImagesNotSupported`         | 帶了圖片，但 `aiChat.llm.images` 不是 `true`，或外部執行環境不支援圖片 |
| 400  | `TooManyImageBytes`          | 圖片的總位元組超過 `aiChat.input.images.maxBytesPerInput`              |
| 400  | `TooManyReferences`          | 引用超過 `aiChat.input.references.maxPerMessage`                       |
| 400  | `ModelNotAllowed`            | `modelId` 或對話選用的模型不允許給這個 Agent                           |
| 400  | `ReasoningNotSupported`      | 這次 Run 的模型不支援該推理強度                                        |
| 400  | `ModelSelectionNotSupported` | 對話的 Agent 使用外部執行環境，不接受模型或推理強度設定                |
| 404  | `NotFoundError`              | 對話不是呼叫者的                                                       |
| 409  | `ConflictError`              | 對話有還沒結束的 Run，包含等待核准的 Run                               |
| 429  | `TooManyActiveRuns`          | 使用者在其他對話已有 `aiChat.runsPerUser` 個執行中的 Run               |
| 503  | `BackendBusy`                | 這個後端已到 `aiChat.concurrentRunsLimit`。`Retry-After: 3`            |
| 503  | `ServiceUnavailableError`    | 後端正在關閉。`Retry-After: 1`                                         |

### `POST /sessions/{id}/runs/{runId}/messages`

在執行中的 Run 插入一則訊息。模型在下一次呼叫讀到它。不開始新的 Run，也不開串流。

- 請求本文：見[訊息本文](#訊息本文)。
- 回應 201：寫進紀錄的 `UserMessageItem`，`delivery` 是 `inserted`。
- 結果只有兩種：訊息寫入，或回錯誤、什麼都不寫。
- 錯誤：
  - 400：同 `POST /sessions/{id}/runs` 的 400。`TooManyImageBytes` 算的是這個 Run 所有訊息的圖片加上這一則。
  - 404。
  - 409 `RunNotRunning`：Run 在等待核准、已經結束、不是這個對話的 Run，或沒有有效的租約。
  - 409 `InsertLimitReached`：Run 已收到 `aiChat.input.insert.maxPerRun` 則插入訊息。
  - 409 `InsertNotSupported`：對話的 Agent 用外部執行環境，而且執行環境不支援插入訊息。

### `GET /sessions/{id}/runs/{runId}/model-inputs`

讀一個 Run 每個 Step 給模型的輸入。

- 誰可以呼叫：只有擁有者。被分享的人和別的使用者收到 404。
- 回應 200：`ChatModelInputList`，依 Step 的順序。
- 每個 Step 由紀錄和呼叫模型前存的資料重建。開始保存這些資料之前的 Run，沒有對應的 Step。
- 回應不包含 Agent 的系統提示，只包含它的長度。
- 錯誤：404（也包含別的對話的 Run）。

### `POST /sessions/{id}/runs/{runId}/retry`

開一個新的 Run，用同一個問題和已經查到的工具結果請模型重新回答，不重跑已經做完的工具。只有擁有者能用，沒有請求本文。

- 回應：`200` `text/event-stream`（格式和 `POST /sessions/{id}/runs` 相同）。
- 模型和推理強度沿用上一個 Run 記錄的值（不看對話選單）。
- 錯誤：
  - 400 `RetryNotSupported`：對話的 Agent 使用外部執行環境（A2A、Dify、workflow）。
  - 400 `ModelNotAllowed`：上一個 Run 用的模型已不再允許給這個 Agent。
  - 404：找不到對話或 Run，或呼叫者不是擁有者（包含被分享的人）。
  - 409 `RunAlreadyActive`：對話還有 Run 正在進行。
  - 409 `RunNotLast`：`{runId}` 不是對話的最後一個 Run。
  - 429 `TooManyActiveRuns`：擁有者達到 `aiChat.runsPerUser` 上限。
  - 503 `BackendBusy` / `ServiceUnavailableError`：後端達到 `aiChat.concurrentRunsLimit` 或正在關機。

### `POST /sessions/{id}/runs/{runId}/cancel`

要求 Run 停止。後端立刻回應。Run 在下一個 Step 停止，已儲存的結果保留。

- 誰可以呼叫：讀得到對話、而且通過 `ai-chat.run.cancel` 的人。權限框架關閉時只有擁有者。
- 回應 202：`{}`。
- 錯誤：
  - 404：讀不到對話、不能停止 Run，或 Run 不是這個對話的。
  - 409 `ConflictError`：Run 已經結束。

## 核准

### `POST /sessions/{id}/tool-calls/{callId}/decision`

核准或拒絕一個等待中的工具呼叫。這是最後一個等待的呼叫時，繼續 Run。

- 誰可以呼叫：只有擁有者。別人收到 404。
- 請求本文：`approved`（必填，boolean）、`page`（可省略；核准 `read_current_page` 時附帶即時重新擷取的頁面上下文，後端會清洗並綁定至該 `callId`，且不會出現在 `ApprovalItem` 回應中）。
- 後端立刻儲存決定。動作用儲存的輸入和這個請求的憑證執行。
- 回應 200，兩種形式：
  - JSON `{ approved }`：Run 還有其他等待的呼叫，或另一個請求已經繼續 Run。
  - 串流：這是最後一個決定，而且這個請求繼續了 Run。串流的第一個 chunk 是 `tool-approval-response`。
- 已經有決定的呼叫保留原本的決定。回應寫出那個決定。
- 錯誤：
  - 404：呼叫不存在。
  - 409 `ConflictError`：呼叫不在等待，或 Run 不在等待核准。
  - 503 `BackendBusy`（`Retry-After: 3`）、503 `ServiceUnavailableError`（`Retry-After: 1`）。決定已經儲存。對任何後端再送同一個請求，就會繼續 Run。

### `POST /sessions/{id}/resume`

繼續一個每個呼叫都有決定、但還沒繼續的 Run（對話的 `resumable` 是 `true`）。不需要決定。

- 請求本文：`page`（可省略）。
- 回應 200：串流。
- 回應 204：沒有東西可以繼續。例如沒有 Run、還有等待的呼叫，或另一個請求先繼續了。
- 錯誤：400、404、503 `BackendBusy`（`Retry-After: 3`）、503 `ServiceUnavailableError`（`Retry-After: 1`）。

## 佇列

佇列裡的訊息在 Run 正常結束後送出。正常結束是指模型回答完、沒有被上限停下，而且使用者的憑證還夠下一個 Run 用。這時佇列的第一則訊息開始新的 Run。

### `GET /sessions/{id}/queue`

讀對話的佇列。

- 誰可以呼叫：只有擁有者。
- 回應 200：`ChatQueue`。訊息依送出的順序。`paused` 是 `true` 表示對話沒有還沒結束的 Run，但佇列不是空的。
- 錯誤：404。

### `POST /sessions/{id}/queue`

把一則訊息排入佇列，等 Run 結束後送出。

- 請求本文：見[訊息本文](#訊息本文)。
- 回應 201：`ChatQueuedMessage`。
- 錯誤：
  - 400：本文或圖片、引用的錯誤，同 `POST /sessions/{id}/runs`。
  - 404。
  - 409 `NoActiveRun`：對話沒有還沒結束的 Run。請直接送訊息。
  - 409 `QueueFull`：佇列已有 `aiChat.input.queue.maxMessages` 則訊息。

### `PUT /sessions/{id}/queue/order`

設定佇列的順序。

- 請求本文：`ids`，最多 100 個。必須剛好是佇列現在的所有 id。
- 回應 200：新順序的 `ChatQueue`。
- 錯誤：400、404、409 `QueueChanged`（另一個分頁增刪了訊息，或訊息已送出。請重讀佇列）。

### `POST /sessions/{id}/queue/resume`

立刻送出暫停的佇列的第一則訊息，回傳它的 Run 的串流。

- Run 用這個請求的憑證。後端不檢查憑證的剩餘時間。
- 回應 200：串流。
- 回應 204：佇列是空的，或對話有還沒結束的 Run。
- 錯誤：404、429 `TooManyActiveRuns`、503 `BackendBusy`（`Retry-After: 3`）、503 `ServiceUnavailableError`（`Retry-After: 1`）。回錯誤時佇列不變。

### `PATCH /sessions/{id}/queue/{queuedId}`

改一則佇列訊息。只改本文裡有的欄位。

- 請求本文：`text`（1 到 8000 字元）、`attachmentIds`、`page`（`null` 移除頁面）、`references`。至少一個欄位。
- 回應 200：改過的 `ChatQueuedMessage`。
- 錯誤：
  - 400 `EmptyMessage`：改完後沒有文字也沒有圖片。
  - 400：其他本文、圖片、引用的錯誤。
  - 404 `QueuedMessageNotFound`：訊息已刪除或已送出。

### `DELETE /sessions/{id}/queue/{queuedId}`

移除一則佇列訊息。

- 回應 204。
- 錯誤：404 `QueuedMessageNotFound`。

### `POST /sessions/{id}/queue/{queuedId}/send-now`

用和取消路由相同的方式中斷進行中的 Run，再把這則佇列訊息送出成新的 Run，回傳它的串流。沒有進行中的 Run（佇列暫停）時，直接啟動。

- 誰可以呼叫：擁有者；有進行中的 Run 時，還要通過 `ai-chat.run.cancel`。
- 後端先檢查訊息，再中斷。其他佇列訊息的順序不變。
- Run 用這個請求的憑證。
- 回應 200：串流。
- 錯誤：400 `ImagesNotSupported`、404（`QueuedMessageNotFound`：訊息已移除或已送出）、409 `RunStillStopping`（Run 在 5 秒內沒有停下）、429 `TooManyActiveRuns`、503 `BackendBusy`（`Retry-After: 3`）。沒有 Run 用它啟動時，訊息仍留在佇列。

### `POST /sessions/{id}/queue/{queuedId}/insert`

把一則佇列訊息移進執行中的 Run，變成插入訊息。聊天頁的 **Send now** 不再用這個路由；它保留給其他用戶端。

- 請求本文：`runId`（必填，1 到 255 字元）。
- 後端在一個交易裡移除佇列訊息、把它寫成 `delivery: inserted` 的 `user_message`、把它的圖片標成已用。
- 結果只有兩種：訊息插入，或佇列不變、回錯誤。
- 插入的是訊息現在的內容。其他佇列訊息的順序和佇列的暫停狀態不變。
- 回應 201：寫入的 `UserMessageItem`。
- 錯誤：
  - 400 `TooManyImageBytes`：圖片超過 `aiChat.input.images.maxBytesPerInput`。
  - 404 `QueuedMessageNotFound`：訊息已移除或已送出。
  - 409 `RunNotRunning`：Run 在等待核准、已經結束、是別的 Run，或沒有有效的租約。後端先檢查指定的 Run，所以這則訊息已被指定的 Run 結束後開始的新 Run 取走時，也回這個錯誤。
  - 409 `InsertLimitReached`：Run 已到 `aiChat.input.insert.maxPerRun`。
  - 409 `InsertNotSupported`：Agent 的外部執行環境不支援插入訊息。

## 跟隨

### `GET /sessions/{id}/stream`

加入進行中的 Run。

- 誰可以呼叫：擁有者、被分享的人。
- 查詢參數：`afterSeq` 省略序號到它為止的紀錄。給不用 AI SDK 的用戶端用。
- 回應 200：串流。開頭是 `start`（和 Run 相同的訊息 id）、`data-run`，再從 Run 的第一筆紀錄開始送。Run 結束時串流結束。
  - 在執行 Run 的後端上：已寫出的文字用 `text-start` 送出，之後送 delta。
  - 在別的後端上：每一筆完成的紀錄大約每秒送一次，一筆是一整段文字，沒有 delta。Run 離開 `running` 時串流結束。
- 回應 204：Run 在等待核准、已經結束，或沒有 Run。
- 被分享的人：
  - 只能跟隨沒到期的即時分享。快照回 204。
  - 紀錄大約每秒送一次，套用分享的規則。
  - Run 停下等待核准時，不送要核准的呼叫。
  - 分享取消或到期時，串流結束。
- 錯誤：400（`afterSeq` 不符合規則）、404。

## 委派

委派路由起草執行計畫、開始 OAuth 2.0 Authorization Code + PKCE、拒絕草稿，以及對已經啟動的委派工作流送出核准、補充訊息和停止。這些路由都不帶 `Retry-After`。

委派停用時，這些路由回 404 `DelegationDisabled`。`aiChat.delegation.enabled` 不是 true 時，委派是停用的。設成 true 仍會停用的情況有三種：沒有註冊 `DelegationWorkflowClient`、Backstage 開啟了 DCR／CIMD OIDC 端點而 `auth.omitIdentityTokenOwnershipClaim` 不是 `false`（設成 `false` 兩者就能並用，代價是群組多的使用者登入權杖會變大），或 `aiChat.delegation.offlineAuth.enabled` 不是 true。這三種情況後端只寫一則警告。被分享的人不在上面 6 條路由裡，這些路由對被分享的人回 404。

帶有 `delegated: true` 的憑證不能起草、授權、確認、拒絕、核准步驟、補訊息或停止。那些路由回 403 `DelegatedApprovalForbidden`。列出草稿和列出委派不先做這項檢查。

### `POST /sessions/{id}/delegations/draft`

用這個對話裡擁有者自己寫下的最新一則使用者訊息起草執行計畫。fork 複製進來的訊息不算。

- 誰可以呼叫：擁有者。
- 請求本文：沒有。
- 回應 201：`{ mode, plan, draft?, autoApproveSkippedReasons?, authorizationUrl? }`。
  - `mode` 是 `awaiting_confirm` 時，回應帶 `draft` 和 `autoApproveSkippedReasons`。擁有者要再呼叫 authorize。
  - `mode` 是 `auto_approved` 時，草稿已通過五條件自動核准，回應帶 `authorizationUrl`。工作流要等 OAuth 回呼完成才啟動。
- 錯誤：
  - 400 `DelegationDraftUserMessageMissing`：對話沒有自己的使用者訊息。
  - 400 `DelegationDraftInformationMissing`：計畫還缺使用者沒給的資訊。
  - 400 `DelegationDraftInputInvalid`：某個工作流步驟的輸入不符合該工作流的契約。
  - 400 `DelegationEntityDenied`：步驟指向的 Catalog 實體被 `aiChat.delegation.denyEntities` 封鎖。
  - 403 `DelegatedApprovalForbidden`。
  - 404 `DelegationDisabled`，或對話不存在、呼叫者不是擁有者。
  - 502 `DelegationDraftFormatInvalid`：起草模型沒有回傳有效的執行計畫 JSON 物件。
  - 502 `DelegationDraftEmptySteps`：起草的執行計畫經清理後沒有任何有效步驟。
  - 504 `DelegationDraftTimeout`：起草模型呼叫超過設定的逾時上限。
- 權限：詢問 `ai-chat.session.read`。沒通過時回 404。決定計畫能不能自動核准時，也詢問 `ai-chat.delegation.auto-approve`。

### `GET /sessions/{id}/delegations/drafts`

列出這個對話裡、屬於擁有者、還沒過期、而且還在等待確認的草稿。

- 誰可以呼叫：擁有者。
- 回應 200：`{ items: DelegationDraft[] }`。
- 錯誤：404 `DelegationDisabled`，或對話不存在、呼叫者不是擁有者。
- 權限：詢問 `ai-chat.session.read`。沒通過時回 404。

### `POST /sessions/{id}/delegations/drafts/{draftId}/authorize`

為還在等待確認的草稿建立一次性的 PKCE `state`，並回身分提供者的授權網址。讀取步驟用 read／deliver scope；計畫含寫入步驟時才加上 write scope。

- 誰可以呼叫：擁有者。
- 請求本文可省略。有本文時：

| 欄位            | 型別   | 限制                                                                                               |
| --------------- | ------ | -------------------------------------------------------------------------------------------------- |
| `redirectAfter` | string | 可省略。1 到 512 字元，不能有 NUL。只有以單一 `/` 開頭、而且沒有換行的路徑會被保留，其他值會被忽略 |

- 回應 200：`{ authorizationUrl, state }`。
- 錯誤：
  - 400 `InputError`：本文不符合規則。
  - 403 `DelegatedApprovalForbidden`。
  - 404 `DelegationDraftNotFound`：沒有這個草稿，或草稿不屬於這個對話的擁有者。
  - 404 `DelegationDisabled`，或對話不存在、呼叫者不是擁有者。
  - 400 `DelegationEntityDenied`：步驟指向的 Catalog 實體被 `aiChat.delegation.denyEntities` 封鎖。
  - 400 `DelegationWorkflowError`：找不到或讀不到工作流步驟的目標，或目標不是可用的 `TemporalWorkflow`。
  - 409 `DelegationDraftConflict`：草稿已不是 `awaiting_confirm`，或已過期。
- 權限：詢問 `ai-chat.session.read`。沒通過時回 404。

### `GET /delegations/oauth/callback`

完成 Authorization Code + PKCE 回呼。這條路由不經過使用者憑證檢查。後端用掉一次性的 `state`，用授權碼交換離線 refresh token，把 `{ refreshToken }` 密封成綁定工作流 id 與擁有者的 compact JWE，啟動外部委派工作流，再把瀏覽器導回對話。

- 誰可以呼叫：身分提供者導回的瀏覽器。不需要 Backstage 使用者 token。
- 查詢參數：`state`、`code`、`error`，都可省略。
- 回應 302：導回發起這次授權的對話。`state` 有效而且身分提供者帶了 `error` 時，導向網址帶 `delegationAuthError`（最多 64 字元），狀態碼仍是 302。
- 錯誤：
  - 400 `DelegationOAuthStateInvalid`：沒有 `state`、`state` 已用過或過期、沒有 `code`、在身分提供者登入的人不是擁有者，或離線授權未啟用。
  - 404 `DelegationDisabled`。
  - 409 `DelegationDraftConflict`：草稿已不能確認。
  - 502 `DelegationWorkflowError`：交換 token 失敗，或身分提供者沒有發離線 refresh token。
- 這條路由不詢問 `ai-chat.session.read`。`state` 在建立時已綁定擁有者。

### `POST /sessions/{id}/delegations/drafts/{draftId}/confirm`

直接確認已停用。OpenAPI 把這條路由標成 deprecated。擁有者必須改走 authorize 和 OAuth 回呼。

- 誰可以呼叫：擁有者。
- 請求本文：沒有。
- 沒有成功狀態。OpenAPI 的 200 不會被回傳。
- 錯誤：
  - 400 `DelegationIdpTokenRequired`：對話存在而且呼叫者是擁有者時一律回這個錯誤。
  - 403 `DelegatedApprovalForbidden`：委派憑證在擁有者檢查之前就被拒絕。
  - 404 `DelegationDisabled`，或對話不存在、呼叫者不是擁有者。
- 權限：詢問 `ai-chat.session.read`。沒通過時回 404。

### `POST /sessions/{id}/delegations/drafts/{draftId}/reject`

拒絕還在等待確認的草稿。拒絕後不能再確認，也不會啟動工作流。

- 誰可以呼叫：擁有者。
- 請求本文：沒有。
- 回應 204：沒有本文。
- 錯誤：
  - 403 `DelegatedApprovalForbidden`。
  - 404 `DelegationDraftNotFound`。
  - 404 `DelegationDisabled`，或對話不存在、呼叫者不是擁有者。
  - 409 `DelegationDraftConflict`：草稿已不是等待確認。
- 權限：詢問 `ai-chat.session.read`。沒通過時回 404。

### `GET /sessions/{id}/delegations`

列出這個對話的委派。進行中或還沒交付報告的工作流會查一次即時狀態。這條路由不補送報告；補送發生在擁有者讀取對話時。

- 誰可以呼叫：擁有者。
- 回應 200：`{ items: ChatDelegationSummary[] }`。
- 錯誤：404 `DelegationDisabled`，或對話不存在、呼叫者不是擁有者。OpenAPI 沒有為這條路由列出 403。
- 權限：詢問 `ai-chat.session.read`。沒通過時回 404。

### `POST /sessions/{id}/delegations/{delegationId}/approve-step`

對正在等待擁有者決定的步驟送出 `approveStep` Update。

- 誰可以呼叫：擁有者。
- 請求本文：

| 欄位       | 型別   | 限制                                   |
| ---------- | ------ | -------------------------------------- |
| `stepId`   | string | 必填。1 到 255 字元                    |
| `decision` | string | 必填。`approve` 或 `reject`            |
| `reason`   | string | 可省略。最長 1000 字元，前後空白會去掉 |

- 回應 200：`{ accepted: true, stepId, decision }`。
- 錯誤：
  - 400 `InputError`：本文不符合規則。
  - 403 `DelegatedApprovalForbidden`。
  - 404 `DelegationNotFound`：沒有這個委派，或它不屬於這個對話的擁有者。
  - 404 `DelegationDisabled`，或對話不存在、呼叫者不是擁有者。
  - 409 `DelegationWorkflowError`：工作流拒絕這次 Update。
- 權限：詢問 `ai-chat.session.read`。沒通過時回 404。

### `POST /sessions/{id}/delegations/{delegationId}/messages`

對執行中的委派工作流送出 `appendMessage` Update。

- 誰可以呼叫：擁有者。
- 請求本文：

| 欄位      | 型別   | 限制                                 |
| --------- | ------ | ------------------------------------ |
| `message` | string | 必填。1 到 4000 字元，前後空白會去掉 |

- 回應 200：`{ accepted: true, totalMessages }`。`totalMessages` 至少是 1。
- 錯誤：
  - 400 `InputError`：本文不符合規則。
  - 403 `DelegatedApprovalForbidden`。
  - 404 `DelegationNotFound`。
  - 404 `DelegationDisabled`，或對話不存在、呼叫者不是擁有者。
  - 409 `DelegationWorkflowError`：工作流拒絕這次 Update。
- 權限：詢問 `ai-chat.session.read`。沒通過時回 404。

### `POST /sessions/{id}/delegations/{delegationId}/stop`

對執行中或等待中的委派工作流送出 `stopDelegation` Update，並回更新後的摘要。

- 誰可以呼叫：擁有者。
- 請求本文可省略。有本文時：

| 欄位     | 型別   | 限制                                   |
| -------- | ------ | -------------------------------------- |
| `reason` | string | 可省略。最長 1000 字元，前後空白會去掉 |

- 回應 200：`{ delegation: ChatDelegationSummary }`。
- 錯誤：
  - 400 `InputError`：本文不符合規則。
  - 403 `DelegatedApprovalForbidden`。
  - 404 `DelegationNotFound`。
  - 404 `DelegationDisabled`，或對話不存在、呼叫者不是擁有者。
  - 409 `DelegationWorkflowError`：工作流拒絕這次 Update。
- 權限：詢問 `ai-chat.session.read`。沒通過時回 404。

## MCP OAuth

### `GET /mcp/servers`

列出已設定 `auth.mode: oauth` 的 MCP server 及目前登入使用者的個人連線狀態。絕不回傳密鑰、token 或內部 server 網址。

- 誰可以呼叫：任何已登入使用者。
- 回應 200：`{ servers: Array<{ id, prefix, status, expiresAt?, updatedAt? }> }`，`status` 為 `connected`、`disconnected` 或 `reauth_required`。未設定任何 OAuth MCP server 時回傳 `{ servers: [] }`。
- 錯誤：401 `AuthenticationError`、403 `NotAllowedError`。

### `POST /mcp/servers/{serverId}/oauth/start`

為單一使用者與 MCP server 啟動 OAuth 2.1 Authorization Code + PKCE 授權流程。執行探索或套用靜態端點覆寫、驗證 `expectedIssuer` 與 SSRF 防護、儲存單次 256-bit `state`、設定 Backstage 使用者 cookie，並回傳授權網址。這個請求要帶 cookie（`credentials: 'include'`），因為回呼需要它。

- 誰可以呼叫：任何已登入使用者。
- 請求本文可省略。有本文時：

| 欄位            | 型別   | 限制                              |
| --------------- | ------ | --------------------------------- |
| `redirectAfter` | string | 可省略。1 到 512 字元，不得含 NUL |

- 回應 200：`{ authorizationUrl: string }`。
- 錯誤：
  - 400 `InputError`：本文不符合規則。
  - 401 `AuthenticationError`、403 `NotAllowedError`。
  - 404 `NotFoundError`：`serverId` 不存在或未設定 `auth.mode: oauth`。

### `GET /mcp/oauth/callback`

完成 MCP OAuth 2.1 Authorization Code + PKCE 回呼。原子消耗單次 `state`、確認使用者 cookie 屬於發起流程的使用者、驗證 RFC 9207 `iss` 與 `expectedIssuer`、交換授權碼並將加密後的 token 綁定 `(user_ref, server_id, issuer)` 寫入資料庫、關閉該使用者的舊連線，然後以 302 導回前端。

- 誰可以呼叫：發起流程的使用者的瀏覽器。不需要 Backstage 使用者 token，但需要開始授權時設定的使用者 cookie。
- 查詢參數：`state`、`code`、`iss`、`error`（皆為選填）。
- 回應 302：導回 `redirectAfter`（或 `/`），若有設定 `aiChat.mcp.oauth.frontendReturnBaseUrl` 則加上前綴。驗證或換票失敗時附加 `?mcpAuthError=<code>`（如 `invalid_state`、`user_mismatch`、`issuer_mismatch`、`issuer_missing`、`missing_code`、`token_exchange_failed`）。
- 錯誤：未啟用 MCP OAuth 時回 404 `NotFoundError`。

### `DELETE /mcp/servers/{serverId}/oauth`

中斷目前使用者與指定 OAuth MCP server 的個人連線：若授權伺服器提供撤銷端點則盡力呼叫 RFC 7009 撤銷、刪除資料庫內的 token，並透過 `closeForUser` 關閉該使用者的連線池連線。

- 誰可以呼叫：任何已登入使用者。
- 回應 204：沒有本文。
- 錯誤：
  - 401 `AuthenticationError`、403 `NotAllowedError`。
  - 404 `NotFoundError`：`serverId` 不存在或未設定 `auth.mode: oauth`。

## A2A OAuth（`module-a2a`，選裝模組）

當安裝 `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a` 且設定 `aiChat.a2a.oauth.encryptionKey` 時，會掛載於 `/api/ai-chat` 底下。

### `GET /a2a/targets`

列出已設定 `auth.type: oauth2-user` 的 A2A 目標及目前登入使用者的個人連線狀態。絕不回傳密鑰、token 或內部目標網址。

- 誰可以呼叫：任何已登入使用者。
- 回應 200：`{ targets: Array<{ id, status, expiresAt?, updatedAt? }> }`，`status` 為 `connected`、`disconnected` 或 `reauth_required`。
- 錯誤：401 `AuthenticationError`、403 `NotAllowedError`。

### `POST /a2a/targets/{targetId}/oauth/start`

為單一使用者與 A2A 目標啟動 OAuth 2.1 Authorization Code + PKCE 授權流程。從 Agent Card `securitySchemes.oauth2SecurityScheme`／`oauth2MetadataUrl` 探索（或套用靜態端點覆寫）、驗證 `expectedIssuer` 與 SSRF 防護、儲存單次 256-bit `state`（可選填綁定 `externalTaskId`），並回傳授權網址。

- 誰可以呼叫：任何已登入使用者。
- 請求本文可省略。有本文時：

| 欄位             | 型別   | 限制                              |
| ---------------- | ------ | --------------------------------- |
| `redirectAfter`  | string | 可省略。1 到 512 字元，不得含 NUL |
| `externalTaskId` | string | 可省略。1 到 256 字元，不得含 NUL |

- 回應 200：`{ authorizationUrl: string }`。
- 錯誤：400 `InputError`、401 `AuthenticationError`、403 `NotAllowedError`、404 `NotFoundError`。

### `GET /a2a/oauth/callback`

完成 A2A OAuth 2.1 Authorization Code + PKCE 回呼。原子消耗單次 `state`、確認使用者 cookie 屬於發起流程的使用者、驗證 RFC 9207 `iss` 與 `expectedIssuer`、交換授權碼並將加密後的 token 綁定 `(user_ref, target_id, issuer)` 寫入資料庫，然後以 302 導回前端。

- 誰可以呼叫：發起流程的使用者的瀏覽器。不需要 Backstage 使用者 token，但需要開始授權時設定的使用者 cookie。
- 查詢參數：`state`、`code`、`iss`、`error`（皆為選填）。
- 回應 302：導回 `redirectAfter`（或 `/`），若有設定 `aiChat.a2a.oauth.frontendReturnBaseUrl` 則加上前綴。成功時附加 `?a2aAuthConnected=<targetId>`（有綁定任務時一併附帶 `&externalTaskId=<id>`），失敗時附加 `?a2aAuthError=<code>`。

### `DELETE /a2a/targets/{targetId}/oauth`

中斷目前使用者與指定 `oauth2-user` A2A 目標的個人連線：若授權伺服器提供撤銷端點則盡力呼叫 RFC 7009 撤銷，並刪除資料庫內的 token。

- 誰可以呼叫：任何已登入使用者。
- 回應 204：沒有本文。
- 錯誤：401 `AuthenticationError`、403 `NotAllowedError`、404 `NotFoundError`。

## 錯誤名稱

`error.name` 和狀態碼的對應。實作在 `plugins/ai-chat-backend/src/adapters/http/errorMapping.ts`。

| 狀態 | `error.name`                        | 意思                                                                                                                               |
| ---- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 400  | `InputError`                        | 本文或參數不符合規則；工具集、Agent 或實體不存在或不能用                                                                           |
| 400  | `InvalidShare`                      | 分享的對象或欄位不對，或對象不在 Catalog、或不被管理者允許                                                                         |
| 400  | `LiveSharingDisabled`               | 即時分享已關閉                                                                                                                     |
| 400  | `SignedInSharingDisabled`           | 「所有登入者」的分享已關閉                                                                                                         |
| 400  | `InvalidAttachment`                 | 圖片的內容或名稱不對                                                                                                               |
| 400  | `TooManyAttachments`                | 一則訊息的圖片太多                                                                                                                 |
| 400  | `TooManyReferences`                 | 一則訊息的引用太多                                                                                                                 |
| 400  | `ImagesNotSupported`                | 模型不讀圖片，或執行環境不支援圖片                                                                                                 |
| 400  | `TooManyImageBytes`                 | 一次模型輸入的圖片位元組太多                                                                                                       |
| 400  | `EmptyMessage`                      | 改過的佇列訊息沒有文字也沒有圖片                                                                                                   |
| 400  | `RetryNotSupported`                 | 對話的 Agent 用外部 runtime，不能重試                                                                                              |
| 400  | `ModelNotAllowed`                   | Agent 不允許這個模型                                                                                                               |
| 400  | `ReasoningNotSupported`             | 模型不支援推理強度                                                                                                                 |
| 400  | `ModelSelectionNotSupported`        | Agent 用外部 runtime，不能選擇模型或推理強度                                                                                       |
| 400  | `AttachmentNotFound`                | 訊息指定的圖片不存在，或不在這個對話                                                                                               |
| 401  | `AuthenticationError`               | 沒有憑證                                                                                                                           |
| 403  | `NotAllowedError`                   | 不是使用者的憑證                                                                                                                   |
| 404  | `NotFoundError`                     | 對話、Run、工具呼叫或長任務不存在，或呼叫者不能讀                                                                                  |
| 404  | `ExpiredSessionNotFound`            | 過期對話不存在或讀不到                                                                                                             |
| 404  | `ShareNotFound`                     | 分享已取消或不存在                                                                                                                 |
| 404  | `QueuedMessageNotFound`             | 佇列訊息已刪除或已送出                                                                                                             |
| 404  | `AttachmentNotFound`                | 圖片不存在，或呼叫者讀不到                                                                                                         |
| 409  | `ConflictError`                     | 對話有還沒結束的 Run；呼叫或 Run 不在等待；Run 已經結束；Run 在處理中改變了（訊息：`The run changed in the meantime. Try again.`） |
| 409  | `RunNotRunning`                     | Run 不能接收插入訊息                                                                                                               |
| 409  | `RunNotLast`                        | 要重試的 Run 不是對話的最後一個 Run                                                                                                |
| 409  | `InsertLimitReached`                | Run 的插入訊息已到上限                                                                                                             |
| 409  | `InsertNotSupported`                | 執行環境不支援插入訊息                                                                                                             |
| 409  | `NoActiveRun`                       | 沒有還沒結束的 Run 可以排佇列                                                                                                      |
| 409  | `QueueFull`                         | 佇列已滿                                                                                                                           |
| 409  | `QueueChanged`                      | 佇列在這段時間改變了                                                                                                               |
| 409  | `TooManyPendingAttachments`         | 還沒用的圖片太多                                                                                                                   |
| 409  | `AttachmentInUse`                   | 圖片已被訊息使用                                                                                                                   |
| 413  | `AttachmentTooLarge`                | 圖片太大                                                                                                                           |
| 413  | —                                   | JSON 本文超過 256 KB                                                                                                               |
| 415  | `UnsupportedAttachmentType`         | 不支援的圖片類型                                                                                                                   |
| 429  | `TooManyActiveRuns`                 | 使用者執行中的 Run 太多                                                                                                            |
| 429  | `AsyncTaskPollLimited`              | 讀長任務狀態的次數太多                                                                                                             |
| 503  | `BackendBusy`                       | 後端執行中的 Run 已到上限                                                                                                          |
| 503  | `ServiceUnavailableError`           | 後端正在關閉                                                                                                                       |
| 404  | `DelegationDisabled`                | 委派執行已關閉或未啟動                                                                                                             |
| 404  | `DelegationNotFound`                | 這個對話沒有這個委派                                                                                                               |
| 404  | `DelegationDraftNotFound`           | 這個對話沒有這個草稿                                                                                                               |
| 409  | `DelegationAlreadyActive`           | 對話還有進行中的委派。刪除或封存對話前要先停止或等待它完成                                                                         |
| 409  | `DelegationDraftConflict`           | 草稿已不是等待確認                                                                                                                 |
| 403  | `DelegatedApprovalForbidden`        | 委派憑證呼叫了會改變資料的路由（包含核准）                                                                                         |
| 400  | `DelegationIdpTokenRequired`        | 直接確認已停用。請改走 authorize 與 OAuth 回呼                                                                                     |
| 400  | `DelegationDraftUserMessageMissing` | 對話沒有自己的使用者訊息可以起草計畫                                                                                               |
| 400  | `DelegationDraftInformationMissing` | 計畫還缺使用者沒給的資訊                                                                                                           |
| 400  | `DelegationDraftInputInvalid`       | 工作流步驟的輸入不符合該工作流的契約                                                                                               |
| 502  | `DelegationDraftFormatInvalid`      | 起草模型沒有回傳有效的執行計畫 JSON 物件                                                                                           |
| 502  | `DelegationDraftEmptySteps`         | 起草的執行計畫經清理後沒有任何有效步驟                                                                                             |
| 504  | `DelegationDraftTimeout`            | 起草模型呼叫超過設定的逾時上限                                                                                                     |
| 400  | `DelegationEntityDenied`            | 起草的步驟指向被 `aiChat.delegation.denyEntities` 封鎖的實體                                                                       |
| 400  | `DelegationOAuthStateInvalid`       | OAuth `state` 缺少、過期、已使用、登入的人不是擁有者，或離線授權未啟用                                                             |
| 400  | `DelegationWorkflowError`           | 工作流目標不能用，或離線授權未啟用。這個名稱的 HTTP 狀態來自錯誤上的 `statusCode`                                                  |
| 409  | `DelegationWorkflowError`           | 委派工作流拒絕查詢或 Update。這是這個錯誤的預設狀態                                                                                |
| 502  | `DelegationWorkflowError`           | 交換 token 失敗，或身分提供者沒有發離線 refresh token                                                                              |
