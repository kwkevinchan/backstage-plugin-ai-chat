[English](../public-interfaces.md) | 繁體中文

# 公開介面契約

本頁列出所有公開套件的匯出數量（與各套件 `report*.api.md` 1:1 對齊）以及 `plugins/ai-chat-backend/src/schema/openapi.yaml` 定義的全部 HTTP 路由。

## 公開套件 API 報告

| 套件                                                            | API 報告                                                | 匯出數 |
| --------------------------------------------------------------- | ------------------------------------------------------- | ------ |
| `@kwkevinchan/ai-chat-harness`                                  | `packages/ai-chat-harness/report.api.md`                | 117    |
| `@kwkevinchan/ai-chat-harness`（`/testing`）                    | `packages/ai-chat-harness/report-testing.api.md`        | 16     |
| `@kwkevinchan/backstage-plugin-ai-chat-common`                  | `plugins/ai-chat-common/report.api.md`                  | 99     |
| `@kwkevinchan/backstage-plugin-ai-chat-node`                    | `plugins/ai-chat-node/report.api.md`                    | 43     |
| `@kwkevinchan/backstage-plugin-ai-chat-react`                   | `plugins/ai-chat-react/report.api.md`                   | 19     |
| `@kwkevinchan/backstage-plugin-ai-chat-react`（`/alpha`）       | `plugins/ai-chat-react/report-alpha.api.md`             | 8      |
| `@kwkevinchan/backstage-plugin-ai-chat`                         | `plugins/ai-chat/report.api.md`                         | 8      |
| `@kwkevinchan/backstage-plugin-ai-chat`（`/alpha`）             | `plugins/ai-chat/report-alpha.api.md`                   | 1      |
| `@kwkevinchan/backstage-plugin-ai-chat-backend`                 | `plugins/ai-chat-backend/report.api.md`                 | 11     |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`      | `plugins/ai-chat-backend-module-a2a/report.api.md`      | 15     |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow` | `plugins/ai-chat-backend-module-workflow/report.api.md` | 11     |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`     | `plugins/ai-chat-backend-module-dify/report.api.md`     | 11     |

## HTTP 路由（`/api/ai-chat`）

| 方法     | 路徑                                          | 用途                                               |
| -------- | --------------------------------------------- | -------------------------------------------------- |
| `GET`    | `/sessions`                                   | 列出呼叫者擁有或受分享的 Session。                 |
| `POST`   | `/sessions`                                   | 建立新的 Session。                                 |
| `GET`    | `/sessions/{id}`                              | 取得 Session 中繼資料與可見的 `ItemLog`。          |
| `PATCH`  | `/sessions/{id}`                              | 更新標題、釘選狀態或啟用的工具集。                 |
| `DELETE` | `/sessions/{id}`                              | 刪除 Session 與其附件。                            |
| `GET`    | `/input-config`                               | 讀取輸入字數、佇列與上傳限制設定。                 |
| `POST`   | `/sessions/{id}/attachments`                  | 上傳限定於此 Session 的附件。                      |
| `GET`    | `/sessions/{id}/attachments/{attachmentId}`   | 下載 Session 附件。                                |
| `DELETE` | `/sessions/{id}/attachments/{attachmentId}`   | 刪除 Session 附件。                                |
| `POST`   | `/sessions/{id}/runs`                         | 在 Session 內啟動新的 `Run`。                      |
| `POST`   | `/sessions/{id}/runs/{runId}/cancel`          | 取消進行中的 `Run`。                               |
| `GET`    | `/sessions/{id}/runs/{runId}/model-inputs`    | 檢視指定 `Run` 記錄的模型輸入。                    |
| `POST`   | `/sessions/{id}/runs/{runId}/messages`        | 在進行中的 `Run` 插入導引訊息。                    |
| `GET`    | `/sessions/{id}/queue`                        | 列出 Session 的待發送佇列訊息。                    |
| `POST`   | `/sessions/{id}/queue`                        | 新增訊息至 Session 佇列。                          |
| `PUT`    | `/sessions/{id}/queue/order`                  | 重新排序佇列訊息。                                 |
| `POST`   | `/sessions/{id}/queue/resume`                 | 恢復派發 Session 佇列。                            |
| `PATCH`  | `/sessions/{id}/queue/{queuedId}`             | 編輯佇列中的訊息。                                 |
| `DELETE` | `/sessions/{id}/queue/{queuedId}`             | 移除佇列中的訊息。                                 |
| `POST`   | `/sessions/{id}/queue/{queuedId}/insert`      | 將佇列訊息提前插入目前 `Run`。                     |
| `POST`   | `/sessions/{id}/tool-calls/{callId}/decision` | 送出寫入工具的 `allow` 或 `deny` 決定。            |
| `POST`   | `/sessions/{id}/resume`                       | 恢復暫停或中斷的 `Run`。                           |
| `GET`    | `/sessions/{id}/stream`                       | 開啟支援 `afterSeq`／`Last-Event-ID` 的 SSE 串流。 |
| `GET`    | `/sessions/{id}/tools`                        | 列出此 Session 解析後的可用工具。                  |
| `GET`    | `/sessions/{id}/async-tasks/{taskId}`         | 輪詢已派發 `AsyncTask` 的狀態。                    |
| `GET`    | `/sessions/{id}/shares`                       | 列出 Session 的分享紀錄。                          |
| `POST`   | `/sessions/{id}/shares`                       | 建立新的分享授權。                                 |
| `PATCH`  | `/sessions/{id}/shares/{shareId}`             | 更新分享邊界（`upToSeq`、`outputsUpToSeq`）。      |
| `DELETE` | `/sessions/{id}/shares/{shareId}`             | 撤銷分享授權。                                     |
| `POST`   | `/sessions/{id}/fork`                         | 將 Session 複製為新的可寫入副本。                  |
| `GET`    | `/expired-sessions`                           | 列出保留中的唯讀過期 Session。                     |
| `GET`    | `/expired-sessions/{id}`                      | 檢視單筆過期 Session 快照。                        |
| `POST`   | `/expired-sessions/{id}/fork`                 | 從過期 Session 快照複製新對話。                    |
| `GET`    | `/toolsets`                                   | 列出呼叫者可用的工具集。                           |
