[English](../../code-tour/01-run-loop-and-harness.md) | 繁體中文

# 01 — 核心 Run 迴圈與 Harness

- **Covered paths**: `plugins/ai-chat-backend/src/application/RunSupervisor.ts`, `packages/ai-chat-harness/src/application/AdvanceRun.ts`
- **Reference commit**: `main`
- **Reading depth**: 核心流程

## Question

Backstage AI Chat 如何在多台 replica 環境下取得租約、控制並發上限，並推進多步驟 LLM 執行迴圈？

## Summary

`plugins/ai-chat-backend/src/application/RunSupervisor.ts#RunSupervisor` 負責把關 `concurrentRunsLimit`、維持資料庫租約心跳，並驅動 `packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun` 將每個步驟寫入 `ItemLog`。

## Narrative

使用者呼叫 `POST /sessions/{id}/runs` 後，後端在 PostgreSQL 建立帶有 fence 權杖的 Run 紀錄。`RunSupervisor` 保留並發名額並定期續約，同時由 `AdvanceRun` 呼叫模型與工具。所有寫入都必須通過 fence 驗證，防止失聯的舊 replica 覆寫新狀態。

## Diagram

![核心 Run 迴圈與 Harness](../images/code-tour-01-run-loop.excalidraw.svg)

## Step-by-step

1. HTTP 路由驗證請求，將已取得租約的 Run 交給 `plugins/ai-chat-backend/src/application/RunSupervisor.ts#RunSupervisor`。
2. `RunSupervisor` 保留並發名額（滿額時拋出 `BackendBusy`）並啟動租約心跳。
3. `RunSupervisor` 帶入 fence 與 `AbortSignal` 呼叫 `packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun`。
4. `AdvanceRun` 透過 `packages/ai-chat-harness/src/domain/modelInput/messages.ts#toSegments` 組裝受預算限制的模型輸入，串流回覆並執行唯讀工具。
5. 每個步驟在 fence 保護下將項目寫入 `ItemLog`，結束時於 `finally` 釋放並發名額。

## Rules

- 單一 replica 內同時進行中的 Run 數量不得超過 `concurrentRunsLimit`。
- 每次寫入 `ItemLog` 都必須驗證租約 fence，失去租約時立即中止迴圈。
- 送往模型的助理訊息中，工具呼叫與工具結果必須嚴格成對且屬於同一 `runId`。

## Related

- [02 — 權限與寫入工具核准閘門](02-permissions-and-approvals.md)
- [03 — SSE 串流與滾動部署重連](03-sse-and-reconnect.md)
