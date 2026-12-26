[English](../../user-guide/16-share-and-fork.md) | 繁體中文

# 16 — 分享與複製對話

## 你要做的事

把你的對話唯讀地分享給使用者、群組或所有登入者，取消分享，複製別人分享給你的對話，以及找回已過期的對話。

## 前提

- 你是要分享的對話的擁有者。
- 若要找回過期對話，管理者必須設定 `aiChat.retention.expired.store: s3`。設定方式見 [12 — 資料庫、保存期限與多個 replica](12-storage-retention-and-replicas.md)。

## 步驟

### 分享對話

1. 開啟要分享的對話。按右上方的 **Share**。展開 **Toolsets** 時，這個按鈕仍留在右上方。畫面出現 **Share conversation**。

   ![Share conversation 對話框：說明文字、Recipient、Mode，以及已建立的分享。](../../images/chat-16-share-dialog.png)

2. 在 **Share with** 保留 **Specific people or groups**，分享給一個使用者或一個群組。在 **Recipient** 用名稱搜尋對象。清單列出每個候選的名稱、kind 和 ref。管理者允許其他 Catalog kind 時，透過那個 kind 找到的候選會顯示該實體和最後的對象，例如 `Payments → Payments Team`。清單可以只用鍵盤操作：輸入名稱，用方向鍵移動，按 Enter 選取。按 **Change** 可以改選別的對象。你不能分享給自己。選好對象之前，**Create share** 不能按。沒有符合的結果時，清單顯示 `No match. You can only find entities that you can see in the catalog.`對象必須是你在 Catalog 看得到、而且 `aiChat.sharing.recipients` 允許的 User 或 Group。沒寫這個鍵時，任何 User 或 Group 都可以。不在 Catalog 的 ref 以前會被接受，現在會被拒絕。組織還沒把人員匯入 Catalog 時，改分享給所有登入者。管理者也可以允許其他 Catalog kind，用來找擁有者。分享存的是該實體 `ownedBy` 關係指向的使用者或群組，在你建立分享時決定。之後那個實體換了擁有者，分享不跟著改。
3. 在 **Mode** 選一種：
   - **Snapshot**：只分享建立分享當下為止的內容。這是預設值。
   - **Live updating**：分享隨對話更新，直到分享到期。
4. 選 **Specific people or groups** 時，**Include tool outputs** 預設勾選。取消勾選後，分享對象看不到任何工具輸出（對話框頂端在指定人模式下仍固定顯示 `Recipients will see tool outputs retrieved with your permissions.` 作為靜態提醒）。
5. 若 **Mode** 是 **Live updating**，還有兩個欄位：
   - **Include later tool outputs**：預設不勾選。不勾選時，分享之後新增的工具輸出不會分享。
   - **Expires in (hours)**：分享的存活時間。留空時使用預設值 24 小時。上限預設是 72 小時。
6. 若要分享給所有登入者，在 **Share with** 選 **Anyone signed in with the link**。這時不用選對象。能登入 Backstage 而且有連結的人都能讀這個對話，包括之後才加入的人。guest 使用者在這裡不算登入。選這一項時，**Include tool outputs** 預設不勾選，而且只有在勾選 **Include tool outputs** 時，對話框頂端才會顯示工具輸出權限提醒。若你自己改過 **Include tool outputs**，在兩個選項之間切換時會保留你的選擇。管理者設定 `aiChat.sharing.signedInUsers.enabled: false` 時，對話框不顯示這個選項。
7. 按 **Create share**。**Active shares** 清單出現新的一列。這一列顯示對象的名稱，旁邊保留 ref，例如 `Alice user:default/alice (snapshot, created <時間>)`，或顯示 `Anyone signed in with the link`。即時分享的那一列寫 `(live, expires <時間>)`。
8. 若對象是群組，對話框寫出警告：之後加入群組的人，也看得到這個對話。只有該群組的直接成員讀得到，除非登入設定會展開上層群組。子群組的成員不會只因為屬於子群組就讀得到。
9. 若有有效的即時分享，對話頂端出現 **Live sharing with:** 與對象清單。按對象旁的 **Stop** 停止分享。
10. 若要把對話的網址傳給分享對象，按對話框右上方的 **Copy link**。按鈕會變成 **Link copied**，持續 2 秒。連結是對話主頁的位址加上對話 id，例如 `https://<你的 Backstage 主機>/ai-chat/<對話 id>`。只有對話至少有一筆沒停止的分享時，才會顯示 **Copy link**，不分是給使用者、群組或所有登入者。分享清單還在載入時不顯示；沒有分享時也不顯示，因為對象打不開連結。已到期的即時分享仍算在內。分享清單載入失敗時，對話框會顯示錯誤。複製連結不會分享對話。只有分享允許時，對象才能開啟它。
11. 連結本身不帶權限：後端依開啟連結的人身分和分享來判斷。沒登入的人會先看到 Backstage 的登入頁。

