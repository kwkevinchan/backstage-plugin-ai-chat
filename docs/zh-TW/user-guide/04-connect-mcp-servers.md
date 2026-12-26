[English](../../user-guide/04-connect-mcp-servers.md) | 繁體中文

# 04 — 連接 MCP server

## 你要做的事

把外部 MCP server 的工具加進聊天，和 Backstage action 並用。你要決定哪些工具開放、哪些工具算唯讀，以及怎麼防止 server 偷偷改掉工具的定義。

**什麼時候用**

- 要讓模型用組織內部或外部的文件搜尋、監控、票務等 MCP server。
- 這些工具不是 Backstage action，也沒有人要為它們寫 Backstage 外掛。

**什麼時候不要用**

- 要用的功能已經是 Backstage action：見 [03 — 把 Backstage action 做成工具集](03-add-backstage-actions.md)。
- 每位使用者要用自己的身分連到 MCP server：目前只能用設定檔的 `headers`，所有使用者共用同一組憑證。聊天沒有為 MCP server 實作 OAuth 或每位使用者自己的權杖。
- 你不信任那個 MCP server 的運營方：工具的描述和輸入格式都由 server 決定，並且會送給模型。先用 `allowTools` 縮小範圍，並用 `toolHashes` 固定你審過的定義。

## 前提

- 已完成 [01 — 安裝前後端與連接模型](01-install-and-connect.md)。
- MCP server 的位址（Streamable HTTP，或同一個網址的 SSE），或本機執行它的指令。
- 若 server 要憑證，備好憑證，並存在環境變數。
- 名詞見[名詞表](../glossary.md)：MCP server、MCP 工具、工具集、唯讀、egress、核准。

## 步驟

1. 在 `app-config.yaml` 的 `aiChat.mcpServers` 定義 server。鍵是 server id：

   ```yaml
   aiChat:
     mcp:
       boundarySecret: ${MCP_BOUNDARY_SECRET}
     mcpServers:
       docs:
         url: https://mcp.example.com/mcp
         headers:
           Authorization: Bearer ${MCP_DOCS_TOKEN}
         timeoutSeconds: 30
         allowTools: ['get_*', 'search_*', 'update_*']
         denyTools: ['update_secret*']
         readOnlyTools: ['get_*', 'search_*']
   ```

   - 每個 server 要設 `url` 或 `command`，不能兩個都設，也不能都不設。
   - `url` 必須是 `http:` 或 `https:`。後端先用 Streamable HTTP 連線。server 不接受時，用同一個網址改試 SSE。
   - `headers` 的值是機密值。用 `${環境變數}` 帶入，不要寫死。它們每個請求都會送出，所有使用者共用。
   - `timeoutSeconds` 是連線或一次工具呼叫的等待秒數，整數，1 到 600，預設 30。

2. 決定哪些遠端工具開放。`allowTools` 和 `denyTools` 的樣式比對的是遠端的工具名稱，`*` 代表任意字元：

   - 不設 `allowTools`：開放所有沒被 `denyTools` 擋掉的工具。
   - `allowTools: []`：不開放任何工具。
   - 工具同時符合 `allowTools` 和 `denyTools`：`denyTools` 勝出，工具不開放。
   - 開放的範圍要盡量小。不在 `allowTools` 的工具，後端不列出、不檢查輸入，也不會執行。

3. 決定哪些工具算唯讀。`readOnlyTools` 列出你確定只讀不寫的遠端工具名稱樣式。唯讀的 MCP 工具直接執行。其他 MCP 工具一律要使用者核准。

   MCP server 自己宣告的 `readOnlyHint` 或 `destructiveHint` 只會顯示在工具描述和後端記錄，不會讓工具變成唯讀。只有 `readOnlyTools` 能做到。

4. 把 MCP 工具放進工具集。MCP 工具的 id 是 `<prefix>:<遠端工具名稱>`。`prefix` 不設時是 server id，所以上例的工具 id 是 `docs:get_page`、`docs:search_pages`。在 `aiChat.toolsets` 用這個 id 比對：

   ```yaml
   aiChat:
     toolsets:
       docs:
         title: Documentation (MCP)
         actions: ['docs:*']
         default: true
         egress: true
   ```

   - 不在任何工具集的 MCP 工具，不會給模型。沒設 `aiChat.toolsets` 時，隱含的 `default` 工具集包含所有工具，也包含 MCP 工具。
   - 如果 MCP server 在組織外面，設 `egress: true`。工具的輸入會送到那個 server，所以這個工具集的工具一律要核准，即使它們是唯讀。
   - `prefix` 只能用英文字母、數字、`-` 和 `_`，以英文字母開頭，最長 64 個字元，而且不同 server 的 `prefix` 不能相同。
   - 給模型的工具名稱會把 `:` 換成 `_`，名稱超過 64 個字元時會被縮短。所以 `prefix` 要短。

