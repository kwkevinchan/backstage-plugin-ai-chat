[English](../../user-guide/15-use-chat.md) | 繁體中文

# 15 — 使用對話畫面

## 你要做的事

在對話主頁、側邊浮動面板與實體頁分頁使用 AI Chat：送出訊息、用起始卡片、選擇模型與推理強度、看 context 用量、看工具結果、核准或拒絕、停止、排隊、插入訊息、開關工具集，以及附上圖片和引用。

## 前提

- 管理者已完成 [01 — 安裝前後端與連接模型](01-install-and-connect.md)，而且你已登入 Backstage。
- 若要附圖，管理者必須設定 `aiChat.llm.images: true`。預設值是 `false`。

## 步驟

### 在主頁送出訊息

1. 開啟對話主頁。預設路徑是 `/ai-chat`。左邊是對話清單，右邊是目前的對話。

   ![空白的對話主頁：左邊是對話清單，中間是說明，下方是輸入框。](../../images/chat-01-home-empty.png)

2. 在輸入框輸入訊息。按 Enter 或 **Send** 送出。按 Shift+Enter 換行。
3. 一則訊息最多 8000 個字元。輸入後，輸入框顯示字數，例如 `12 / 8,000`。超過上限時，**Send** 停用，輸入框下方出現提示。
4. 等待回覆。回覆逐字出現。

### 用空白頁的起始卡片

管理者設了 `quickPrompts` 時，空白的對話頁在說明文字下方顯示卡片。每張卡片有標題和說明。同一 `category` 的卡片放在一起，分類標題是那個值。選一張卡片就送出它的 `prompt`，並開始這個對話。

不設 `quickPrompts` 或設成空清單時，空白頁只有說明文字，沒有卡片。卡片由管理者在 [02 — 設定 Agent](02-configure-agents.md) 設定。

### 選擇模型與推理強度

輸入框的工具列在符合條件時多兩個選單。Run 進行中，兩個選單都停用。使用外部 runtime 的 Agent 不顯示這兩個選單。

1. **Model**：這個 Agent 允許的模型多於一個時才出現。選項是模型的顯示名稱，沒有名稱時是模型 id。管理者用 `allowedModels` 設定，見 [02 — 設定 Agent](02-configure-agents.md)。
2. **Reasoning effort**：選中的模型設了 `reasoning: true` 時才出現。選項是 **Reasoning: Default**、**Reasoning: Low**、**Reasoning: Medium**、**Reasoning: High**。Default 不送推理強度，模型用自己的預設。管理者在 [01 — 安裝前後端與連接模型](01-install-and-connect.md) 為模型開啟 `reasoning`。

### 看 context 用量

模型回報過 token 用量之後，輸入框工具列出現一個圓環和百分比。輔助名稱以 `Context usage:` 開頭，提示文字是最近一次模型呼叫的輸入 token、預算，以及百分比。還沒有任何呼叫回報用量時，這個指示不顯示。

預算是選中模型的 `contextWindow`。該模型沒設 `contextWindow` 時，用 `aiChat.context.tokenBudget`。見 [01 — 安裝前後端與連接模型](01-install-and-connect.md) 和 [02 — 設定 Agent](02-configure-agents.md)。

### 看工具結果

模型可以呼叫工具。每個工具呼叫在對話中是一張卡片。

1. 看卡片右上方的狀態：

   | 狀態                     | 意思                             |
   | ------------------------ | -------------------------------- |
   | **Waiting for approval** | 工具等你決定                     |
   | **Allowed**              | 你已允許，工具尚未開始           |
   | **Running**              | 工具正在執行                     |
   | **Done**                 | 工具執行完成                     |
   | **Failed**               | 工具執行失敗                     |
   | **Denied**               | 你拒絕了這個呼叫                 |
   | **Blocked**              | 系統擋下這個呼叫，卡片寫出原因   |
   | **Result unknown**       | 工具可能已執行，但結果沒有存下來 |
   | **More info needed**     | 委派計畫還需要你補資料           |
   | **Did not run**          | Run 結束時，這個呼叫還沒執行     |

