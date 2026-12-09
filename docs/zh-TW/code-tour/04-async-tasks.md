[English](../../code-tour/04-async-tasks.md) | 繁體中文

# 04 — AsyncTask 長任務派工與輪詢

- **Covered paths**: `plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts`, `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.ts`, `plugins/ai-chat-backend/src/asyncTasksConfig.ts`
- **Reference commit**: `main`
- **Reading depth**: 核心流程

## Question

Backstage AI Chat 如何將長時執行的工具呼叫轉成即時 AsyncTask 卡片，同時確保不外洩憑證？

## Summary

`plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts#AsyncTaskToolGateway` 攔截已設定的啟動工具（包含 `temporal` 與 `plugins/ai-chat-backend/src/asyncTasksConfig.ts#a2aAsyncTaskPreset`），透過 `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.ts#redactCredentials` 遮蔽敏感憑證，並寫入供 `GET /sessions/{id}/async-tasks/{taskId}` 輪詢的 `async_task` 項目。

## Narrative

長時工作流程（例如 Temporal 工作流程）的執行時間遠超單次 HTTP 請求。`AsyncTaskToolGateway` 不阻塞模型步驟，而是擷取任務識別碼、以 fail-closed 方式剝除 Bearer 權杖與 JWT、記錄 `async-task-dispatch` 稽核事件，再由前端卡片輪詢至終態。

## Diagram

![AsyncTask 派工與輪詢](../images/code-tour-04-async-tasks.excalidraw.svg)

## Step-by-step

1. `aiChat.asyncTasks` 設定的啟動工具經過 `plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts#AsyncTaskToolGateway` 執行。
2. `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.ts#redactCredentials` 以 fail-closed 策略遮蔽主體權杖、JWT、循環參考與過深結構。
3. 後端寫入 `async_task` 項目並發送 `async-task-dispatch` 稽核事件。
4. 前端渲染 AsyncTask 卡片並輪詢 `GET /sessions/{id}/async-tasks/{taskId}` 至任務完成。

## Rules

- `tokenGuard` 遇見循環物件或超過深度上限時必須 fail-closed 輸出 `[redacted]`。
- 呼叫者主體的憑證不得出現在持久化 `async_task` 項目或狀態查詢回應中。

## Related

- [05 — 設定 AsyncTasks 長任務卡片](../user-guide/05-configure-async-tasks.md)
- [安全參考](../reference/security.md)