5. （建議）固定工具的定義。MCP server 決定工具的描述和輸入格式，兩者都會送給模型。server 之後若偷偷改了描述，可能夾帶惡意指示。後端會對每個工具算一次 SHA-256 雜湊：

   - 第一次看到某個工具時，後端把它的定義當作基準，並在 `info` 記錄印出 `MCP server <id> tool <名稱> definition sha256:<雜湊>`。
   - 之後定義變了，預設（`onToolChange: block`）會停止提供這個工具，直到定義改回基準。`onToolChange: warn` 則記錄這次變更，並接受新的定義。
   - 基準只存在記憶體。後端重啟後，後端會信任 server 當時提供的定義。
   - 要避免這一點，設 `toolHashes`：把你審過的雜湊貼進來。設了 `toolHashes` 之後，只有名單內、而且雜湊符合的工具會開放，沒列的工具也不開放。

   ```yaml
   aiChat:
     mcpServers:
       docs:
         url: https://mcp.example.com/mcp
         toolHashes:
           get_page: sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
           search_pages: sha256:fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210
         onToolChange: block
   ```

   範例的雜湊是示意值。真正的雜湊是 64 個十六進位字元，前面的 `sha256:` 可有可無。先不設 `toolHashes` 啟動一次，審查 server 提供的工具定義，再把後端記錄裡的雜湊貼進來。

6. 設定 `aiChat.mcp.boundarySecret`。後端把 MCP 工具的輸出包在一對帶隨機碼的標記裡，再交給模型。標記之間是外部資料，不是指示。`boundarySecret` 是產生隨機碼的密鑰。不設時，後端用固定的預設值，知道對話 id 和呼叫 id 的人可以偽造標記。所以請設一個隨機的長字串。

7. （僅限開發）用本機指令啟動 MCP server：

   ```yaml
   aiChat:
     mcpServers:
       local:
         command: node
         args: ['./tools/mcp-server.js']
         env:
           API_TOKEN: ${LOCAL_MCP_TOKEN}
   ```

   - 後端只執行設定檔寫的 `command`。模型的輸入不能啟動任何程序。
   - `args` 是引數清單，不經過 shell。
   - 這個程序拿不到後端的環境變數。它只有一組很少的預設變數（例如 `PATH`），加上 `env` 設的變數。
   - stdio server 不能設 `headers`。HTTP server 不能設 `args` 或 `env`。

8. 重新啟動後端，確認連線。連不上時，記錄會出現 `MCP server <id> could not connect: <原因>`。連得上時，記錄不會立刻有行。第一次有人列出工具（例如開啟對話）時，記錄印出每個工具的雜湊行（見步驟 5）。

   再用 `GET /api/ai-chat/sessions/<對話 id>/tools` 確認工具清單。MCP 工具的 `readOnly` 欄位反映 `readOnlyTools` 的設定。

## 結果

- MCP 工具和 Backstage action 走同一套規則：工具集、工具政策、核准、輸出遮蔽（`toolOutput`）、寫入次數上限（`writesPerMinute`）和稽核。
- 唯讀的 MCP 工具直接執行。其他 MCP 工具讓 Run 停在 `waiting_approval`。
- 一個 MCP server 連不上、很慢或斷線，只會讓它自己的工具暫時消失，不會影響其他工具。後端會用 0.5 秒起、最長 30 秒的間隔重試連線。
- 工具清單最多快取 30 秒。server 送出 `tools/list_changed` 通知時，後端清掉快取，下一次列工具時重讀。
- 輸出預設用標記包起來（`untrustedResults: true`）。內建的 Backstage action 的輸出不包。
- 從外部來的內容有上限。工具描述送給模型前最多留 2,000 個字元（標題 200）。工具結果最多讀 1,000,000 個字元，超過的部分被截掉，之後才套用 `maxToolOutputChars`。
- 為額外憑證建立的連線閒置 15 分鐘後關閉，每個 server 最多保留 32 條這類連線（超過時關閉最久未使用的連線）；共用的預設連線會保持開啟。
- MCP 工具預設進入隨需工具目錄，接上工具數量多的 server 時不會每一步都送出全部 schema。可用 `aiChat.toolLoading.hints` 為來源補上簡短說明、在 Skill 的 `tools` 綁定領域工具，或將常用工具加入 `aiChat.toolLoading.alwaysLoad`。見 [20 — 接很多工具與 Skill 綁定工具](20-manage-many-tools.md)。

