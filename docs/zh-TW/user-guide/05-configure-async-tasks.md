[English](../../user-guide/05-configure-async-tasks.md) | 繁體中文

# 05 — 設定 AsyncTasks 長任務卡片

## 你要做的事

設定 `aiChat.asyncTasks`，讓外部長時執行任務在對話中顯示即時狀態卡片並由後端輪詢進度。

## 前提

- 已註冊啟動外部任務並回傳任務識別碼的工具（Backstage Action 或 MCP 工具）。
- 已註冊查詢該任務狀態的工具。

## 步驟

1. 在 `app-config.yaml` 的 `aiChat.asyncTasks` 新增設定：

   <!-- check-docs: skip-config -->

   ```yaml
   aiChat:
     asyncTasks:
       enabled: true
       entries:
         - preset: temporal
         - preset: a2a
   ```

2. 若要使用 `preset: a2a`，請安裝 `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a` 並在 `aiChat.a2a.targets` 設定白名單目標，以註冊 `a2a:send-message` 與 `a2a:get-task` Backstage Actions。
3. 若要對應自訂工具，改填 `startTool`、`statusTool`、`taskIdField` 與 `stateField`。
4. 重新啟動後端。
5. 在對話中請 Agent 呼叫啟動工具。

## 結果

後端會寫入 `async_task` 項目、透過 `tokenGuard` 遮蔽憑證，並由 `GET /sessions/{id}/async-tasks/{taskId}` 提供狀態輪詢。

長任務執行中，卡片顯示 `Working`，並附上 **Open details** 連結和 **Bring back into the chat** 按鈕：

![長任務進度卡片，狀態為 Working。](../../images/async-task-card-working.png)

任務完成後，卡片顯示 `Completed`、報告摘要與附件連結：

![長任務進度卡片，狀態為 Completed，附有報告摘要。](../../images/async-task-card-completed.png)

## 出問題時

- 若卡片持續停在 `running`，請確認 `statusTool` 回傳的終態字串與對應設定一致。
- 若欄位顯示 `[redacted]`，表示 `tokenGuard` 已遮蔽敏感憑證或物件深度超出安全上限。

---

上一篇：[04 — 使用主頁、側邊面板與實體頁分頁](04-use-chat-panel-and-entity-tab.md) ｜ 下一篇：[06 — 連接外部 AgentRuntime 模組](06-connect-external-agent-runtimes.md) ｜ 回到[使用手冊索引](README.md)