2. 卡片預設收合。若工具外掛提供專用的結果畫面，對話在卡片下方顯示它，例如表格。
3. 點卡片展開。**Input** 是呼叫時的輸入。**Output** 是工具的結果。若輸出太長，標題寫 `Output (cut: the first part of N characters)`。若工具失敗，標題是 **Error**。

   ![展開的工具卡片：Input、Output，以及卡片下方的結果表格。](../../images/chat-03-tool-expanded.png)

4. 回覆下方的小字說明這次回覆用了幾個 Step、幾次工具呼叫，以及花了多少時間。
5. 點 **What the model saw**，看每個 Step 中模型讀到的內容。只有對話的擁有者看得到它。

### 檢視與編輯圖表

- **Mermaid 圖表**：回覆裡的 Mermaid 程式碼區塊會直接繪製成圖表。可按 **Diagram** 與 **Code** 切換圖表與原始碼、按 **Copy** 複製原始碼、用縮放按鈕（**Zoom in**、**Zoom out**、**Reset zoom** 或雙擊圖表）與拖曳平移檢視，並可按 **Fullscreen** 全螢幕檢視（按 Esc 或 **Close fullscreen** 離開）。
- **Excalidraw 圖表**：工具結果回傳的 Excalidraw 圖表支援縮放、拖曳平移與 **Fullscreen**。按 **Edit** 可開啟互動編輯器（**Apply & close** 保留畫面上的修改，**Cancel** 放棄），按 **Download .excalidraw.svg** 可下載圖檔。

### 核准或拒絕

會改變系統的工具，以及工具政策要求先問的工具，會在執行前等你核准。

1. 找到標示 **Waiting for approval** 的卡片。**Input that will run, exactly as shown** 是即將執行的輸入。
2. 看輸入。按 **Allow** 執行，或按 **Deny** 不執行。

   ![等待核准的卡片：顯示輸入，以及 Allow 與 Deny 按鈕。](../../images/chat-04-approval-waiting.png)

3. 按 **Allow** 後，卡片寫出 `Allowed by <使用者> at <時間>.`。工具執行，Run 繼續。

   ![核准後的卡片：狀態是 Done，卡片寫出核准的人與時間。](../../images/chat-05-approval-allowed.png)

4. 按 **Deny** 後，卡片寫出 `Denied by <使用者> at <時間>.`。工具不執行。模型收到拒絕的結果，並說明沒有做任何事。

   ![拒絕後的卡片：狀態是 Denied，模型說明沒有執行。](../../images/chat-06-approval-denied.png)

規則：

- 只有對話的擁有者可以核准。
- 對話清單中，等待核准的對話有 **Waiting for approval** 標籤。
- 若你沒有在 `aiChat.approvalTimeoutSeconds` 秒內決定，Run 結束，呼叫不執行。卡片寫 `Approval expired before the call ran.`。預設是 86400 秒。
- 若設了 `aiChat.writesPerMinute`，超過上限的寫入呼叫不執行，即使你已核准。

### 停止

1. Run 進行中，按輸入框右下的 **Stop**。
2. 對話顯示 `The last run stopped before it gave an answer.`，旁邊有 **Retry** 按鈕（外部執行環境的 Agent 或剛複製的對話則顯示 **Send the message again**）。按它即可重試。
3. 若你在等待核准時按 **Stop**，還沒決定的呼叫標示 **Did not run**。

按 Esc 不會停止 Run。

![停止後的對話：顯示 The last run stopped before it gave an answer。](../../images/chat-09-stopped.png)

### 重新回答（Retry）

按 **Retry** 可用同一個問題和已經查到的工具結果，請模型重新回答，不會重跑已經做完的工具。

- 正常答完時，最後一則回答的動作列在 **Copy**、**Fork from here** 旁邊會有 **Retry**。
- Run 失敗或被截斷時，對話最下方只會出現一則說明和 **Retry** 按鈕（動作列不再放第二個）。
- 按下 **Retry** 後，舊的回答會收進預設收合的 **Previous answer**，下面出現 **Retried** 分隔線，新的回答接在下方。工具區塊不變。
- **Retry** 沿用上一個 Run 的模型和推理強度；要換模型請送一則新訊息。
- **已知行為：** 按 **Retry** 之後，舊的回答就不再送給模型，即使新的回答失敗也一樣；你可以再按一次 **Retry**。
- Run 進行中、被分享或過期的對話、外部執行環境的 Agent，以及剛複製出來的新對話不提供 **Retry**（後兩者在 Run 中斷時保留 **Send the message again**）。

