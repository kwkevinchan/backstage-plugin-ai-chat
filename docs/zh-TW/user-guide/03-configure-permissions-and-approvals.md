[English](../../user-guide/03-configure-permissions-and-approvals.md) | 繁體中文

# 03 — 設定權限、寫入核准與配額

## 你要做的事

啟用 Backstage 權限控管、強制寫入工具核准，並設定寫入頻率與並發上限。

## 前提

- 已在 `packages/backend` 啟用 Backstage Permission Framework。
- 已完成 [02 — 設定 Agent、Toolset、MCP 與 Skills](02-configure-agents-toolsets-and-skills.md)。

## 步驟

1. 在 `app-config.yaml` 設定 `aiChat.policy` 與配額上限：

   ```yaml
   aiChat:
     policy:
       default: ask
     writesPerMinute: 10
     runsPerUser: 2
     concurrentRunsLimit: 20
   ```

2. 從 `@kwkevinchan/backstage-plugin-ai-chat-common` 匯入三項權限至 Permission Policy：
   - `aiChatSessionReadPermission`（`ai-chat.session.read`）
   - `aiChatRunCancelPermission`（`ai-chat.run.cancel`）
   - `aiChatToolsetUsePermission`（`ai-chat.toolset.use`）
3. 依組織規範回傳 `AuthorizeResult.ALLOW` 或 `AuthorizeResult.DENY`。
4. 重新啟動後端並測試呼叫寫入工具（`readOnly: false`）。

## 結果

所有寫入工具都會讓 Run 暫停在 `waiting_approval`，直到 Session 擁有者針對該 `callId` 送出 `allow`。超出配額時後端會回傳 HTTP 429 或 HTTP 503。

## 出問題時

- 若寫入工具未跳出核准就直接執行，請確認工具描述子有明確標示 `readOnly: false`。
- 若受分享的使用者無法開啟對話，請同時檢查分享紀錄與 `ai-chat.session.read` 權限規則。

---

上一篇：[02 — 設定 Agent、Toolset、MCP 與 Skills](02-configure-agents-toolsets-and-skills.md) ｜ 下一篇：[04 — 使用主頁、側邊面板與實體頁分頁](04-use-chat-panel-and-entity-tab.md) ｜ 回到[使用手冊索引](README.md)