![建立即時分享後，對話頂端的 Live sharing with 橫幅。](../../images/chat-17-live-sharing-banner.png)

### 更新或取消分享

1. 在 **Share conversation** 的 **Active shares** 清單找到該列。
2. 快照分享有 **Refresh** 按鈕。按它，把快照更新到現在。
3. 按 **Stop sharing**，取消分享。分享對象從下一個請求起就讀不到對話，得到的回應和不存在的對話一樣。已經顯示在對象畫面上的內容，要等對象重新整理才會消失。若你停止了所有分享，**Copy link** 會消失。之後若再建立 **Anyone signed in with the link** 的分享，以前拿到連結的人又打得開。
4. 即時分享到期時，內容停在到期的那一刻。分享對象仍讀得到，直到你按 **Stop sharing**。

### 分享對象看得到什麼

分享對象只能讀。他們不能送訊息，也不能核准或拒絕。

| 項目                   | 分享對象看得到嗎                                            |
| ---------------------- | ----------------------------------------------------------- |
| 訊息、回覆、計畫       | 看得到，範圍受分享的範圍限制                                |
| 訊息上的引用           | 看得到，即使沒有分享工具輸出                                |
| 工具輸出               | 依分享設定。範圍之外的工具結果只剩狀態，輸出是 `not shared` |
| 推理內容               | 看不到。任何分享都不含推理內容                              |
| **What the model saw** | 看不到                                                      |
| 佇列                   | 看不到                                                      |
| 對話之後的新內容       | 快照分享看不到。即時分享看得到，直到到期                    |

工具輸出是用你的權限取得的。分享前，確認你願意讓對象看到這些內容。

### 開啟被分享的對話

1. 向擁有者要對話的網址。有分享時，擁有者可以在 **Share conversation** 按 **Copy link** 複製。格式是 `/ai-chat/<對話 id>`。被分享的對話不會出現在你自己的對話清單。
2. 開啟網址。對話頂端有橫幅：
   - `Shared snapshot (<時間>) — read-only`
   - `Shared live conversation (expires <時間>) — read-only`
3. 頁面沒有輸入框。你只能讀，或複製。

![被分享的對話：頂端的橫幅寫 Shared snapshot — read-only，右側有 Copy to my sessions。](../../images/chat-18-shared-view.png)

### 複製或分岔對話

1. 要從自己的整條對話複製出新對話，在對話工具列的 **Share** 旁按 **Fork**。建立過程中按鈕會顯示 `Forking…`。
2. 要從特定一則歷史訊息往下開新分岔，在任一已保存的使用者訊息或已完成回覆下方按 **Fork from here**。新對話只會複製到該則訊息為止的內容與圖片。
   - 被分享的唯讀對話也會顯示 **Fork from here**。新對話只包含分享範圍內你看得到的內容，到該則訊息為止。
   - Run 還在進行時，**Fork** 和 **Fork from here** 只會複製已經保存的項目。
3. 在被分享的對話或過期對話的橫幅，按 **Copy to my sessions**。按鈕顯示 `Copying…`。
4. 複製完成後，畫面自動開啟新的對話。新對話的擁有者是你。
5. 在新對話中繼續提問。

![複製出來的新對話：只有使用者訊息與模型回覆，沒有工具卡片。](../../images/chat-19-copied-conversation.png)

複製的範圍：