### 在 Run 進行中送訊息：插入與佇列

Run 進行中，輸入框仍可輸入。有兩種送法。

1. 按 Enter：**插入訊息**。訊息進入同一個 Run。模型在下一個 Step 讀到它。
2. 這則訊息以淡色氣泡接在對話底部（輸入框和佇列上方），標示 `Waiting to be read`。模型讀到後，訊息移入對話。
3. 按 Ctrl+Enter（macOS 按 Cmd+Enter）或 **Queue**：**佇列**。訊息等 Run 結束後，才自動送出。
4. 佇列在輸入框上方顯示 `Queued (n)`。每則排隊的訊息有 **Edit**、**Delete** 圖示按鈕和 **Send now** 按鈕。排隊兩則以上時，另有 **Move up**、**Move down** 圖示按鈕。訊息帶著的頁面和引用，也以標籤顯示。排隊三則以上時，可以用 `Queued (n)` 旁的按鈕收合和展開清單。
5. 按 **Send now**，中斷目前這輪，把該則訊息立刻送出成新的 Run。其他排隊訊息留在佇列。Run 等待核准或佇列暫停時，這個按鈕也能用。

![佇列與插入的訊息：Queued (1) 列在輸入框上方，一則插入的訊息等著被讀。](../../images/chat-08-message-inserted.png)

規則：

- Run 在等待核准時，只能排佇列。輸入框上方寫 `An action waits for your decision. New messages can only be queued; they are sent when the run ends.`，主要按鈕改名為 **Queue**。
- 每個 Run 最多插入 5 則訊息。設定鍵是 `aiChat.input.insert.maxPerRun`。
- 佇列最多 5 則訊息。設定鍵是 `aiChat.input.queue.maxMessages`。佇列滿時，畫面寫 `The queue is full: it holds at most 5 messages.`。
- 若 Run 沒有正常結束，佇列暫停，畫面寫 `Queue paused.` 和原因。按 **Continue**，佇列繼續。

### 開關工具集

1. 點輸入框上方的 `Toolsets (1 of 1 on)`。
2. 每個工具集有一個核取方塊。取消勾選，這個對話不再把該工具集的工具給模型。
3. 標示 `sends data out` 的工具集，會把資料送出組織。
4. Run 進行中，核取方塊停用。

![展開的工具集清單：每個工具集有一個核取方塊。](../../images/chat-10-toolsets.png)

在新對話中，先選工具集，再送第一則訊息。你能用哪些工具集，由管理者的設定和權限 `ai-chat.toolset.use` 決定。

### 附上圖片

1. 按 **Attach**，選擇圖片。你也可以把圖片拖進輸入框。
2. 支援 JPEG、PNG、WebP 和 GIF。一則訊息預設最多 4 張，每張預設最多 5 MB。
3. 上傳完成後，輸入框顯示縮圖和 **Remove**。按 **Remove** 移除圖片。
4. 送出訊息。圖片顯示在訊息上方。

圖片會送到模型伺服器。若伺服器在組織外，圖片也會離開組織。

### 加上引用

輸入框上方的清單 `Sent with the message` 列出訊息會帶的內容。

1. **Page** 標籤是你目前所在的頁面。模型靠它知道你在看什麼。按標籤上的 `×`，這則訊息送出時不自動附帶頁面。按 `＋ Current page`，加回頁面。
2. 按 **Add reference**，選一個項目：**Current page**、**Catalog entity**，或其他外掛提供的來源。

   ![Add reference 選單：Current page、Catalog entity 與外掛提供的來源。](../../images/chat-11-reference-menu.png)

3. 選 **Catalog entity**，在搜尋框輸入名稱或標題，再點要加的實體。

   ![Catalog entity 選擇器：搜尋 payments 的結果。](../../images/chat-12-reference-picker.png)

4. 實體標籤出現在清單中。按標籤上的 `×` 移除它。
5. 送出訊息。引用顯示在訊息上方。

![帶有一張圖片與一個實體引用的草稿。](../../images/chat-13-draft-with-image-and-reference.png)

![送出後的訊息：圖片和實體引用顯示在訊息上方。](../../images/chat-14-message-with-image-and-reference.png)

規則：

