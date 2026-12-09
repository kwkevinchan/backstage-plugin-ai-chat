[English](../../code-tour/06-module-a2a.md) | 繁體中文

# 06 — A2A 模組（`a2a`）

- **Covered paths**: `plugins/ai-chat-backend-module-a2a/src/module.ts`, `plugins/ai-chat-backend-module-a2a/src/a2aRuntime.ts`, `plugins/ai-chat-backend-module-a2a/src/actions.ts`, `plugins/ai-chat-backend-module-a2a/src/ssrf.ts`
- **Reference commit**: `main`
- **Reading depth**: 選用模組專篇（等密度）

## Question

`@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a` 如何串流遠端 A2A v0.3／v1.0 Agent 回覆、註冊白名單化 A2A Backstage Actions、續接 `input-required` 任務並防止 SSRF？

## Summary

`plugins/ai-chat-backend-module-a2a/src/module.ts#aiChatA2AModule` 以識別碼 `a2a` 註冊 `plugins/ai-chat-backend-module-a2a/src/a2aRuntime.ts#createA2AAgentRuntime`，並透過 `plugins/ai-chat-backend-module-a2a/src/actions.ts#registerA2AActions` 註冊白名單化的 `a2a:send-message` 與 `a2a:get-task` Backstage Actions，所有請求均以 `plugins/ai-chat-backend-module-a2a/src/ssrf.ts#createSafeFetch` 包裝 `@a2a-js/sdk`。

## Narrative

當 Agent 綁定 `runtime: a2a` 時，模組會探索遠端 Agent Card、對所有主機與重導向檢查私網 IP、將狀態與產物串流回 `ItemLog`，並在遠端回應 `input-required` 時保存 `taskId`／`contextId` 供下一輪續接；若使用者取消 Run，則盡力送出遠端取消請求。

## Diagram

![A2A 外部 AgentRuntime 模組](../images/code-tour-06-module-a2a.excalidraw.svg)

## Step-by-step

1. `plugins/ai-chat-backend-module-a2a/src/module.ts#aiChatA2AModule` 於 `aiChatHarnessExtensionPoint` 註冊 `a2a` 執行時期。
2. `plugins/ai-chat-backend-module-a2a/src/a2aRuntime.ts#createA2AAgentRuntime` 解析設定並透過 `plugins/ai-chat-backend-module-a2a/src/ssrf.ts#createSafeFetch` 建立具 SSRF 防護的 HTTP 用戶端。
3. 執行時期呼叫遠端 A2A Agent（相容 v0.3 與 v1.0），將串流更新與產物轉為助理文字片段。
4. 當遠端進入 `input-required` 時，保存續接中繼資料讓下一則使用者訊息接續同一任務。
5. 若使用者取消 Backstage Run，模組盡力通知遠端取消並以安全錯誤邊界收尾。

## Rules

- 所有 Agent Card 網址、服務端點與重導向節點均必須通過 `plugins/ai-chat-node/src/safeExternalUrl.ts#isBlockedIpAddress` 檢查。
- 上游錯誤原文與驗證標頭在紀錄或回傳前必須完整遮蔽。

## Related

- [05 — 外部模組總覽（中心輻射）](05-modules-overview.md)
- [06 — 連接外部 AgentRuntime 模組](../user-guide/06-connect-external-agent-runtimes.md)
