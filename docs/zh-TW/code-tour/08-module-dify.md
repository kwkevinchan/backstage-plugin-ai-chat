[English](../../code-tour/08-module-dify.md) | 繁體中文

# 08 — Dify 模組（`dify`）

- **Covered paths**: `plugins/ai-chat-backend-module-dify/src/module.ts`, `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts`
- **Reference commit**: `main`
- **Reading depth**: 選用模組專篇（等密度）

## Question

`@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify` 如何串流 Dify `/v1/chat-messages` 回覆、維持多輪 `conversation_id` 並取消進行中的任務？

## Summary

`plugins/ai-chat-backend-module-dify/src/module.ts#aiChatDifyModule` 註冊 `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts#createDifyAgentRuntime`（`dify`），同時支援 SSE 串流與阻塞模式，並具備 SSRF 防護與 `/stop` 取消能力。

## Narrative

Dify 透過伺服器端 `conversation_id` 維持多輪上下文，並提供 `/v1/chat-messages/{task_id}/stop` 中止串流任務。本模組將 `conversation_id` 保存在 Session 續接狀態中、即時解析 Dify SSE 事件為標準文字片段，並在 Backstage Run 取消時盡力呼叫 `/stop`。

## Diagram

![Dify 外部 AgentRuntime 模組](../images/code-tour-08-module-dify.excalidraw.svg)

## Step-by-step

1. `plugins/ai-chat-backend-module-dify/src/module.ts#aiChatDifyModule` 於 `aiChatHarnessExtensionPoint` 註冊 `dify` 執行時期。
2. `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts#createDifyAgentRuntime` 先對 Dify 基底網址執行 SSRF 檢查，再帶入既有 `conversation_id` 呼叫 `/v1/chat-messages`。
3. 在串流模式下，模組解析 SSE `message` 與 `message_end` 事件並即時送出助理文字片段。
4. 模組保存回傳的 `conversation_id`，供同一個 Backstage Session 的下一輪對話續接。
5. 當 Run 被取消時，模組盡力呼叫 `/v1/chat-messages/{task_id}/stop` 通知遠端中止。

## Rules

- Dify API 金鑰不得出現在紀錄檔或回傳給前端的錯誤內容中。
- 所有 Dify 基底網址與重導向均必須通過 `plugins/ai-chat-node/src/safeExternalUrl.ts` 的 SSRF 驗證。

## Related

- [05 — 外部模組總覽（中心輻射）](05-modules-overview.md)
- [06 — 連接外部 AgentRuntime 模組](../user-guide/06-connect-external-agent-runtimes.md)
