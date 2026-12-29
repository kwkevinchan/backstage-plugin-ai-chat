[English](../../user-guide/13-notifications.md) | 繁體中文

# 13 — 通知被中斷的回覆

## 你要做的事

當一個 Run 被標成 `expired`，用 Backstage Notifications 通知對話的擁有者。使用者點通知，就回到那個對話，重新送出訊息。

Run 在下列三種情況被標成 `expired`：

| 情況                                             | 結束原因           |
| ------------------------------------------------ | ------------------ |
| 跑 Run 的後端沒有關機就停了，租約沒有續          | 租約過期           |
| Run 等待核准超過 `aiChat.approvalTimeoutSeconds` | `approval_timeout` |
| 後端關機時，Run 在 20 秒內沒有跑完               | `shutdown`         |

**什麼時候用**

- 使用者送出訊息後常常離開畫面，不會發現回覆中斷了。
- 你跑多個後端 replica，或常做滾動更新。
- 有需要核准的工具，使用者可能忘了決定。

**什麼時候不要用**

- Backstage 沒有安裝 Notifications：這個模組需要它。
- 要通知其他結果，例如 Run 完成、失敗或被停止：模組只通知 `expired`。

## 前提

- 已完成 [01 — 安裝前後端與連接模型](01-install-and-connect.md)。
- Backstage 已安裝 Notifications 的後端（`@backstage/plugin-notifications-backend`）。使用者要在 app 的通知畫面看到通知，app 也要裝 Notifications 的前端外掛。
- 名詞見[名詞表](../glossary.md#過期)：Run 被標成 `expired`。

## 步驟

1. 在 `packages/backend/src/index.ts` 註冊通知模組。`aiChatNotificationsModule` 是 `@kwkevinchan/backstage-plugin-ai-chat-backend` 匯出的另一個後端模組，不需要另外安裝套件：

   ```ts
   import { aiChatNotificationsModule } from '@kwkevinchan/backstage-plugin-ai-chat-backend';

   backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
   backend.add(aiChatNotificationsModule);
   backend.add(import('@backstage/plugin-notifications-backend'));
   ```

   沒有註冊這個模組時，聊天外掛不呼叫 Notifications。

2. 確認聊天頁在 app 裡的路徑。通知的連結是 `aiChat.notifications.linkPath`、`/` 和對話 id。預設的路徑是 `/ai-chat`。聊天頁在 `<路徑>/<對話 id>` 開啟那個對話。

3. 若 app 把聊天頁掛在別的路徑，例如舊前端系統的 `<Route path="/assistant" element={<AiChatPage />} />`，設定 `linkPath`：

   ```yaml
   aiChat:
     notifications:
       linkPath: /assistant
   ```

   - `linkPath` 必須以一個 `/` 開頭，不能以 `//` 開頭。
   - 結尾的 `/` 會被去掉。
   - 這個鍵在啟動時讀一次。

4. 重新啟動後端。

## 結果

- 一個 Run 被標成 `expired` 時，對話的擁有者收到一則通知：

  | 欄位   | 內容                                                                                                                                |
  | ------ | ----------------------------------------------------------------------------------------------------------------------------------- |
  | 收件人 | 對話擁有者的使用者實體                                                                                                              |
  | 標題   | `AI chat reply interrupted`                                                                                                         |
  | 說明   | 對話有標題時：`The response in "<標題>" was interrupted. Open the conversation to send your message again.`；沒有標題時省略標題那段 |
  | 連結   | `<linkPath>/<對話 id>`，對話 id 經過 URL 編碼                                                                                       |
  | 主題   | `ai-chat`                                                                                                                           |

- 一次排程或一次關機裡，同一個對話只收到一則通知。
- 三種結束原因用同一段文字。
- 文字用擁有者最後一次在這個對話送訊息時的 app 語言。聊天頁每次送訊息都帶上語言，後端存在對話上。`zh-TW` 的標題和說明是繁體中文。其他語言是英文；還沒有語言的對話也是英文，例如有這個功能之前的對話。對話標題不翻譯。
- 送不出去時，後端記錄 `Could not send an expired-run notification`，不重試。Run 的結果不受影響。
- 後端關機時，通知和其他結束處理一起等。沒有及時送完時，記錄 `The expired-run notifications did not finish in <ms> ms at shutdown`。
- 指標 `ai_chat.notification.sent` 依 `result` 和 `reason` 計算送出的通知。`reason` 是 `lease_expired`、`approval_timeout` 或 `shutdown`。見[可觀測性](../observability.md)。
- 通知只帶標題、說明和連結，不帶訊息內容。

這一篇用到的鍵：

| 鍵                              | 預設值     | 說明                                               |
| ------------------------------- | ---------- | -------------------------------------------------- |
| `aiChat.notifications.linkPath` | `/ai-chat` | 聊天頁在 app 裡的路徑。通知的連結是它加對話 id     |
| `aiChat.approvalTimeoutSeconds` | 86400      | 等待核准幾秒後 Run 被標成 `expired`。60 到 2592000 |

完整的鍵見[設定參考](../reference/configuration.md#分享保存期限附件與通知)。

## 出問題時

| 情況                                                                                                           | 原因與處理方式                                                                                                         |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 後端啟動失敗，訊息是 `aiChat.notifications.linkPath must be a path in the app that starts with one /, got ...` | `linkPath` 沒有以 `/` 開頭，或以 `//` 開頭。改成 app 裡的路徑，例如 `/ai-chat`                                         |
| Run 被標成 `expired`，但沒有任何通知                                                                           | 沒有註冊 `aiChatNotificationsModule`，或沒有安裝 Notifications 的後端                                                  |
| 記錄有 `Could not send an expired-run notification`                                                            | Notifications 的後端拒絕或沒有回應。檢查 Notifications 的後端有沒有啟動                                                |
| 點通知後開到「找不到頁面」                                                                                     | 聊天頁不在 `linkPath`。把 `linkPath` 改成 app 掛聊天頁的路徑                                                           |
| 點通知後，聊天頁讀不到對話（後端回 404）                                                                       | 對話已被使用者刪除，或已被保存期限刪除。見 [12 — 資料庫、保存期限與多個 replica](12-storage-retention-and-replicas.md) |
| 很多通知的 `reason` 是 `approval_timeout`（看指標）                                                            | 使用者沒有在 `approvalTimeoutSeconds` 內決定。這是預期的結果。要給更長的時間，提高 `approvalTimeoutSeconds`            |

---

上一篇：[12 — 資料庫、保存期限與多個 replica](12-storage-retention-and-replicas.md) ｜ 下一篇：[14 — 排查常見問題](14-troubleshoot.md) ｜ 回到[使用手冊索引](README.md)