- 複製：使用者訊息、模型回覆、計畫，以及這些訊息上的圖片。
- 不複製：工具呼叫、工具結果、核准、摘要、推理內容、Retry 的複本和被 Retry 取代的舊回答（如果分岔點在 Retry 之前，舊回答仍會保留）、佇列和分享。
- 在被分享的對話中，對象看得到 **Previous answer**、**Retried** 和新的回答，看不到失敗或截斷的說明，也沒有 **Retry** 按鈕。
- 分享對象複製時，只複製他們看得到的部分。
- 新對話保留原對話中你能用的工具集。若沒有，使用預設工具集。
- 新對話在你能讀該實體時，保留實體綁定。
- 新對話在 Agent 仍存在時，保留原 Agent。否則使用預設 Agent。

複製出去的訊息、計畫、圖片、引用和發送頁面，無法收回。分享對話框也有這項警告。

### 找回過期對話

1. 對話超過保存期限沒有變動時，系統會刪除它。設定鍵是 `aiChat.retention.days`，預設是 90 天。系統每小時清理一次。
2. 釘選或封存算一次變動，保存期限從那一刻重新計算。
3. 若對話有尚未結束的 Run，系統保留它，直到 Run 結束。
4. 若 `aiChat.retention.days` 是 0，系統不刪除任何對話。
5. 設了 `aiChat.retention.expired.store: s3` 時，系統在刪除前把對話存進 S3。對話清單上方出現兩個分頁：**Conversations** 與 **Expired**。
6. 按 **Expired**。每一列寫 `Expired <日期>`。清單太長時，按 **Load more**。

   ![Expired 分頁：列出已過期的對話。](../../images/chat-20-expired-list.png)

7. 按一列，開啟過期對話。頂端的橫幅寫 `Expired conversation (removed <時間>) — read-only`。
8. 按 **Copy to my sessions**，把它複製成新對話。新對話不含圖片，因為過期對話不保存圖片的內容。

![過期對話：唯讀，橫幅右側有 Copy to my sessions。](../../images/chat-21-expired-view.png)

系統不會刪除 S3 中的物件。要定期清除，請在儲存桶設定生命週期規則。

## 結果

你可以分享對話、取消分享，並看到分享對象能看什麼。你可以把被分享的對話和過期對話複製成自己的新對話。

持續更新的分享，每個正在看的人在 Run 執行中大約每秒查一次資料庫。分享給所有登入者、又很多人同時看時，負載會跟著人數增加。

## 出問題時

- 若沒有 **Share** 按鈕，你開啟的是別人分享給你的對話。只有擁有者能分享。
- 若建立即時分享失敗，管理者可能設定了 `aiChat.sharing.live.enabled: false`。
- 若建立「所有登入者」的分享失敗，管理者可能設定了 `aiChat.sharing.signedInUsers.enabled: false`。
- 若 **Expires in (hours)** 出現錯誤，輸入 1 到 `aiChat.sharing.live.maxHours` 的整數。預設上限是 72。
- 若 **Copy link** 顯示 `Could not copy the conversation link.`，表示瀏覽器不允許存取剪貼簿。請改從瀏覽器的網址列複製網址。
- 若分享對象讀不到對話，檢查分享是否仍在 **Active shares** 清單中，以及對象是不是你選的那個人或那個群組的成員。
- 若沒有 **Copy link** 按鈕，表示對話沒有尚未停止的分享，或分享清單載入失敗。建立一筆分享，或關閉對話框再重新開啟。
- 若建立分享時說對象不在 Catalog，或不被管理者允許，表示這個 ref 不在 Catalog、你看不到那個實體，或被 `aiChat.sharing.recipients` 排除。訊息不說是哪一種。請詢問管理者；人員不在 Catalog 時，改分享給所有登入者。
- 若分享對象看不到工具輸出，檢查 **Include tool outputs** 是否勾選。即時分享也要檢查 **Include later tool outputs**。
- 若沒有 **Expired** 分頁，管理者尚未設定 `aiChat.retention.expired.store: s3`。
- 若 **Expired** 清單是空的，對話尚未超過保存期限，或過期時沒有存進 S3。

---

上一篇：[15 — 使用對話畫面](15-use-chat.md) ｜ 下一篇：[17 — 檢索目錄裡的知識](17-search-knowledge.md) ｜ 回到[使用手冊索引](README.md)
