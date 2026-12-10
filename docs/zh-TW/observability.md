[English](../observability.md) | 繁體中文

# 可觀測性

本頁列出 AI Chat 後端輸出的 OpenTelemetry 指標、稽核事件和日誌訊息。名詞的寫法以[名詞表](glossary.md)為準。

- 指標用 Backstage 的 metrics 服務輸出。程式在 `plugins/ai-chat-backend/src/application/RunTelemetry.ts#RunTelemetry`。
- 稽核事件寫進 Backstage 的 auditor。程式在 `plugins/ai-chat-backend/src/adapters/backstage/AuditorAuditLog.ts#AuditorAuditLog`。
- 日誌用 Backstage 的 logger 輸出。
- 稽核和日誌不記錄哪些內容，見[安全參考](reference/security.md#稽核不記錄的內容)。

## 指標

- 指標的屬性沒有對話、Run、工具呼叫或使用者的 id。要追一個 Run，用日誌。
- 記錄指標失敗時，Run 不受影響。後端只寫一次警告 `Could not record a measurement of the AI chat`。

| 指標                               | 類型          | 單位             | 屬性                                   | 意思                                             |
| ---------------------------------- | ------------- | ---------------- | -------------------------------------- | ------------------------------------------------ |
| `ai_chat.model.duration`           | histogram     | `s`              | `agent`、`model`、`purpose`、`outcome` | 一次模型呼叫的時間，包含等待速率限制             |
| `ai_chat.model.tokens`             | histogram     | `{token}`        | `agent`、`model`、`purpose`、`type`    | 模型伺服器回報的 token 數                        |
| `ai_chat.context.tokens`           | histogram     | `{token}`        | `agent`、`part`                        | 一個 Step 的輸入估計大小，依部分分開             |
| `ai_chat.context_provider.results` | counter       | `{result}`       | `agent`、`provider`、`status`          | 每個 Step 每個 context provider 的結果           |
| `ai_chat.tool.calls`               | counter       | `{call}`         | `agent`、`tool`、`status`、`reason`    | 工具呼叫，依結果分開                             |
| `ai_chat.tool.duration`            | histogram     | `s`              | `agent`、`tool`、`status`              | 有執行的工具呼叫的時間，不含等待核准和 hook      |
| `ai_chat.model.rate_limit.wait`    | histogram     | `s`              | `model`、`outcome`                     | 呼叫模型前等待速率限制的時間                     |
| `ai_chat.run.duration`             | histogram     | `s`              | `agent`、`status`、`end_reason`        | 一個 Run 的工作時間，不含等待核准                |
| `ai_chat.run.steps`                | histogram     | `{step}`         | `agent`、`status`                      | 一個 Run 的 Step 數                              |
| `ai_chat.run.tool_calls`           | histogram     | `{call}`         | `agent`、`status`                      | 一個 Run 的工具呼叫數                            |
| `ai_chat.run.active`               | upDownCounter | `{run}`          | 無                                     | 這個後端佔用 `concurrentRunsLimit` 名額的 Run 數 |
| `ai_chat.run.refused`              | counter       | `{run}`          | 無                                     | 名額用完、這個後端拒絕的 Run 數                  |
| `ai_chat.notification.sent`        | counter       | `{notification}` | `result`、`reason`                     | Run 過期通知的結果                               |
| `ai_chat.storage.operations`       | counter       | `{operation}`    | `store`、`op`、`result`                | 物件儲存（圖片、過期對話）的操作                 |
| `ai_chat.session.expired`          | counter       | `{session}`      | `kept`、`result`                       | 保存期限處理的對話，依是否保存到物件儲存分開     |

### 屬性的值

| 屬性                         | 值                                                                                                                                     |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `agent`                      | Agent 的 id                                                                                                                            |
| `model`                      | 模型的 id。後端沒有模型 id 時，沒有這個屬性                                                                                            |
| `purpose`                    | `step`（Run 的一個 Step）、`summary`（Step 前的摘要）、`title`（對話標題）                                                             |
| `outcome`                    | 模型呼叫：`ok`、`empty`、`failed`、`cancelled`、`timeout`。速率限制：`acquired`、`cancelled`                                           |
| `type`                       | `input`、`output`                                                                                                                      |
| `part`                       | `total`、`system`、`context`、`tools`、`summary`、`history`、`images`。只記錄 `purpose` 是 `step` 的呼叫                               |
| `provider`                   | context provider 的 id                                                                                                                 |
| `status`（context provider） | `ok`、`cut`、`empty`、`failed`、`timeout`、`left_out`                                                                                  |
| `tool`                       | 工具的 id。模型呼叫了不存在的工具時是 `unknown`                                                                                        |
| `status`（工具）             | `ok`、`error`、`timeout`、`denied`、`invalid`、`unknown`                                                                               |
| `reason`                     | 只在 `status` 是 `denied` 時：`policy`、`run_limit`、`step_limit`、`hook`、`user`、`earlier_write_timed_out`                           |
| `status`（Run）              | `completed`、`failed`、`cancelled`、`expired`                                                                                          |
| `end_reason`                 | `max_steps`、`max_tool_calls`、`timeout`、`not_started`、`shutdown`、`lease_expired`、`approval_timeout`。沒有結束原因時，沒有這個屬性 |
| `result`                     | 通知：`ok`、`failed`、`timeout`。物件儲存、保存期限：`ok`、`failed`                                                                    |
| `reason`（通知）             | `lease_expired`、`approval_timeout`、`shutdown`                                                                                        |
| `store`                      | `s3`                                                                                                                                   |
| `op`                         | `put`、`get`、`delete`、`copy`                                                                                                         |
| `kept`                       | `true`、`false`                                                                                                                        |

### histogram 的區間

| 單位               | 區間的邊界                                                       |
| ------------------ | ---------------------------------------------------------------- |
| `s`                | 0.01、0.05、0.1、0.25、0.5、1、2.5、5、10、30、60、120、300、600 |
| `{token}`          | 1、4、16、64、256、1024、4096、16384、65536、262144、1048576     |
| `{step}`、`{call}` | 0、1、2、4、8、16、32、64、128                                   |

## 稽核事件

- 每個事件的嚴重度是 `medium`。
- 事件有開始和結果。失敗時，結果只記錯誤類別的名稱。
- `actor` 是使用者的 entity ref。`mcp-tool-change` 的 `actor` 是 `system`。

| `eventId`              | 什麼時候寫                                                     | 欄位（`meta`）                                                                                                                                                          |
| ---------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run-start`            | 使用者送訊息、開始一個 Run。紀錄失敗時，Run 不開始             | `actor`、`sessionId`、`runId`                                                                                                                                           |
| `run-cancel`           | 使用者要求停止 Run。Run 已經結束時，事件失敗                   | `actor`、`sessionId`、`runId`                                                                                                                                           |
| `run-approval-timeout` | 等待核准逾時的 Run 結束。`actor` 是對話的擁有者                | `actor`、`sessionId`、`runId`                                                                                                                                           |
| `queued-message-send`  | 後端送出一則佇列訊息                                           | `actor`、`sessionId`、`runId`、`queuedMessageId`                                                                                                                        |
| `tool-call-approve`    | 使用者核准一個工具呼叫                                         | `actor`、`sessionId`、`runId`、`toolCallId`、`actionId`、`readOnly`                                                                                                     |
| `tool-call-deny`       | 使用者拒絕一個工具呼叫                                         | 同 `tool-call-approve`                                                                                                                                                  |
| `tool-call-invoke`     | 後端執行一個不是唯讀的工具呼叫。唯讀的呼叫不寫                 | 同 `tool-call-approve`                                                                                                                                                  |
| `async-task-dispatch`  | 後端派出一個長任務                                             | `actor`、`sessionId`、`runId`、`toolCallId`、`actionId`、`sourceId`、`taskId`、`requestedBy`、`approvedBy`、`approval`、`grantId`、`grantExpiresAt`、`grantFingerprint` |
| `mcp-tool-change`      | MCP 工具的定義和固定的雜湊不同、沒有固定的雜湊，或在程序內改變 | `actor`、`serverId`、`toolName`、`kind`（`changed`、`pin-mismatch`、`not-pinned`）、`decision`（`blocked`、`accepted`）、`hash`、`expected`                             |
| `session-share`        | 擁有者建立分享                                                 | `actor`、`sessionId`、`shareId`、`subjectRef`、`mode`、`upToSeq`、`outputsUpToSeq`、`expiresAt`                                                                         |
| `session-share-update` | 擁有者修改分享                                                 | 同 `session-share`                                                                                                                                                      |
| `session-share-revoke` | 擁有者取消分享                                                 | 同 `session-share`                                                                                                                                                      |
| `session-fork`         | 使用者複製對話或過期對話                                       | `actor`、`sourceSessionId`、`sessionId`、`copiedItems`、`copiedAttachments`                                                                                             |
| `session-expire`       | 保存期限到了，後端移除對話。`actor` 是對話的擁有者             | `actor`、`sessionId`、`runs`、`items`、`queuedMessages`                                                                                                                 |
| `attachment-delete`    | 擁有者刪除一張還沒用的圖片                                     | `actor`、`sessionId`、`attachmentId`                                                                                                                                    |

程式：`plugins/ai-chat-backend/src/application/ports/AuditLog.ts#AuditEvent`、`plugins/ai-chat-backend/src/application/AuditedToolGateway.ts#AuditedToolGateway`、`plugins/ai-chat-backend/src/application/auditFailure.ts#auditFailureReason`。

## 日誌

日誌的欄位只有 id、數字和固定的字。錯誤的內容在寫進日誌前遮蔽，見[安全參考](reference/security.md#錯誤和日誌)。

### info

| 訊息                                                                 | 什麼時候寫                                 | 主要欄位                                                                                                                                                                           |
| -------------------------------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Model call`                                                         | 每一次模型呼叫，包含摘要和標題             | `sessionId`、`runId`、`agentId`、`modelId`、`purpose`、`step`、`durationMs`、`outcome`、`errorStatus`、`inputTokens`、`outputTokens`、`toolCallsRequested`、`context`、`providers` |
| `Tool call`                                                          | 每一筆工具結果                             | `sessionId`、`runId`、`agentId`、`step`、`position`、`callId`、`toolId`、`readOnly`、`status`、`reason`、`durationMs`、`truncated`                                                 |
| `Run ended`                                                          | Run 結束                                   | `sessionId`、`runId`、`agentId`、`status`、`endReason`、`stepsUsed`、`toolCallsUsed`、`elapsedSeconds`                                                                             |
| `AI chat uses the model <model> (<provider>)...`                     | 啟動時                                     | —                                                                                                                                                                                  |
| `AI chat toolsets: <id>, ...`                                        | 啟動時                                     | —                                                                                                                                                                                  |
| `AI chat extensions: ...`                                            | 啟動時，列出 Agent、執行環境、hook 的數量  | —                                                                                                                                                                                  |
| `AI chat deleted <n> session(s) past the retention of <d> day(s)...` | 保存期限的排程刪除了對話                   | —                                                                                                                                                                                  |
| `AI chat deleted <n> unused images`                                  | 圖片清理的排程刪除了圖片                   | —                                                                                                                                                                                  |
| `MCP server <id> tool <name> definition sha256:<hash>`               | 沒設 `toolHashes`，第一次看到一個 MCP 工具 | —                                                                                                                                                                                  |
| `Listening for cancellations of runs`                                | PostgreSQL 的停止通知開始監聽              | —                                                                                                                                                                                  |

### warn

| 訊息                                                                                                                                                                                           | 什麼時候寫                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `aiChat.policy sets <id> to allow, but the <action\|tool> <is not marked read-only\|is in an egress toolset\|is not marked read-only and is in an egress toolset>; it still asks for approval` | 工具政策設 `allow`，但工具不是唯讀、在 `egress` 工具集，或兩者皆是。每個工具一次                                       |
| `Marked <n> run(s) expired: lease or approval wait timed out`                                                                                                                                  | 排程結束租約過期或等待核准逾時的 Run                                                                                   |
| `Could not record an approval-timeout audit event`                                                                                                                                             | `run-approval-timeout` 事件寫入失敗                                                                                    |
| `Could not read the session of an expired run`                                                                                                                                                 | 過期的 Run 找不到對話                                                                                                  |
| `Could not notify the activity of a session`                                                                                                                                                   | 對話的變更通知送不出去                                                                                                 |
| `Could not send an expired-run notification`                                                                                                                                                   | Run 過期的 Backstage 通知送不出去                                                                                      |
| `The expired-run notifications did not finish in <ms> ms at shutdown`                                                                                                                          | 關閉時，過期通知沒有及時送完                                                                                           |
| `Could not record the start of a run`                                                                                                                                                          | Run 已經開始，`run-start` 事件的結果寫入失敗                                                                           |
| `Could not announce the cancel of a run`                                                                                                                                                       | 停止 Run 的通知送不出去。停止要求已儲存                                                                                |
| `Could not end an audit record`                                                                                                                                                                | `tool-call-invoke` 事件的結果寫入失敗                                                                                  |
| `Could not poll a run on another backend`                                                                                                                                                      | 跟隨別的後端的 Run 時讀取失敗。連續 3 次後串流失敗                                                                     |
| `Could not renew the lease of a run`                                                                                                                                                           | Run 的租約更新失敗                                                                                                     |
| `Could not name the session`                                                                                                                                                                   | 模型產生標題失敗                                                                                                       |
| `A summary could not be made`                                                                                                                                                                  | Step 前的摘要失敗                                                                                                      |
| `A step did not stop after the run was aborted; the run is ended without it`                                                                                                                   | 停止 Run 後，Step 沒有結束                                                                                             |
| `An onRunEnd hook did not finish in <ms> ms; the next one runs`                                                                                                                                | `onRunEnd` hook 逾時                                                                                                   |
| `An AI chat <name> hook failed`                                                                                                                                                                | 一個 hook 拋出錯誤                                                                                                     |
| `An AI chat context provider failed`                                                                                                                                                           | 一個 context provider 拋出錯誤                                                                                         |
| `AI chat could not read an entity that a message refers to`                                                                                                                                    | 訊息引用的實體讀取失敗                                                                                                 |
| `AI chat could not bind the session to the entity of the page`                                                                                                                                 | 對話不能綁定頁面的實體                                                                                                 |
| `Could not record a measurement of the AI chat`                                                                                                                                                | 指標或日誌記錄失敗。只寫一次                                                                                           |
| `A tool gateway failed to list tools: <錯誤>`                                                                                                                                                  | 一個工具來源列不出工具                                                                                                 |
| `Tool <id> is provided more than once; the first one is used`                                                                                                                                  | 兩個工具來源提供同一個工具 id                                                                                          |
| `Failed to load skill <id>`                                                                                                                                                                    | 一個 Skill 目錄讀取失敗                                                                                                |
| `The listener for cancellations of runs dropped`                                                                                                                                               | PostgreSQL 的停止通知中斷                                                                                              |
| `Could not listen for cancellations of runs`                                                                                                                                                   | PostgreSQL 的停止通知無法開始                                                                                          |
| `Could not close the listener for cancellations of runs`                                                                                                                                       | 關閉時，停止通知無法關閉                                                                                               |
| `Could not delete the objects of deleted images; the next purge tries again`                                                                                                                   | 已刪除圖片的物件刪不掉                                                                                                 |
| `Could not delete the objects of some deleted images; the next purge tries again`                                                                                                              | 部分已刪除圖片的物件刪不掉                                                                                             |
| `Could not delete the objects of images not stored`                                                                                                                                            | 沒存成功的圖片的物件刪不掉                                                                                             |
| `async task dispatch refused a credential`                                                                                                                                                     | 長任務的輸入含有憑證，後端拒絕                                                                                         |
| `async task status was skipped`                                                                                                                                                                | 長任務的狀態沒有更新。`reason`：`not-readable`、`not-allowed`、`timeout`、`credential`、錯誤類別名稱，或狀態動作的結果 |
| `async task sync was skipped`                                                                                                                                                                  | 對話的長任務同步失敗                                                                                                   |
| `async task update was not stored`                                                                                                                                                             | 長任務的更新寫入失敗                                                                                                   |
| `Could not record an async task dispatch`                                                                                                                                                      | `async-task-dispatch` 事件寫入失敗                                                                                     |
| `MCP tools could not be listed: <錯誤>`                                                                                                                                                        | MCP 工具列不出來                                                                                                       |
| `MCP server <id> is not available: <錯誤>`                                                                                                                                                     | 一個 MCP server 連不上                                                                                                 |
| `MCP server <id> tool <name> <原因>; it is not offered` 或 `...; it is offered`                                                                                                                | MCP 工具的定義和雜湊不同。原因見下表                                                                                   |
| `MCP server <id>: the audit event for a tool change was not written`                                                                                                                           | `mcp-tool-change` 事件寫入失敗                                                                                         |
| `MCP server <id>: credentials provider failed: <錯誤>`                                                                                                                                         | MCP 的憑證提供者失敗                                                                                                   |
| `MCP tool <id> is provided by more than one server; the first one is used`                                                                                                                     | 兩個 MCP server 提供同一個工具 id                                                                                      |
| `MCP server <id> did not accept Streamable HTTP; trying SSE`                                                                                                                                   | MCP server 不接受 Streamable HTTP，改用 SSE                                                                            |
| `MCP server <id> connection closed`                                                                                                                                                            | MCP 連線關閉                                                                                                           |
| `MCP server <id> has a tool name that is not used`                                                                                                                                             | 一個 MCP 工具的名稱不符合規則，後端略過。每個連線一次                                                                  |
| `MCP server <id> has more tools than this backend reads`                                                                                                                                       | MCP 工具的頁數超過後端讀取的上限，後端只讀前面的頁                                                                     |
| `MCP server <id>: ignored a header with a line break`                                                                                                                                          | 一個 MCP 標頭有換行，後端略過                                                                                          |
| `MCP server <id>: ignored an environment variable`                                                                                                                                             | 憑證提供者給的 stdio 環境變數名稱不合規則或含 NUL，後端略過                                                            |
| `MCP server <id> <could not list tools\|call failed\|could not connect\|connection error>: <錯誤>`                                                                                             | MCP 連線或呼叫失敗                                                                                                     |
| `External runtime cancel failed`                                                                                                                                                               | 外部執行環境的停止失敗                                                                                                 |
| `A2A remote task cancellation failed`                                                                                                                                                          | A2A 遠端任務停止失敗                                                                                                   |
| `Dify task cancellation failed`                                                                                                                                                                | Dify 任務停止失敗                                                                                                      |

`mcp-tool-change` 的日誌原因：

| `kind`         | 原因的文字                                                        |
| -------------- | ----------------------------------------------------------------- |
| `not-pinned`   | `has no entry in toolHashes`                                      |
| `pin-mismatch` | `does not match its toolHashes entry`                             |
| `changed`      | `changed its description or input schema since it was first seen` |

### error

| 訊息                                          | 什麼時候寫                                    |
| --------------------------------------------- | --------------------------------------------- |
| `A run failed`                                | Run 以失敗結束                                |
| `A run stopped with an error`                 | Run 的迴圈拋出錯誤                            |
| `Could not mark a run failed`                 | 失敗的 Run 寫不進資料庫                       |
| `Could not end a run that did not stop`       | 沒有停下的 Run 無法結束                       |
| `Could not mark a run expired at shutdown`    | 關閉時，Run 無法標成過期                      |
| `Could not tell the state of the queue`       | Run 結束時讀不到佇列                          |
| `Could not name the session`                  | 標題的工作拋出錯誤                            |
| `The queue could not send its next message`   | 佇列的下一則訊息送不出去                      |
| `A response stream failed after it started`   | 串流開始後失敗。用戶端收到 `The run stopped.` |
| `A listener for cancellations of runs failed` | PostgreSQL 的停止通知失敗                     |
| `Could not delete an expired session`         | 保存期限到了的對話刪不掉                      |
| `External agent runtime is not registered`    | Agent 指定的外部執行環境沒有安裝              |
| `External agent runtime turn failed`          | 外部執行環境的一輪失敗                        |
| `A2A runtime turn failed`                     | A2A 執行環境的一輪失敗                        |
| `A2A send-message action failed`              | A2A 的 send-message action 失敗               |
| `A2A get-task action failed`                  | A2A 的 get-task action 失敗                   |
| `Workflow webhook runtime turn failed`        | Workflow webhook 執行環境的一輪失敗           |
| `Dify runtime turn failed`                    | Dify 執行環境的一輪失敗                       |
