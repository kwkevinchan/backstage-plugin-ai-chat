[English](../../code-tour/07-module-workflow.md) | 繁體中文

# 07 — Workflow Webhook 模組（`workflow-webhook`）

- **Covered paths**: `plugins/ai-chat-backend-module-workflow/src/module.ts`, `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts`
- **Reference commit**: `main`
- **Reading depth**: 選用模組專篇（等密度）

## Question

`@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow` 如何同時支援即時同步回覆與長時間非同步工作流程？

## Summary

`plugins/ai-chat-backend-module-workflow/src/module.ts#aiChatWorkflowModule` 註冊 `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts#createWorkflowWebhookRuntime`（`workflow-webhook`），在 SSRF 防護下採用「同步優先＋非同步輪詢」協定。

## Narrative

n8n、Zapier 或自建 Webhook 通常會對快速任務回傳 HTTP 200，對長時任務回傳 HTTP 202 並附上 `statusUrl`。本模組同時支援兩種回應，並對初始端點與輪詢網址一律套用 `safeExternalUrl` 檢查。

## Diagram

![Workflow Webhook 模組](../images/code-tour-07-module-workflow.excalidraw.svg)

## Step-by-step

1. `plugins/ai-chat-backend-module-workflow/src/module.ts#aiChatWorkflowModule` 於 `aiChatHarnessExtensionPoint` 註冊 `workflow-webhook`。
2. `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts#createWorkflowWebhookRuntime` 透過具 SSRF 防護的 fetch 將提示詞送往 Webhook 端點。
3. 若 Webhook 回傳 HTTP 200，模組立即輸出助理回覆並結束回合。
4. 若 Webhook 回傳 HTTP 202 與 `statusUrl`，模組先驗證 `statusUrl` 是否通過 SSRF，再持續輪詢至終態或逾時。

## Rules

- 初始 Webhook 網址與 HTTP 202 回傳的動態 `statusUrl` 都必須通過 SSRF 驗證。
- 輪詢迴圈必須監聽 `AbortSignal`，使用者取消 Run 時立即停止輪詢。

## Related

- [05 — 外部模組總覽（中心輻射）](05-modules-overview.md)
- [06 — 連接外部 AgentRuntime 模組](../user-guide/06-connect-external-agent-runtimes.md)
