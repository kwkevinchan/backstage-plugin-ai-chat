[English](../../code-tour/05-modules-overview.md) | 繁體中文

# 05 — 外部模組總覽（中心輻射）

- **Covered paths**: `plugins/ai-chat-node/src/extensionPoint.ts`, `plugins/ai-chat-node/src/agentRuntime.ts`, `plugins/ai-chat-node/src/safeExternalUrl.ts`
- **Reference commit**: `main`
- **Reading depth**: 選用模組總覽

## Question

選用後端模組如何在不耦合核心後端內部實作的前提下，將外部 AI 平台接入 Backstage AI Chat？

## Summary

所有選用模組都只依賴 `@kwkevinchan/backstage-plugin-ai-chat-node`，透過 `plugins/ai-chat-node/src/extensionPoint.ts#aiChatHarnessExtensionPoint` 註冊執行時期，並共用 `plugins/ai-chat-node/src/safeExternalUrl.ts` 的 SSRF 防護。

## Narrative

核心後端保有 Session、權限、`ItemLog`、SSE 串流與稽核。各選用模組以中心輻射結構掛在 `aiChatHarnessExtensionPoint` 上，各自負責把 `Run` 轉換為目標協定（`a2a`、`workflow-webhook` 或 `dify`）並回傳標準事件。

## Diagram

![外部 AgentRuntime 模組總覽](../images/code-tour-05-modules.excalidraw.svg)

## Step-by-step

1. 後端模組宣告依賴 `plugins/ai-chat-node/src/extensionPoint.ts#aiChatHarnessExtensionPoint`。
2. Backstage 啟動時，模組呼叫 `registerAgentRuntime(...)` 註冊唯一的執行時期識別碼（`a2a`、`workflow-webhook` 或 `dify`）。
3. 當使用者對綁定該 `runtime` 的 Agent 啟動 Run 時，核心後端將執行委派給該模組。
4. 模組的所有對外 HTTP 呼叫均經過 `plugins/ai-chat-node/src/safeExternalUrl.ts#isBlockedIpAddress`，並以 `plugins/ai-chat-node/src/safeExternalUrl.ts#urlForLog` 遮蔽紀錄網址。

## Rules

- 選用後端模組不得直接依賴 `plugins/ai-chat-backend` 或 `packages/ai-chat-harness`（由 `scripts/workspace-deps.test.mjs` 把關）。
- 每個選用模組均須具備與核心流程相同深度的專屬程式碼導覽頁與可編輯圖表。

## Related

- [06 — A2A 模組（`a2a`）](06-module-a2a.md)
- [07 — Workflow Webhook 模組（`workflow-webhook`）](07-module-workflow.md)
- [08 — Dify 模組（`dify`）](08-module-dify.md)
