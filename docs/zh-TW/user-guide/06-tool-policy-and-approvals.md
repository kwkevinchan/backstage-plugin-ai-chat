[English](../../user-guide/06-tool-policy-and-approvals.md) | 繁體中文

# 06 — 設定工具政策、核准與寫入次數上限

## 你要做的事

決定模型呼叫工具時，工具直接執行、先等使用者核准，還是完全不准。你用工具政策 `aiChat.policy` 指定個別工具的規則，用 `aiChat.writesPerMinute` 限制每位使用者每分鐘的寫入次數，用 `aiChat.approvalTimeoutSeconds` 決定核准最多等多久。

**什麼時候用**

- 某個唯讀的工具會讀到敏感資料，你要使用者每次都先確認（`ask`）。
- 某個工具不能讓模型使用，但它和其他工具在同一個工具集裡（`deny`）。
- 要限制一位使用者在短時間內改太多東西，例如連續重啟服務（`writesPerMinute`）。
- 使用者常常不回應核准，你要等待中的 Run 早一點結束，或讓它等更久（`approvalTimeoutSeconds`）。

**什麼時候不要用**

- 要讓模型完全看不到一整組工具：用工具集，見 [03 — 把 Backstage action 做成工具集](03-add-backstage-actions.md)。
- 要決定「哪些使用者能用哪個工具集」：用 `ai-chat.toolset.use` 權限，見 [07 — 用權限政策控制讀取、停止與工具集](07-configure-permissions.md)。
- 要讓會改東西的工具不經核准就執行：沒有設定可以做到。不是唯讀的工具一律要核准，`allow` 對它沒有作用。
- 要限制 Step 數、工具呼叫次數或逾時：見 [08 — 設定 Run 的上限](08-set-limits.md)。

## 前提

- 已完成 [03 — 把 Backstage action 做成工具集](03-add-backstage-actions.md)，知道要管的工具 id。MCP 工具的 id 是 `<prefix>:<工具名稱>`，見 [04 — 連接 MCP server](04-connect-mcp-servers.md)。
- 名詞見[名詞表](../glossary.md)：工具政策、核准、唯讀、egress、等待核准、寫入次數上限。

## 步驟

1. 先看預設規則。不設 `aiChat.policy` 時，後端依工具本身的標記決定：

   | 工具                           | 不設工具政策 | 設 `allow`               | 設 `ask` | 設 `deny`              |
   | ------------------------------ | ------------ | ------------------------ | -------- | ---------------------- |
   | 唯讀，不在 `egress` 工具集     | 直接執行     | 直接執行                 | 要核准   | 不提供給模型，也不執行 |
   | 唯讀，在某個 `egress` 工具集裡 | 要核准       | 要核准，後端記 warn 訊息 | 要核准   | 不提供給模型，也不執行 |
   | 不是唯讀                       | 要核准       | 要核准，後端記 warn 訊息 | 要核准   | 不提供給模型，也不執行 |

   - Backstage action 只有自己標了 `readOnly: true` 時才算唯讀。
   - MCP 工具只有符合 `aiChat.mcpServers.<id>.readOnlyTools` 時才算唯讀。
   - `deny` 永遠優先。其他情況下，工具政策只能讓規則變嚴，不能變鬆。

