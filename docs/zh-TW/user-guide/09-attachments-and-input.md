[English](../../user-guide/09-attachments-and-input.md) | 繁體中文

# 09 — 設定圖片附件與訊息輸入的上限

## 你要做的事

讓使用者在訊息裡附上圖片，並決定圖片的位元組存在資料庫還是 S3。你也設定一則訊息能帶多少東西：圖片、引用，以及 Run 進行中能插入或排入佇列的訊息數。

**什麼時候用**

- 你的模型讀得懂圖片，使用者要貼截圖或圖表給模型看（`aiChat.llm.images`、`aiChat.input.images`）。
- 圖片很多，你不要讓它們佔用資料庫的空間（`aiChat.attachments.store: s3`）。
- 一則訊息帶太多引用，模型的輸入太大（`aiChat.input.references.maxPerMessage`）。
- 使用者在長的 Run 裡插入或排入太多訊息（`aiChat.input.insert.maxPerRun`、`aiChat.input.queue.maxMessages`）。

**什麼時候不要用**

- 模型讀不懂圖片：不要開 `aiChat.llm.images`。開了之後，模型只收到一行文字，看不到圖片。
- 模型伺服器在組織外，而且圖片不能離開組織：不要開 `aiChat.llm.images`。圖片會隨訊息送到模型伺服器。
- 要長期保存對話：用 `aiChat.retention`，見[設定參考](../reference/configuration.md#分享保存期限附件與通知)。附件的設定只決定圖片的位元組放哪裡。
- 要限制工具輸出或 Run 的長度：見 [08 — 設定 Run 的上限](08-set-limits.md)。

## 前提

- 已完成 [01 — 安裝前後端與連接模型](01-install-and-connect.md)。
- 若要存到 S3：已有一個 bucket，而且後端用的身分可以對它執行 `PutObject`、`GetObject`、`DeleteObject` 和 `CopyObject`。
- 名詞見[名詞表](../glossary.md)：附件、引用、插入訊息、佇列。

## 步驟

1. 開啟圖片。在 `app-config.yaml` 設 `aiChat.llm.images: true`：

   ```yaml
   aiChat:
     llm:
       baseUrl: https://llm.example.com/v1
       model: example-vision-model
       images: true
   ```

   - `aiChat.llm.images` 是圖片的總開關。`false`（預設）時，畫面不顯示 **Attach**，後端拒絕上傳圖片和帶圖片的訊息（400 `ImagesNotSupported`）。
   - `aiChat.models.<id>.images` 只決定圖片要不要送給那個模型。設成 `false` 的模型收到一行文字，不收到圖片：`[image: <檔名>, not sent: the model cannot read images]`。它不會隱藏 **Attach**。

2. 設定圖片的上限。下面的值都是預設值：

   ```yaml
   aiChat:
     input:
       images:
         maxPerMessage: 4
         maxBytes: 5242880
         maxBytesPerInput: 20971520
         maxPendingPerSession: 12
         tokensPerImage: 1600
   ```

   - `maxPerMessage`：一則訊息最多幾張圖片。
   - `maxBytes`：一張圖片最多幾個位元組。預設是 5 MB。
   - `maxBytesPerInput`：一次模型呼叫，以及一個 Run 的所有訊息，圖片位元組的總數上限。預設是 20 MB。
   - `maxPendingPerSession`：一個對話裡，已上傳、但還沒用在訊息裡的圖片最多幾張。
   - `tokensPerImage`：一張圖片在 `aiChat.context.tokenBudget` 裡算幾個 token。這是估計值，請依你的模型設定。
   - `maxBytesPerInput` 必須大於或等於 `maxPerMessage` 乘以 `maxBytes`。比它小時，後端停止啟動。
   - 後端只接受 PNG、JPEG、WebP 和 GIF。SVG 不接受。

3. 選擇圖片的位元組存在哪裡。預設存在資料庫（`database`），不用設定。要存到 S3 或 S3 相容的儲存時：

   ```yaml
   aiChat:
     attachments:
       store: s3
       s3:
         bucket: ai-chat-images
         prefix: images/
         region: us-east-1
   ```

   使用 MinIO 這類 S3 相容的儲存時，加上 `endpoint` 和 `forcePathStyle`：

   ```yaml
   aiChat:
     attachments:
       store: s3
       s3:
         bucket: ai-chat-images
         endpoint: https://minio.example.com
         forcePathStyle: true
   ```

   - 物件鍵是 `<prefix><對話 id>/<圖片 id>`。`prefix` 不得以 `/` 開頭，最多 512 字元。
   - 設定裡不放憑證。AWS SDK 自己找憑證：環境變數、共用設定檔、執行個體或 pod 的角色。
   - 圖片的中繼資料（大小、類型、SHA-256、有沒有被訊息使用）一律存在資料庫。
   - 後端讀出位元組再送給瀏覽器。瀏覽器拿不到 bucket 的連結。

   > **警告：** 從 `s3` 改回 `database` 不支援。改回去之後，位元組在 bucket 裡的圖片讀不到。從 `database` 改成 `s3` 可以：之前的圖片繼續從資料庫讀，新的圖片存到 bucket。

4. 設定訊息輸入的上限。下面的值都是預設值：

   ```yaml
   aiChat:
     input:
       references:
         maxPerMessage: 5
       insert:
         maxPerRun: 5
       queue:
         maxMessages: 5
       pageSnapshot:
         enabled: true
         maxChars: 6000
     pageContext:
       routes:
         - path: '/acme/deploys/:id'
           label: 'Acme deployment :id'
           queryParams: ['env', 'tab']
           actions:
             - 'acme:get-deploy'
             - 'acme:get-deploy-logs'
   ```

   - `references.maxPerMessage`：一則訊息最多幾個引用，1 到 5 的整數。圖片不算引用。引用可以是 catalog 實體或一段文字。
   - `insert.maxPerRun`：一個 Run 最多收幾則插入訊息，1 到 20 的整數。
   - `queue.maxMessages`：一個對話的佇列最多幾則訊息。正整數。
   - `pageSnapshot.enabled`：在 AI Chat 自己的路由以外，送出、插入或排入佇列的訊息是否帶上目前頁面的可見大綱。預設 `true`。設成 `false` 時只送路徑和 `entityRef`。
   - `pageSnapshot.maxChars`：這份大綱最多幾個字元。預設 `6000`。允許的範圍見設定參考。
   - `pageContext.routes`：選填的路由規則，將 Backstage 路徑對應至輕量頁面卡與頁面工具（`path`、選填支援 `:param` 插值的 `label`、選填最多 10 個名稱的 `queryParams` 白名單，以及最多 20 個工具 ID 的非空 `actions`）。內建 Catalog（`/catalog/:namespace/:kind/:name`）與 TechDocs（`/docs/:namespace/:kind/:name`）規則預設生效，宣告同路徑規則可覆蓋。

5. 重新啟動後端。附件的設定只在啟動時讀。

6. 確認設定生效。呼叫 `GET /api/ai-chat/input-config`。回應有圖片是否開啟、圖片的上限、插入訊息和佇列的上限、引用的上限、`pageSnapshot`，以及生效中的 `pageContext.routes`。畫面也用這個回應決定要不要顯示 **Attach**、頁面已有可用工具時要不要略過掃描 `<main>`，以及要不要擷取頁面大綱。

## 結果

- 使用者按 **Attach** 或把圖片拖進輸入框。畫面用 `POST /api/ai-chat/sessions/<對話 id>/attachments` 上傳圖片。送出訊息時，圖片跟著訊息送到模型伺服器。
- 上傳後沒有用在任何訊息裡的圖片，24 小時後被刪除。後端每小時刪一次。
- 存在 S3 的圖片，資料庫的紀錄刪除後，後端再刪 bucket 裡的物件。刪除失敗的物件，下一次每小時的清理再試。
- 複製對話時，後端也複製圖片。存在 S3 時，後端用 `CopyObject` 複製物件。
- 引用的 catalog 實體，後端用使用者的身分讀。讀不到的實體不回錯誤，紀錄寫 `readable: false`。引用的內容隨訊息送到模型伺服器。超過 4,000 字元的文字引用會在輸入框被截斷並標記為已截斷。
- Run 在等待核准時不能插入訊息，只能排入佇列。佇列裡的訊息在 Run 結束後自動送出。Run 沒有正常結束時，佇列暫停。
- `pageSnapshot.enabled` 為 `true` 且目前頁面符合內建或自訂 `pageContext.routes` 規則，且規則列出的 `actions` 至少有一個是當下對話可用的工具（具權限、已啟用、未被政策拒絕）時，AI Chat 會改送**輕量頁面卡**而非整頁 DOM 大綱：前端略過掃描 `<main>`，只上傳標題、畫面上的警告／錯誤、開啟中的對話框與白名單內的 `queryParams`。略過 `<main>` 僅在瀏覽器已載入該對話的工具清單（或 `useAiChatPageContext` 已提供 `data`）時生效；工具清單尚未載入完成（例如新對話的第一則訊息）或載入失敗時，前端會走完整 DOM 擷取模式。漸進式工具載入啟用時，後端也會自動把這些頁面工具放進本步的原生 `tools`（寫入工具照舊需要使用者核准）。當沒有可用工具時，AI Chat 自動回退至擷取到的可見大綱（開啟中的對話框與側邊抽屜、警告、標題、表格、日誌與程式碼、主內容，涵蓋 TechDocs 等開放式 Shadow DOM），各區採獨立配額並自動順延未用完字元、保留安全的站內相對與 `http(s)` 連結，長日誌優先保留錯誤關鍵字與尾端行，總長不超過 `maxChars`。在對話主頁不擷取這份大綱。頁面內容以每次 Run 獨立產生的隨機邊界 nonce 包裝，避免提示注入提前關閉邊界標籤。標準 Catalog（`/catalog/<namespace>/<kind>/<name>`）與 TechDocs（`/docs/<namespace>/<kind>/<name>`）頁面在沒有 `?entityRef=` 時，會自動從路徑辨識實體引用（`<kind>:<namespace>/<name>`）。
- 在同一頁連續送出訊息時，不會把同一頁的卡片或大綱重複送給模型。路徑、白名單 `queryParams`、實體參照、標籤，以及頁面情境的 `actions` 和 `data` 都相同，才算同一頁；同一頁出現新的警示或對話框不會改變這個去重鍵，也不會自動觸發重送（需要時由模型呼叫 `read_current_page` 抓取最新畫面）。其中任一鍵值欄位改變，或是較早的訊息被摘要或依 token 預算裁掉時，視窗內該頁的第一則訊息會重新帶上頁面資訊。
- 掛載中的前端外掛也能透過 `@kwkevinchan/backstage-plugin-ai-chat-react` 的 `useAiChatPageContext` 延遲提供結構化頁面上下文，優先順序高於 `pageContext.routes` 與內建規則（`actions` 仍與當下對話可用工具取交集，`data` 仍經密鑰遮蔽並包在單次 Run 的邊界 nonce 內），見[從你的外掛提供頁面上下文](../extend/page-context.md)。
- 當 `pageSnapshot.enabled` 為 `true`（且 `aiChat.policy.read_current_page` 未設為 `deny`）時，模型也可呼叫內建工具 `read_current_page` 向你申請重新讀取目前畫面的最新內容。該工具一律要求核准（設為 `allow` 會在啟動時寫入警告並忽略），只在使用者於非對話頁按下 **Allow** 時才即時擷取目前頁面與外掛 hook 狀態（在 `/ai-chat` 頁則不抓 DOM 並回傳中性訊息），並以該 Run 的 `boundaryNonce` 包裝遮蔽後的結果。

超過上限時，後端這樣回答：

| 情況                                        | HTTP 狀態 | `error.name`                | 訊息                                                            |
| ------------------------------------------- | --------- | --------------------------- | --------------------------------------------------------------- |
| `aiChat.llm.images` 不是 `true`，卻上傳圖片 | 400       | `ImagesNotSupported`        | `The model cannot read images`                                  |
| 圖片超過 `maxBytes`                         | 413       | `AttachmentTooLarge`        | `An image may be at most <n> bytes`                             |
| 圖片不是 PNG、JPEG、WebP 或 GIF             | 415       | `UnsupportedAttachmentType` | `The type <類型> is not supported. Use PNG, JPEG, WebP or GIF.` |
| 還沒用的圖片已有 `maxPendingPerSession` 張  | 409       | `TooManyPendingAttachments` | `Session <id> has <n> images that are in no message yet`        |
| 一則訊息的圖片超過 `maxPerMessage`          | 400       | `TooManyAttachments`        | `A message may have at most <n> images`                         |
| Run 的圖片總位元組超過 `maxBytesPerInput`   | 400       | `TooManyImageBytes`         | `The messages of run <id> may have <n> bytes of images in all`  |
| 引用超過 `references.maxPerMessage`         | 400       | `TooManyReferences`         | `A message may have at most <n> references`                     |
| 插入訊息超過 `insert.maxPerRun`             | 409       | `InsertLimitReached`        | `Run <id> has taken <n> inserted messages already`              |
| 佇列已有 `queue.maxMessages` 則訊息         | 409       | `QueueFull`                 | `The queue of session <id> has <n> messages`                    |

這一篇用到的鍵：

| 鍵                                  | 預設值                   | 說明                                            |
| ----------------------------------- | ------------------------ | ----------------------------------------------- |
| `llm.images`                        | `false`                  | 圖片的總開關，也決定預設模型收不收圖片          |
| `models.<id>.images`                | `false`                  | 這個模型收不收圖片                              |
| `input.images.maxPerMessage`        | `4`                      | 一則訊息最多幾張圖片                            |
| `input.images.maxBytes`             | `5242880`（5 MB）        | 一張圖片最多幾個位元組                          |
| `input.images.maxBytesPerInput`     | `20971520`（20 MB）      | 一次模型呼叫和一個 Run 的圖片位元組總數         |
| `input.images.maxPendingPerSession` | `12`                     | 一個對話裡還沒用的圖片最多幾張                  |
| `input.images.tokensPerImage`       | `1600`                   | 一張圖片在 token 預算裡算幾個 token             |
| `attachments.store`                 | `database`               | `database` 或 `s3`                              |
| `attachments.s3.bucket`             | 無                       | `store` 是 `s3` 時必填                          |
| `attachments.s3.prefix`             | 無                       | 物件鍵的前綴                                    |
| `attachments.s3.endpoint`           | 無                       | S3 相容儲存的網址。AWS S3 不設                  |
| `attachments.s3.region`             | AWS SDK 找到的區域       | bucket 的區域                                   |
| `attachments.s3.forcePathStyle`     | `false`                  | 用路徑定址 bucket。MinIO 需要                   |
| `input.references.maxPerMessage`    | `5`                      | 一則訊息最多幾個引用，1 到 5                    |
| `input.insert.maxPerRun`            | `5`                      | 一個 Run 最多幾則插入訊息，1 到 20              |
| `input.queue.maxMessages`           | `5`                      | 一個對話的佇列最多幾則訊息                      |
| `input.pageSnapshot.enabled`        | `true`                   | 在 AI Chat 自己的路由以外擷取目前頁面的可見大綱 |
| `input.pageSnapshot.maxChars`       | `6000`                   | 這份大綱最多幾個字元                            |
| `pageContext.routes`                | 內建 Catalog 與 TechDocs | 將頁面路徑對應至輕量頁面卡與頁面工具的路由規則  |

完整的鍵見[設定參考](../reference/configuration.md#模型輸入與使用者輸入)。上傳路由的細節見 [HTTP API 參考](../reference/http-api.md#圖片)。畫面上的操作見 [15 — 使用對話畫面](15-use-chat.md)。

## 出問題時

| 情況                                                                                                                  | 原因與處理方式                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 畫面沒有 **Attach**                                                                                                   | `aiChat.llm.images` 不是 `true`。設成 `true` 後重新啟動後端                                                                                                        |
| 上傳收到 400 `ImagesNotSupported`，但 `aiChat.llm.images` 是 `true`                                                   | 對話的 Agent 用外部 AgentRuntime，而且它不支援圖片                                                                                                                 |
| 模型的回答說它沒看到圖片                                                                                              | 這個 Agent 用的模型 `images` 不是 `true`。模型只收到 `[image: ..., not sent: ...]` 這一行                                                                          |
| 後端啟動失敗，訊息是 `aiChat.input.images.maxBytesPerInput (...) must be at least maxPerMessage times maxBytes (...)` | 調高 `maxBytesPerInput`，或調低 `maxPerMessage` 或 `maxBytes`                                                                                                      |
| 後端啟動失敗，訊息是 `aiChat.attachments.s3.bucket is required when aiChat.attachments.store is s3`                   | 加上 `attachments.s3.bucket`                                                                                                                                       |
| 後端啟動失敗，訊息是 `aiChat.attachments.s3.prefix must not start with / ...`                                         | 拿掉 `prefix` 開頭的 `/`，並確認不超過 512 字元                                                                                                                    |
| 上傳收到 409 `TooManyPendingAttachments`                                                                              | 對話裡還沒用的圖片太多。先送出訊息，或用 **Remove** 移除圖片（`DELETE /sessions/<對話 id>/attachments/<圖片 id>`）                                                 |
| 設了 `store: s3` 後，上傳圖片收到 500                                                                                 | 後端寫不進 bucket。指標 `ai_chat.storage.operations` 有 `op` 是 `put`、`result` 是 `failed` 的紀錄。檢查 AWS SDK 找到的憑證、bucket 的權限、`endpoint` 和 `region` |
| 改回 `store: database` 之後，舊的圖片讀不到                                                                           | 不支援從 `s3` 改回 `database`。把 `store` 設回 `s3`                                                                                                                |

---

上一篇：[08 — 設定 Run 的上限](08-set-limits.md) ｜ 下一篇：[10 — 把長任務交給 Temporal 或 A2A](10-async-tasks.md) ｜ 回到[使用手冊索引](README.md)
