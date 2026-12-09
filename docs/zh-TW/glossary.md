[English](../glossary.md) | 繁體中文

# 術語表

本術語表定義 Backstage AI Chat 所有文件統一使用的專有名詞。

| 術語                      | 定義                                                                                                                                                                          |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Session（對話）**       | 由單一 Backstage 使用者（`ownerRef`）擁有的持久化對話。Session 儲存有序的 `ItemLog`、分享紀錄、附件與佇列訊息。                                                               |
| **Run（執行回合）**       | Session 內的單次執行回合。同一個 Session 同時最多只允許一個進行中的 Run。                                                                                                     |
| **ItemLog**               | Session 內僅能附加的有序紀錄序列（`user`、`assistant`、`tool_call`、`tool_result`、`approval`、`reasoning`、`note`、`summary`、`async_task`）。每筆紀錄都有嚴格遞增的 `seq`。 |
| **Approval（核准）**      | 綁定單一 `callId` 的使用者決定（`allow` 或 `deny`）。寫入工具（`readOnly: false`）未取得 `allow` 核准前不得執行。                                                             |
| **Lease / Fence**         | 執行 Run 的後端 replica 所持有的資料庫租約。每次寫入 `ItemLog` 都必須驗證 fence 權杖，防止多台 replica 腦裂寫入。                                                             |
| **Toolset（工具集）**     | 一組具名的工具集合（Backstage Actions、內建工具、MCP 伺服器或 AsyncTask 工具），可依 Agent 設定或使用者選擇啟用。                                                             |
| **Skill（技能）**         | 可重複使用的 Markdown 指引套件，供 Agent 按需載入上下文。                                                                                                                     |
| **AsyncTask**             | 外部長時執行的任務（例如 Temporal 工作流程或 A2A 任務），在對話中顯示為即時狀態卡片並由後端輪詢狀態。                                                                         |
| **AgentRuntime**          | 透過 `aiChatHarnessExtensionPoint` 註冊的選用後端執行時期，將對話回合委派給外部平台（`a2a`、`workflow-webhook`、`dify`）。                                                    |
| **Share（分享）**         | 授權其他 Backstage 使用者唯讀檢視 Session（最多至 `upToSeq`）與工具輸出（最多至 `outputsUpToSeq`）的紀錄。                                                                    |
| **Fork（複製對話）**      | 從現有或已過期 Session 快照建立的新 Session，擁有者為執行 Fork 的使用者。                                                                                                     |
| **Queue（訊息佇列）**     | Run 執行期間暫存的待發送使用者訊息，待目前 Run 結束後依序送出。                                                                                                               |
| **Attachment（附件）**    | 上傳並限定於單一 Session 的檔案或圖片，可存於 PostgreSQL 或 S3 相容物件儲存。                                                                                                 |
| **Context Provider**      | 在組裝模型輸入時注入結構化背景資訊（例如目前瀏覽的 Backstage Catalog 實體）的後端元件。                                                                                       |
| **Retention（保存策略）** | 背景清理規則，負責將過期 Session 標記到期、刪除附件，並可選擇保留唯讀過期快照供 Fork 使用。                                                                                   |
