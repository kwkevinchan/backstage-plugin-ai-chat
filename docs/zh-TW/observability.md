[English](../observability.md) | 繁體中文

# 可觀測性

Backstage AI Chat 輸出 OpenTelemetry 指標、Backstage Auditor 稽核事件，以及已遮蔽憑證的結構化紀錄。

## OpenTelemetry 指標

所有指標皆在 `plugins/ai-chat-backend/src/integration/observability.test.ts` 驗證：

| 指標名稱                           | 屬性鍵                                 | 意義                                           |
| ---------------------------------- | -------------------------------------- | ---------------------------------------------- |
| `ai_chat.model.duration`           | `agent`、`model`、`purpose`、`outcome` | 模型呼叫延遲。                                 |
| `ai_chat.model.tokens`             | `agent`、`model`、`purpose`、`type`    | 輸入、輸出與快取 token 數量。                  |
| `ai_chat.model.rate_limit.wait`    | `model`、`outcome`                     | 等待單模型速率限制器的時間。                   |
| `ai_chat.context.tokens`           | `agent`、`part`                        | 各上下文區塊的估算 token 數。                  |
| `ai_chat.context_provider.results` | `agent`、`provider`、`status`          | Context Provider 成功與失敗次數。              |
| `ai_chat.tool.calls`               | `agent`、`tool`、`status`、`reason`    | 工具呼叫次數與拒絕原因。                       |
| `ai_chat.tool.duration`            | `agent`、`tool`、`status`              | 單一工具執行延遲。                             |
| `ai_chat.run.duration`             | `agent`、`status`、`end_reason`        | 完整 `Run` 執行時間。                          |
| `ai_chat.run.steps`                | `agent`、`status`                      | 每次 `Run` 執行的步驟數。                      |
| `ai_chat.run.tool_calls`           | `agent`、`status`                      | 每次 `Run` 執行的工具呼叫數。                  |
| `ai_chat.run.active`               | _（無）_                               | 目前進行中的 Run 數量（增減計數器）。          |
| `ai_chat.run.refused`              | _（無）_                               | 因超出 `concurrentRunsLimit` 被拒絕的 Run 數。 |
| `ai_chat.notification.sent`        | `result`、`reason`                     | Backstage Notification 派送結果。              |
| `ai_chat.storage.operations`       | `store`、`op`、`result`                | 資料庫或 S3 附件儲存層操作結果。               |
| `ai_chat.session.expired`          | `kept`、`result`                       | 過期 Session 清理或保留快照數量。              |

## Backstage Auditor 稽核事件

| `eventId`              | 觸發時機                                                                                                          |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `run-start`            | 使用者啟動 `Run`（含成功與失敗）。                                                                                |
| `run-cancel`           | 使用者或維運人員取消進行中的 `Run`。                                                                              |
| `queued-message-send`  | 後端派發佇列中的使用者訊息。                                                                                      |
| `tool-call-approve`    | 使用者針對寫入工具送出 `allow` 或 `deny` 決定。                                                                   |
| `tool-call-invoke`     | `plugins/ai-chat-backend/src/application/AuditedToolGateway.ts#AuditedToolGateway` 執行工具呼叫。                 |
| `async-task-dispatch`  | `plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts#AsyncTaskToolGateway` 派發 `AsyncTask`。 |
| `mcp-tool-change`      | 遠端 MCP 工具結構於呼叫間發生變動。                                                                               |
| `session-share`        | 擁有者建立對話分享授權。                                                                                          |
| `session-share-update` | 擁有者更新分享邊界。                                                                                              |
| `session-share-revoke` | 擁有者撤銷分享授權。                                                                                              |
| `session-fork`         | 呼叫者複製現有或過期對話。                                                                                        |
| `session-expire`       | 保存排程將過期對話標記到期。                                                                                      |
| `attachment-delete`    | 擁有者刪除附件。                                                                                                  |

## 結構化紀錄邊界

- 外部執行時期與 MCP 轉接器記錄網址時一律經過 `plugins/ai-chat-node/src/safeExternalUrl.ts#urlForLog` 剝除憑證與查詢字串。
- 錯誤紀錄經過 `plugins/ai-chat-node/src/safeExternalUrl.ts#sanitizeErrorForLog`，確保 Bearer 權杖與上游密鑰不會進入集中紀錄系統。
