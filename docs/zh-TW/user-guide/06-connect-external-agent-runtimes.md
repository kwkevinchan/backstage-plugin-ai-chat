[English](../../user-guide/06-connect-external-agent-runtimes.md) | 繁體中文

# 06 — 連接外部 AgentRuntime 模組

## 你要做的事

安裝選用後端模組（`a2a`、`workflow-webhook` 或 `dify`），將指定 Agent 委派給外部平台執行。

## 前提

- 已完成 [01 — 安裝前後端與設定 LLM](01-install-and-connect.md)。
- 已備妥 A2A Agent、Workflow Webhook 或 Dify 應用的 HTTPS 端點。

## 步驟

1. 在 `packages/backend` 安裝所需的選用後端模組：

   ```bash
   yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a
   ```

   也可安裝 `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow` 或 `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`。

2. 在 `packages/backend/src/index.ts` 註冊模組：

   ```ts
   backend.add(
     import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a'),
   );
   ```

3. 在 `app-config.yaml` 將 Agent 綁定至該執行時期：

   <!-- check-docs: skip-config -->

   ```yaml
   aiChat:
     agents:
       remote-a2a:
         title: Remote A2A Agent
         runtime: a2a
         runtimeConfig:
           url: https://agent.example.com
   ```

4. 重新啟動 Backstage 並在前端切換至新 Agent。

## 結果

Backstage AI Chat 會持續將 `Session` 與 `ItemLog` 儲存於 PostgreSQL，並將執行委派給外部 `AgentRuntime`。

## 出問題時

- 若後端以 SSRF 錯誤拒絕端點，請確認該網址解析為公開 IP 位址。
- 正式環境不得設定 `allowPrivateAddresses: true`。開放私網位址會讓外部網址存取內部網路服務。

---

上一篇：[05 — 設定 AsyncTasks 長任務卡片](05-configure-async-tasks.md) ｜ 下一篇：[07 — 設定資料庫、S3 附件與資料保存](07-configure-storage-and-retention.md) ｜ 回到[使用手冊索引](README.md)
