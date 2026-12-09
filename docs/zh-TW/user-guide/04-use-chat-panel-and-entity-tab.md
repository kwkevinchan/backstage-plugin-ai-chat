[English](../../user-guide/04-use-chat-panel-and-entity-tab.md) | 繁體中文

# 04 — 使用主頁、側邊面板與實體頁分頁

## 你要做的事

掛載主對話頁、側邊浮動面板與 Catalog 實體頁分頁，並分享或複製（Fork）對話。

## 前提

- 已完成 [01 — 安裝前後端與設定 LLM](01-install-and-connect.md)。

## 步驟

1. 在 Backstage 前端路由 `/ai-chat` 掛載 `AiChatPage`。
2. 在根佈局掛載 `AiChatFloatingPanel`，讓使用者從任意頁面開啟側邊對話。
3. 在 Catalog 實體頁分頁加入 `EntityAiChatContent`。
4. 若要分享對話，在 `app-config.yaml` 設定 `aiChat.sharing.enabled: true`，開啟對話分享視窗並加入對象使用者參考。
5. 若要從被分享或已過期的對話接續操作，點擊 **Fork** 建立屬於自己的可寫入副本。

## 結果

使用者可以從 `/ai-chat`、側邊面板或實體頁對話。受分享對象僅能唯讀檢視至 `upToSeq`，並可 Fork 成新對話。

## 出問題時

- 若實體頁分頁未帶入實體上下文，請確認元件位於 Backstage `EntityProvider` 之內。
- 若畫面上未出現分享按鈕，請確認 `app-config.yaml` 的 `aiChat.sharing.enabled` 為 `true`。

---

上一篇：[03 — 設定權限、寫入核准與配額](03-configure-permissions-and-approvals.md) ｜ 下一篇：[05 — 設定 AsyncTasks 長任務卡片](05-configure-async-tasks.md) ｜ 回到[使用手冊索引](README.md)