2. 在 `app-config.yaml` 寫工具政策。鍵是完整的工具 id，值是 `allow`、`ask` 或 `deny`：

   ```yaml
   aiChat:
     policy:
       # 唯讀，但結果可能有敏感資料：每次都先問。
       dev-actions:list-services: ask
       # 和其他 action 在同一個工具集裡，但不讓模型使用。
       dev-actions:remove-service: deny
       # MCP 工具的 id 是 <prefix>:<工具名稱>。
       k8s-mcp:delete_pod: deny
   ```

   - 鍵不能有 `*`。後端遇到 `*` 會停止啟動，訊息是 `aiChat.policy.<鍵>: policy takes only a complete action id, not a pattern`。
   - 值不是 `allow`、`ask`、`deny` 時，後端停止啟動，訊息是 `aiChat.policy.<鍵> must be allow, ask or deny`。
   - 沒有列出的工具，照步驟 1 的「不設工具政策」那一欄。
   - 內建工具 `load_skill`、`update_plan` 和 `describe_portal` 也照工具政策處理。`describe_portal` 是唯讀工具，沒有設 `ask` 或 `deny` 時不需核准。設成 `ask` 時，核准後的回答只有預設頁面：見[入口網站說明](../reference/security.md#入口網站說明)。
   - 內建工具 `read_current_page` 也是唯讀：不需核准，讀取隨訊息儲存的頁面大綱。設成 `ask` 會顯示核准卡並重新擷取，設成 `deny` 不提供：見[頁面上下文](../reference/security.md#頁面上下文與-read_current_page)。

3. 若要限制寫入次數，設 `aiChat.writesPerMinute`：

   ```yaml
   aiChat:
     writesPerMinute: 20
   ```

   - 值是每位使用者每分鐘最多執行幾次「不是唯讀」的工具，包含 Backstage action 和 MCP 工具。
   - 同一位使用者的所有對話一起算。共用同一個資料庫的所有後端也一起算。
   - 值是 1 到 10000 的整數。不設時不限制。
   - 後端在工具真的要執行時才扣一次。使用者按 **Deny** 的呼叫不算。
   - 一分鐘是固定的時間區段，從整分開始。在兩個區段交界的前後，最多可能執行兩倍的次數。

4. 若要改核准的等待時間，設 `aiChat.approvalTimeoutSeconds`：

   ```yaml
   aiChat:
     approvalTimeoutSeconds: 3600
   ```

   - 值是 60 到 2592000（30 天）的整數。預設是 86400（1 天）。
   - 時間從 Run 進入 `waiting_approval` 開始算。
   - 後端每 30 秒檢查一次。所以時間到了之後，最多再過約 30 秒，Run 才結束。

5. 重新啟動後端。若工具政策對一個要核准的工具寫了 `allow`，後端在列出工具時記一則 warn 訊息，例如：

   ```text
   aiChat.policy sets dev-actions:restart-service to allow, but the action is not marked read-only; it still asks for approval
   ```

   看到這則訊息時，把那一行從 `aiChat.policy` 拿掉。它沒有作用。

6. 確認 `deny` 生效。呼叫 `GET /api/ai-chat/sessions/<對話 id>/tools`。被 `deny` 的工具不在清單裡。

7. 試一次核准。在本機的範例 app（見 [00 — 本機試跑](00-try-locally.md)）送出 `restart search`。腳本模型會呼叫 `dev-actions:restart-service`：

   1. 工具呼叫的卡片顯示輸入，以及 **Allow** 和 **Deny** 兩個按鈕。Run 停在 `waiting_approval`。
   2. 卡片寫出為什麼要核准。不是唯讀的工具寫 `This action changes something. It runs only after you approve it.`。工具政策設成 `ask` 的唯讀工具寫 `The policy of your administrator asks for your approval before this action runs.`。
   3. 按 **Allow**。後端用存下來的輸入執行工具，Run 繼續。

   畫面上的操作見 [15 — 使用對話畫面](15-use-chat.md)。

## 結果

- 被 `deny` 的工具不會給模型。模型仍然要求它時，那次呼叫不執行，結果是 `denied`，原因是 `policy`。
- 要核准的呼叫讓 Run 停在 `waiting_approval`。這時沒有後端在跑這個 Run，`runTimeoutSeconds` 也不計時。這個 Run 仍然算進 `runsPerUser`。
- 同一個 Step 裡所有要核准的呼叫都有決定之後，那個 Step 的呼叫才會執行。
- 只有對話的擁有者能核准。別人呼叫 `POST /api/ai-chat/sessions/<對話 id>/tool-calls/<呼叫 id>/decision` 時收到 404。權限政策不讓擁有者讀這個對話時，擁有者也收到 404。
- 核准後，工具用存下來的輸入執行，憑證是送出核准的那個請求的憑證。
- 工具執行前，後端用現在的工具政策再檢查一次。工具政策改成 `deny` 之後，已核准的呼叫也不執行，結果寫 `The policy no longer allows <工具 id>.`。
- 超過 `writesPerMinute` 時，那次呼叫不執行，即使已經核准。結果的狀態是 `error`，訊息是 `Not run: you reached the limit of <n> changes per minute. Try again in a minute.`。模型在下一個 Step 讀到這個結果，Run 繼續。
- 等待超過 `approvalTimeoutSeconds` 時：
  - Run 結束，狀態是 `expired`，結束原因是 `approval_timeout`。
  - 等待中的呼叫不執行。卡片寫 `Approval expired before the call ran.`。
  - 這個 Run 不再算進 `runsPerUser`。
  - 對話的佇列暫停。使用者按 **Continue** 才繼續送出。
  - 後端記一筆稽核事件 `run-approval-timeout`。若安裝了 `aiChatNotificationsModule`，擁有者會收到通知。

這一篇用到的鍵：

| 鍵                       | 預設值          | 說明                                                |
| ------------------------ | --------------- | --------------------------------------------------- |
| `policy.<工具 id>`       | 不設            | `allow`、`ask` 或 `deny`。鍵是完整的工具 id         |
| `writesPerMinute`        | 不限制          | 每位使用者每分鐘最多執行幾次不是唯讀的工具          |
| `approvalTimeoutSeconds` | `86400`（1 天） | Run 停在 `waiting_approval` 最多幾秒，60 到 2592000 |

完整的鍵見[設定參考](../reference/configuration.md)。核准的安全規則見[安全參考](../reference/security.md#寫入核准)。

## 出問題時

| 情況                                                                                            | 原因與處理方式                                                                                         |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 設了 `allow`，工具還是要核准                                                                    | 工具不是唯讀，或在 `egress` 工具集裡。後端記了 warn 訊息。這是設計好的行為，`allow` 對這種工具沒有作用 |
| 唯讀的工具要核准，但工具政策沒有列它                                                            | 工具在某個 `egress` 工具集裡，或 action 沒有標 `readOnly: true`。MCP 工具要符合 `readOnlyTools`        |
| 後端啟動失敗，訊息是 `... not a pattern`                                                        | 工具政策的鍵有 `*`。改成完整的工具 id。要排除一群工具，用工具集的 `exclude`                            |
| 後端啟動失敗，訊息是 `aiChat.writesPerMinute must be an integer from 1 to 10000, got ...`       | 值不在 1 到 10000 之間，或不是整數。不要限制時，拿掉這個鍵                                             |
| 後端啟動失敗，訊息是 `aiChat.approvalTimeoutSeconds must be an integer of at least 60, got ...` | 值小於 60。改成 60 以上                                                                                |
| 已核准的呼叫沒有執行，結果寫 `Not run: you reached the limit ...`                               | 使用者這一分鐘的寫入次數已經用完。等下一分鐘再請模型重做，或調高 `writesPerMinute`                     |
| 等待核准的 Run 自己結束了，狀態是 `expired`                                                     | 等待超過 `approvalTimeoutSeconds`。重新送訊息。需要時調高這個值                                        |
| 別的使用者看得到等待中的卡片，但不能核准                                                        | 只有擁有者能核准。被分享的人只能看                                                                     |

---

上一篇：[05 — 加入 Skill](05-add-skills.md) ｜ 下一篇：[07 — 用權限政策控制讀取、停止與工具集](07-configure-permissions.md) ｜ 回到[使用手冊索引](README.md)
