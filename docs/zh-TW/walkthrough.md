[English](../walkthrough.md) | 繁體中文

# 本機端到端導覽

本導覽使用內建的模擬 LLM 伺服器於本機啟動 Backstage AI Chat，並完整體驗核心操作流程。

## 1. 啟動本機環境

1. 安裝 workspace 相依套件：

   ```bash
   corepack yarn install
   ```

2. 在第一個終端機啟動模擬 LLM 伺服器：

   ```bash
   corepack yarn start:fake-llm
   ```

3. 在第二個終端機啟動範例 Backstage 前後端：

   ```bash
   corepack yarn start
   ```

   若要測試 New Frontend System（`packages/app-next`），改執行 `corepack yarn start:next`。

## 2. 建立 Session 並串流回覆

1. 在瀏覽器開啟 `http://localhost:3000/ai-chat`。
2. 選擇 Agent 並在輸入框送出訊息。
3. 觀察回覆透過 SSE（`GET /sessions/{id}/stream`）即時串流並寫入 `ItemLog`。

![唯讀工具呼叫後的對話頁：回覆、工具結果表格與對話清單。](../images/walkthrough-01-chat-reply.png)

## 3. 核准寫入工具呼叫

1. 觸發任一寫入工具（`readOnly: false`）。
2. Run 會暫停於 `waiting_approval` 並顯示核准卡片。
3. 點擊 **Allow** 或 **Deny** 送出 `POST /sessions/{id}/tool-calls/{callId}/decision`。
4. 選擇 **Allow** 時，後端只會執行該工具一次並續跑 Run。

![寫入工具的核准卡片，顯示實際輸入與 Allow、Deny 按鈕。](../images/walkthrough-02-approval-card.png)

## 4. 使用側邊面板與實體頁分頁

1. 前往任一 Catalog 實體頁面。
2. 開啟實體頁上的 **AI Chat** 分頁，或切換側邊浮動對話面板。
3. 後端會透過 Catalog Context Provider 自動注入目前的實體參考。

![實體頁上的側邊對話面板，訊息帶有該實體的標籤。](../images/walkthrough-03-floating-panel.png)

![實體頁的 AI Chat 分頁，列出該實體的對話。](../images/walkthrough-04-entity-tab.png)

長任務會在對話中顯示一張會自己更新的進度卡片：

![長任務進度卡片，狀態為 Working。](../images/async-task-card-working.png)

![長任務進度卡片，狀態為 Completed，附有報告摘要。](../images/async-task-card-completed.png)

## 下一步

- 依 [01 — 安裝前後端與設定 LLM](user-guide/01-install-and-connect.md) 將外掛安裝至你的 Backstage 應用。
- 閱讀 [架構說明](architecture.md) 了解九個公開套件的分層。