- 一則訊息最多 5 個引用。設定鍵是 `aiChat.input.references.maxPerMessage`。達到上限時，畫面寫 `A message carries at most 5 references.`。
- 後端用你的身分讀取實體。若你不能讀它，標籤顯示 `Not readable`。
- 分享對象看得到訊息上的引用。
- `aiChat.input.pageSnapshot.enabled` 預設是 `true`。在對話主頁以外送出、插入或排入佇列時，目前頁面的引用帶著頁面的可見大綱，長度不超過 `maxChars`（預設 6000）。在對話主頁不擷取這份大綱。設成 `false` 時只帶路徑和實體引用。標準 Catalog（`/catalog/<namespace>/<kind>/<name>`）與 TechDocs（`/docs/<namespace>/<kind>/<name>`）頁面會自動從路徑辨識實體引用。管理者在 [09 — 設定圖片附件與訊息輸入的上限](09-attachments-and-input.md) 設定。
- 按 `×` 移除 **Page** 標籤後，送出、插入或排入佇列的訊息不帶頁面，`read_current_page` 對這則訊息沒有內容可讀。設 `aiChat.policy.read_current_page: ask` 時，若你在非對話頁點選 **Allow**，AI Chat 仍會擷取目前頁面。
- 停留在同一個頁面情境（路徑、白名單 `queryParams`、實體引用、標籤、`actions` 與 `data` 皆相同）連續發問時，不會把同一頁的資訊與大綱重複送給模型，同頁出現新的警示或對話框也不會自動觸發重送；其中任一欄位改變，或較早的訊息被摘要或依 token 預算裁掉時，視窗內該頁的第一則訊息會重新帶上頁面資訊。

### 管理對話清單

1. 對話清單的每一列有四個按鈕：釘選、重新命名、封存、刪除。使用滑鼠時，指到該列才顯示按鈕。使用觸控裝置時，按鈕一直顯示。
2. 釘選的對話排在最上面。
3. 在 **Search conversations** 輸入文字，依標題搜尋。
4. 開啟 **Show archived**，在 `Archived` 區看封存的對話。按該列的取消封存按鈕，把對話移回清單。
5. 按刪除按鈕，會出現 `Delete conversation?`。選 **Cancel**、**Archive instead** 或 **Delete permanently**。永久刪除會一起刪掉所有訊息和附件，無法復原。
6. 若對話有等待中的核准，封存會取消這個核准。畫面先問你，按 **Archive and cancel approval** 才封存。對話還有進行中的背景委派時不能封存，伺服器回 409 `DelegationAlreadyActive`。請先停止委派，或等它完成。
7. 清單列的標籤顯示對話現況：**Processing**、**Waiting for approval**、**New reply**。
8. 清單太長時，按 **Load more**。
9. 若對話只是為了上傳圖片而建立，而且還沒有訊息、標題和進行中的 Run，清單不顯示它。送出第一則訊息後，它才出現。你目前開啟的對話一定在清單中。

![對話清單：一個釘選的對話，以及 Archived 區的封存對話。](../../images/chat-15-session-list.png)

釘選或封存算一次變動，保存期限會從那一刻重新計算，但不會讓對話免於過期。詳見 [16 — 分享與複製對話](16-share-and-fork.md)。

### 追蹤背景任務

**Background tasks** 按鈕在對話清單上方，和 **Personal memories** 同一排；清單收合時在上方工具列；浮動面板則在面板的標頭列。有設定委派或非同步任務，或你已經有任務時才顯示。

1. 徽章顯示進行中和待處理的任務數。有任務等你確認或核准時，顏色更醒目。
2. 按下按鈕。畫面列出你所有對話的計畫、委派和非同步任務，等你處理的排在最前面。
3. 用 **All**、**Pending confirm**、**Running**、**Waiting approval**、**Completed**、**Failed**、**Stopped** 篩選。
4. 每一列顯示目前步驟或最新摘要，以及任務開始至今的時間。按對話標題開啟該對話。**View workflow**、**View in Temporal UI** 或 **Open details** 開啟任務本身的頁面。
5. 直接在列上操作：對計畫按 **Authorize & start** 或 **Discard**，按 **Approve step** 或 **Reject step**，用 **Stop** 停止委派，對非同步任務按 **Refresh** 或 **Re-authenticate**。

