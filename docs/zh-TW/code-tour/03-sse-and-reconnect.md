[English](../../code-tour/03-sse-and-reconnect.md) | 繁體中文

# 03 — SSE 串流與滾動部署重連

- **Covered paths**: `plugins/ai-chat-backend/src/application/usecases/FollowSession.ts`, `plugins/ai-chat/src/application/useStreamReconnect.ts`, `plugins/ai-chat/src/application/useCrossTabSync.ts`
- **Reference commit**: `main`
- **Reading depth**: 核心流程

## Question

網路中斷或後端滾動部署時，SSE 串流如何無遺漏、無重複地恢復對話進度？

## Summary

`plugins/ai-chat-backend/src/application/usecases/FollowSession.ts#FollowSession` 會先重播已提交且 `seq > afterSeq` 的 `ItemLog` 紀錄再續接即時事件，前端則由 `plugins/ai-chat/src/application/useStreamReconnect.ts#useStreamReconnect` 與 `plugins/ai-chat/src/application/useCrossTabSync.ts#useCrossTabSync` 負責指數退避重連與跨分頁同步。

## Narrative

每筆 SSE 項目事件均以 `seq` 作為事件 `id`。瀏覽器重連 `GET /sessions/{id}/stream` 時會帶入 `Last-Event-ID` 或 `?afterSeq=N`。即使重連落到另一台後端 replica，`FollowSession` 仍能從 PostgreSQL 補齊所有已提交紀錄。

## Diagram

![SSE 串流與滾動部署重連](../images/code-tour-03-sse-reconnect.excalidraw.svg)

## Step-by-step

1. 瀏覽器帶入 `afterSeq`（或 `Last-Event-ID`）開啟 `GET /sessions/{id}/stream`。
2. `plugins/ai-chat-backend/src/application/usecases/FollowSession.ts#FollowSession` 檢查呼叫者是否為擁有者或合法受分享者。
3. `FollowSession` 先重播所有 `seq > afterSeq` 的可見已提交項目。
4. 若 Session 仍有進行中的 Run，`FollowSession` 訂閱 `RunSupervisor`（若 Run 在他台 replica 則輪詢 PostgreSQL）直到 Run 結束。

## Rules

- 重播與即時事件必須保持單調遞增的 `seq` 順序且不得重複。
- 受分享使用者不得收到 `reasoning` 項目或超過 `upToSeq` 的紀錄。

## Related

- [01 — 核心 Run 迴圈與 Harness](01-run-loop-and-harness.md)
- [12 — 資料庫、保存期限與多個 replica](../user-guide/12-storage-retention-and-replicas.md)
