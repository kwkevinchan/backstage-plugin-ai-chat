[English](../../user-guide/12-storage-retention-and-replicas.md) | 繁體中文

# 12 — 資料庫、保存期限與多個 replica

## 你要做的事

為正式環境準備資料存放和部署：選資料庫，決定對話保存幾天，決定過期對話要不要先存進 S3，以及讓多個後端 replica 共用同一份資料。

**什麼時候用**

- 要把聊天從本機試跑搬到正式環境。
- 要控制對話在資料庫裡留多久，或依規定保留舊對話。
- 要跑兩個以上的後端 replica，或要做滾動更新。

**什麼時候不要用**

- 只在本機試用：開發後端的記憶體 SQLite 就夠了，見 [00 — 本機試跑](00-try-locally.md)。
- 要把圖片的位元組存到 S3：那是 `aiChat.attachments`，見[設定參考](../reference/configuration.md#分享保存期限附件與通知)。
- 要讓過期對話永遠不被刪除：設 `aiChat.retention.days: 0` 即可，不需要 S3。

## 前提

- 已完成 [01 — 安裝前後端與連接模型](01-install-and-connect.md)。
- 正式環境有一個 PostgreSQL 伺服器。外掛的 CI 用 PostgreSQL 16 測試。
- 若要把過期對話存進 S3，已有一個 S3 或 S3 相容儲存（例如 MinIO）的 bucket。
- 名詞見[名詞表](../glossary.md)：對話、Run、過期對話、Run 被標成 `expired`、租約、fence。

## 步驟

1. 把 `backend.database` 指向 PostgreSQL。外掛的資料表在 Backstage 給 `ai-chat` 外掛的資料庫裡：

   ```yaml
   backend:
     database:
       client: pg
       connection:
         host: ${POSTGRES_HOST}
         port: ${POSTGRES_PORT}
         user: ${POSTGRES_USER}
         password: ${POSTGRES_PASSWORD}
   ```

   - 後端啟動時，用 Knex 執行套件裡 `migrations/` 的資料庫遷移，建立和更新資料表。
   - SQLite 只能有一條連線。連線池的上限不是 1 時，後端啟動失敗。SQLite 不鎖資料列，第二條連線可能讓交易以 `SQLITE_BUSY` 失敗。
   - 記憶體 SQLite（`:memory:`）只在一個程序裡。後端重啟時，所有對話都會消失。

2. 設定保存期限。對話最後一次變動後超過 `days` 天，後端刪除它：

   ```yaml
   aiChat:
     retention:
       days: 90
   ```

   - `days` 是 0 或正整數，預設 90。一天是 24 小時。剛好滿 `days` 的對話保留。
   - `days: 0` 保留所有對話，後端不刪除任何對話。
   - 釘選或封存對話不會延長期限。但釘選和封存也算一次變動，所以期限從那時重新算。

3. （選用）刪除前先把對話存進 S3。設了之後，對話的擁有者還能唯讀地讀它，也能複製它：

   ```yaml
   aiChat:
     retention:
       days: 90
       expired:
         store: s3
         s3:
           bucket: ai-chat-expired
           prefix: sessions/
           region: us-east-1
   ```

   - `store` 是 `none` 或 `s3`，預設 `none`。`none` 時，刪除前不存任何東西。
   - `bucket` 在 `store: s3` 時必填。
   - `prefix` 原樣加在物件鍵前面。物件鍵是 `<prefix><對話 id>.json`。`prefix` 不能以 `/` 開頭，最多 512 個字元。
   - 使用 S3 相容儲存時，設 `endpoint`（`http` 或 `https` 網址）。MinIO 這類儲存還要設 `forcePathStyle: true`。
   - 設定檔不放憑證。AWS SDK 自己找憑證：環境變數、共用設定檔、執行個體或 pod 的角色。
   - 後端要能寫入（PutObject）和讀取（GetObject）bucket 裡的物件。外掛不刪除物件。要刪除舊物件，在 bucket 設生命週期規則。
   - 這一段在啟動時讀一次。改了要重啟後端。

4. （多個 replica）每個 replica 用同一份設定，連到同一個 PostgreSQL。負載平衡器照下列方式設定：

   - 不需要黏著連線（sticky session）。任何一個 replica 都可以回答任何一個對話的請求。
   - 不要緩衝或壓縮 `text/event-stream` 的回應。後端已送出 `Cache-Control: no-cache, no-transform` 和 `X-Accel-Buffering: no`。
   - 閒置逾時要長於 15 秒。串流沒有資料時，後端每 15 秒送一行 `: keep-alive`。
   - 前端從別的來源呼叫後端時，CORS 要讓瀏覽器讀得到 `Retry-After`。後端自己把它加進 `Access-Control-Expose-Headers`。

5. （滾動更新）讓舊的 replica 收到停止訊號後，至少有 20 秒可以結束。後端關機時：

   1. 先拒絕新的 Run，回 503 和 `Retry-After: 1`。前端等一下再送，負載平衡器可能把它交給別的 replica。
   2. 最多等 20 秒，讓進行中的 Run 跑完。
   3. 還沒跑完的 Run 被中止，標成 `expired`，結束原因 `shutdown`。

6. 重新啟動後端。保存期限的排程刪了對話時，記錄印出 `AI chat deleted <n> session(s) past the retention of <d> day(s)`。設了 `store: s3` 時，後面加上 `, each kept in the object store first`。

## 結果

### 保存期限

- 後端每小時執行一次刪除，刪除超過期限的對話，連同它的 Run、紀錄、佇列訊息和圖片。
- 稽核紀錄不屬於對話，不刪除。
- 有沒結束的 Run 的對話，保留到那個 Run 結束。
- `store: s3` 時，每個對話先寫成一個 JSON 物件，寫入成功才刪除。物件包含對話、Run、紀錄和佇列訊息，不包含分享和圖片的位元組。
- 一個物件最多寫 30 秒。寫入失敗的對話留在資料庫，下一小時再試。記錄印出 `Could not delete an expired session`。
- 每個存進 S3 的對話寫一筆稽核事件 `session-expire`。
- 擁有者在聊天頁的過期對話清單讀它，見 [16 — 分享與複製對話](16-share-and-fork.md)。路由是 `GET /api/ai-chat/expired-sessions`、`GET /api/ai-chat/expired-sessions/<id>` 和 `POST /api/ai-chat/expired-sessions/<id>/fork`。
- 對話過期前的被分享的人，讀不到過期對話。
- 指標 `ai_chat.session.expired` 依 `kept` 和 `result` 計算處理的對話。`ai_chat.storage.operations` 計算物件儲存的操作。見[可觀測性](../observability.md)。

### 多個 replica

- 開始一個 Run 的後端持有它的租約。租約 30 秒，迴圈每 10 秒續一次。每次寫紀錄都帶 fence。別的後端接手後，舊後端的寫入被拒絕。
- 等待核准的 Run 沒有租約。使用者決定之後，搶到租約的那個後端接著跑。
- 一個後端沒有關機就停了（例如程序被砍）：排程每 30 秒把租約過期、還在 `running` 的 Run 標成 `expired`。這個 Run 不會被別的後端接著跑。對話可以開始新的 Run。
- 保存期限、過期 Run 和未使用圖片的排程，用 Backstage 的排程服務。多個 replica 時，同一時間只有一個 replica 執行同一個排程。
- 停止一個在別的後端上跑的 Run：PostgreSQL 用 `LISTEN`／`NOTIFY` 通知那個後端。SQLite 由那個後端在下一次 heartbeat 讀到。
- 畫面重新接上時，如果 Run 在別的後端上跑，後端先重播已存的紀錄，之後每秒讀一次資料庫。

下列上限的範圍不同：

| 上限                                          | 範圍     | 說明                                                      |
| --------------------------------------------- | -------- | --------------------------------------------------------- |
| `aiChat.runsPerUser`                          | 全部後端 | 存在資料庫。等待核准的 Run 也算                           |
| `aiChat.writesPerMinute`                      | 全部後端 | 存在資料庫                                                |
| `aiChat.llm.requestsPerMinute`                | 全部後端 | 存在資料庫                                                |
| `aiChat.concurrentRunsLimit`                  | 單一後端 | 每個後端同時跑幾個 Run，預設 10。滿了回 503 `BackendBusy` |
| `aiChat.asyncTasks.<id>.polling.maxPerMinute` | 單一後端 | N 個 replica 時，一位使用者一分鐘最多可以讀 N 倍          |

這一篇用到的鍵：

| 鍵                                    | 預設值         | 說明                                         |
| ------------------------------------- | -------------- | -------------------------------------------- |
| `retention.days`                      | 90             | 最後一次變動後保存的天數。0 保留所有對話     |
| `retention.expired.store`             | `none`         | `none` 或 `s3`                               |
| `retention.expired.s3.bucket`         | 無             | `store: s3` 時必填                           |
| `retention.expired.s3.prefix`         | 沒有前綴       | 物件鍵的前綴，不能以 `/` 開頭，最多 512 字元 |
| `retention.expired.s3.endpoint`       | 不設（AWS S3） | S3 相容儲存的網址                            |
| `retention.expired.s3.region`         | SDK 找到的區域 | bucket 的區域                                |
| `retention.expired.s3.forcePathStyle` | `false`        | 用路徑定址 bucket                            |

鍵都在 `aiChat` 底下。完整的規則見[設定參考](../reference/configuration.md#分享保存期限附件與通知)。

## 出問題時

| 情況                                                                                                            | 原因與處理方式                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 後端啟動失敗，訊息是 `The AI chat plugin supports one SQLite connection, and this pool allows <n>.`             | SQLite 的連線池上限不是 1。用預設的連線池（min 1、max 1），或改用 PostgreSQL                                                   |
| 後端啟動失敗，訊息是 `aiChat.retention.expired.s3.bucket is required when aiChat.retention.expired.store is s3` | 設了 `store: s3`，沒有設 `bucket`                                                                                              |
| 後端啟動失敗，訊息是 `aiChat.retention.expired.store must be none or s3, got ...`                               | `store` 的值打錯                                                                                                               |
| 後端啟動失敗，訊息是 `aiChat.retention.expired.s3.prefix must not start with / ...`                             | `prefix` 以 `/` 開頭，或超過 512 字元                                                                                          |
| 後端啟動失敗，訊息是 `aiChat.retention.days must be an integer of at least 0, got ...`                          | `days` 是負數或小數                                                                                                            |
| 記錄一直有 `Could not delete an expired session`                                                                | 物件寫不進 bucket。檢查 AWS SDK 找到的憑證、bucket 的權限、`endpoint` 和 `region`。看 `ai_chat.storage.operations` 的 `result` |
| 過期對話清單一直是空的                                                                                          | `store` 是 `none` 時，`GET /expired-sessions` 回 `enabled: false`。或對話還沒超過 `days`                                       |
| 讀過期對話回 404 `ExpiredSessionNotFound`                                                                       | 不是自己的對話、物件已被 bucket 的生命週期規則刪除，或後端已不保存過期對話                                                     |
| 多個 replica 時，對話時有時無                                                                                   | 某些 replica 沒有連到同一個資料庫，例如還在用記憶體 SQLite。每個 replica 都要指向同一個 PostgreSQL                             |
| 滾動更新時，Run 被標成 `expired`，結束原因 `shutdown`                                                           | 舊的 replica 在 20 秒內沒有跑完 Run。讓停止訊號和強制結束之間至少有 20 秒                                                      |
| 串流卡住，直到 Run 結束才一次出現                                                                               | 負載平衡器或代理伺服器緩衝了 `text/event-stream`。關掉這個路徑的緩衝                                                           |

---

上一篇：[11 — 連接外部 AgentRuntime](11-external-runtimes.md) ｜ 下一篇：[13 — 通知被中斷的回覆](13-notifications.md) ｜ 回到[使用手冊索引](README.md)