安裝這個畫面之前啟動的非同步任務，要等後端讀到它的狀態後才會出現，例如任務還在執行時，你開啟它所在的對話。

### 使用浮動面板

1. 在掛載了面板的頁面，右邊緣有 **AI chat** 分頁鈕。按它開啟面板。在對話主頁不顯示這個鈕。

   ![實體頁右邊緣的 AI chat 分頁鈕。](../../images/chat-22-panel-closed.png)

2. 面板一次顯示一個對話。**Switch conversation** 列出最近的 20 個對話。**New chat** 開新對話，**Open in full page** 在對話主頁開啟這個對話。輸入、核准、停止、佇列、工具集與引用的用法和主頁相同。
3. 面板的訊息帶著你所在的頁面。

   ![實體頁上的浮動面板：回覆、工具結果表格，以及帶有實體頁標籤的輸入框。](../../images/chat-23-floating-panel.png)

4. 按 **Close** 或 Esc 關閉面板。對話和進行中的 Run 繼續存在。面板沒有釘選（**Pin AI chat panel**）時，點面板外面也會關閉。

### 使用實體頁分頁

1. 開啟實體頁，按 **AI CHAT** 分頁。
2. 分頁列出綁定這個實體的對話。你可以搜尋、釘選、重新命名和封存。
3. 按 **New chat**，開啟主頁的新對話，並綁定這個實體。模型知道你在問哪個實體。
4. 按清單中的一列，開啟該對話。

![實體頁的 AI CHAT 分頁：列出綁定這個實體的對話。](../../images/chat-24-entity-tab.png)

### 詢問另一個 Session

管理員開啟
[`aiChat.conversations.crossSession`](../reference/configuration.md) 之後，你可以
在一個聊天裡問另一個聊天知道的事，例如「問我的 release Session 還剩哪些檢查」。
出現卡片時核准 `ask_session`。如果另一個 Session 也需要核准，打開回答裡附的連結，
到那邊決定。

## 結果

你可以在主頁、浮動面板和實體頁分頁與 AI Chat 對話。空白頁可以有起始卡片。允許多於一個模型時可以切換模型。模型開啟推理時可以選推理強度。模型回報用量後可以看到 context 用量。你看得到每個工具呼叫的輸入與結果。會改變系統的工具，在你核准後才執行。在對話主頁以外，目前頁面的引用可以帶著頁面大綱。

## 出問題時

- 若沒有 **Attach** 按鈕，管理者尚未設定 `aiChat.llm.images: true`。
- 若 **Send** 停用，檢查三件事：訊息是否是空的、是否超過 8000 個字元、圖片是否還在上傳。
- 若看不到 `Toolsets`，你沒有可用的工具集。請管理者檢查 `aiChat.toolsets` 和權限 `ai-chat.toolset.use`。
- 若卡片標示 **Blocked**，讀卡片上的原因。工具政策見 [06 — 設定工具政策、核准與寫入次數上限](06-tool-policy-and-approvals.md)。
- 若佇列顯示 `Queue paused.`，先看原因，再按 **Continue**。
- 若 **Stop** 沒有效果，請管理者確認你有權限 `ai-chat.run.cancel`。
- 若實體頁分頁沒有帶入實體，確認元件在 Backstage 的 `EntityProvider` 之內。
- 若空白頁沒有起始卡片，管理者沒有設定 `quickPrompts`，或清單是空的。見 [02 — 設定 Agent](02-configure-agents.md)。
- 若沒有 **Model** 選單，這個 Agent 只允許一個模型，或它使用外部 runtime。見 [02 — 設定 Agent](02-configure-agents.md)。
- 若沒有 **Reasoning effort** 選單，選中的模型沒有 `reasoning: true`。見 [01 — 安裝前後端與連接模型](01-install-and-connect.md)。
- 若還沒看到 context 用量，還沒有模型呼叫回報 token 用量。
- 若目前頁面的引用沒有頁面大綱，你在對話主頁、`pageSnapshot.enabled` 是 `false`，或這個頁面沒有可擷取的標題或內容。見 [09 — 設定圖片附件與訊息輸入的上限](09-attachments-and-input.md)。

---

上一篇：[14 — 排查常見問題](14-troubleshoot.md) ｜ 下一篇：[16 — 分享與複製對話](16-share-and-fork.md) ｜ 回到[使用手冊索引](README.md)
