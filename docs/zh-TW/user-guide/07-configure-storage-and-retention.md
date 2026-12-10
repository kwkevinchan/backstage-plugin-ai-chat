[English](../../user-guide/07-configure-storage-and-retention.md) | 繁體中文

# 07 — 設定資料庫、S3 附件與資料保存

## 你要做的事

設定多 replica 部署用的 PostgreSQL、選用 S3 附件儲存，以及自動對話過期保存策略。

## 前提

- Backstage 的 `backend.database` 已連接 PostgreSQL 16。
- 若要將二進位附件移出 PostgreSQL，已備妥 S3 相容儲存桶。

## 步驟

1. 將 `backend.database` 指向 PostgreSQL 16，讓所有後端 replica 共用 Run 租約與 `ItemLog`。
2. 若要將大型上傳附件存放在 PostgreSQL 之外，於 `aiChat.attachments` 設定 S3：

   ```yaml
   aiChat:
     attachments:
       store: s3
       s3:
         bucket: backstage-ai-chat-attachments
         region: us-east-1
   ```

3. 在 `aiChat.retention` 設定對話過期規則：

   <!-- check-docs: skip-config -->

   ```yaml
   aiChat:
     retention:
       sessionTtlDays: 90
       keepExpiredSnapshotDays: 30
   ```

4. 重新啟動所有後端 replica。

## 結果

Knex 遷移會自動建立資料表。跨 replica 的 Run 均受 Lease / Fence 保護，附件由 S3 讀寫，過期對話則會依排程自動清理。

## 出問題時

- 若 S3 上傳失敗，請檢查 `ai_chat.storage.operations` 指標與儲存桶 IAM 權限。
- 若滾動部署中斷 SSE 連線，前端會自動以 `Last-Event-ID`／`afterSeq` 重連並補齊遺漏項目。

---

上一篇：[06 — 連接外部 AgentRuntime 模組](06-connect-external-agent-runtimes.md) ｜ 回到[使用手冊索引](README.md)