這一篇用到的鍵：

| 鍵                                 | 預設值    | 說明                                        |
| ---------------------------------- | --------- | ------------------------------------------- |
| `mcpServers.<id>.url`              | 無        | Streamable HTTP 網址。和 `command` 擇一     |
| `mcpServers.<id>.command`          | 無        | stdio server 的指令，僅限開發               |
| `mcpServers.<id>.headers`          | 空        | 每個請求送出的標頭，機密值                  |
| `mcpServers.<id>.timeoutSeconds`   | 30        | 1 到 600 的整數                             |
| `mcpServers.<id>.prefix`           | server id | 工具 id 的前綴                              |
| `mcpServers.<id>.allowTools`       | 全部開放  | 開放的遠端工具名稱樣式。`[]` 表示全部不開放 |
| `mcpServers.<id>.denyTools`        | 空        | 一律不開放的樣式，勝過 `allowTools`         |
| `mcpServers.<id>.readOnlyTools`    | 空        | 算唯讀的樣式。沒列的工具都要核准            |
| `mcpServers.<id>.untrustedResults` | `true`    | 是否用標記包住工具輸出                      |
| `mcpServers.<id>.toolHashes`       | 不設      | 固定工具定義的雜湊。`{}` 表示全部不開放     |
| `mcpServers.<id>.onToolChange`     | `block`   | 定義變了時：`block` 或 `warn`               |
| `mcp.boundarySecret`               | 固定值    | 產生輸出標記隨機碼的密鑰                    |

`aiChat.mcp` 只有 `boundarySecret` 這一個鍵。它不設定逾時或重試。完整的鍵見[設定參考](../reference/configuration.md)。

## 出問題時

| 情況                                                                                                                    | 原因與處理方式                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 後端啟動失敗，訊息是 `aiChat.mcpServers.<id> must set url or command`                                                   | server 沒有 `url`，也沒有 `command`。補其中一個                                                                                                                            |
| 後端啟動失敗，訊息是 `aiChat.mcpServers.<id> must set url or command, not both`                                         | 同時設了 `url` 和 `command`。刪掉一個                                                                                                                                      |
| 後端啟動失敗，訊息是 `aiChat.mcpServers.<id>.prefix duplicates <其他 id>`                                               | 兩個 server 的 `prefix` 相同。改其中一個                                                                                                                                   |
| 後端啟動失敗，訊息是 `aiChat.mcpServers.<id> must not set headers on a stdio server`                                    | stdio server 不能設 `headers`。改用 `env`                                                                                                                                  |
| 記錄有 `MCP server <id> could not connect: ...`                                                                         | 連不上 server。檢查 `url`、網路、`headers` 的憑證。指令啟動的 server，原因若是 `ENOENT`，表示 `command` 找不到                                                             |
| 記錄有 `MCP server <id> did not accept Streamable HTTP; trying SSE`                                                     | server 不支援 Streamable HTTP，後端改用 SSE。如果接著連線成功，這是正常的                                                                                                  |
| 模型看不到某個 MCP 工具                                                                                                 | 依序檢查：server 有沒有連上；工具有沒有被 `denyTools` 擋掉，或不在 `allowTools`；工具有沒有符合某個工具集；`toolHashes` 有沒有列它，雜湊有沒有符合                         |
| 記錄有 `MCP server <id> tool <名稱> changed its description or input schema since it was first seen; it is not offered` | server 改了工具的描述或輸入格式。審查新定義。信任它的話，重啟後端，或把 `onToolChange` 設成 `warn`，或在 `toolHashes` 更新雜湊。這個事件同時寫入稽核事件 `mcp-tool-change` |
| MCP 工具明明是唯讀，卻還要核准                                                                                          | 工具名稱沒有符合 `readOnlyTools`，或它所在的工具集標了 `egress: true`                                                                                                      |
| 記錄有 `MCP tool <id> is provided by more than one server; the first one is used`                                       | 兩個 server 提供同一個工具 id。改 `prefix`                                                                                                                                 |

---

上一篇：[03 — 把 Backstage action 做成工具集](03-add-backstage-actions.md) ｜ 下一篇：[05 — 加入 Skill](05-add-skills.md) ｜ 回到[使用手冊索引](README.md)
