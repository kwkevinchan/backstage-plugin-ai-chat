[English](../../user-guide/04-connect-mcp-servers.md) | 繁體中文

# 04 — 連接 MCP server

## 你要做的事

把外部 MCP server 的工具加進聊天，和 Backstage action 並用。你要決定哪些工具開放、哪些工具算唯讀，以及怎麼防止 server 偷偷改掉工具的定義。

**什麼時候用**

- 要讓模型用組織內部或外部的文件搜尋、監控、票務等 MCP server。
- 這些工具不是 Backstage action，也沒有人要為它們寫 Backstage 外掛。

**什麼時候不要用**

- 要用的功能已經是 Backstage action：見 [03 — 把 Backstage action 做成工具集](03-add-backstage-actions.md)。
- 你不信任那個 MCP server 的運營方：工具的描述和輸入格式都由 server 決定，並且會送給模型。先用 `allowTools` 縮小範圍，並用 `toolHashes` 固定你審過的定義。

**個人身分認證**

- 所有使用者共用同一組服務憑證時，直接使用靜態 `headers`／`env`（預設 `auth.mode: static`）。
- 每位使用者要用自己的身分連到 MCP server 時，可設定 `auth.mode: oauth`（標準 MCP OAuth 2.1 Authorization Code + PKCE，支援企業內網 Keycloak 26.8.2 與外部 SaaS MCP server），或透過 `@kwkevinchan/backstage-plugin-ai-chat-node` 的 `aiChatMcpCredentialsExtensionPoint` 實作 Vault／無互動 Token Exchange 擴充模組。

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

8. （選填）設定個人 OAuth 2.1（`auth.mode: oauth`）。當每位使用者需要用自己的帳號向企業內網 IdP（例如 Keycloak 26.8.2）或外部 SaaS MCP server 授權時使用：

   ```yaml
   aiChat:
     mcp:
       boundarySecret: ${MCP_BOUNDARY_SECRET}
       oauth:
         encryptionKey: ${MCP_OAUTH_ENCRYPTION_KEY}
         redirectUri: https://portal.example.com/api/ai-chat/mcp/oauth/callback
         frontendReturnBaseUrl: https://portal.example.com
     mcpServers:
       corp:
         url: https://mcp.corp.internal/mcp
         auth:
           mode: oauth
           clientId: backstage-mcp
           clientSecret: ${MCP_CORP_CLIENT_SECRET}
           expectedIssuer: https://idp.corp.internal/realms/platform
           scopes: ['openid', 'offline_access', 'mcp-audience']
   ```

   - 用 `openssl rand -base64 32` 產生 32 位元組 base64 金鑰填入 `encryptionKey`。所有使用者權杖與 DCR 動態 `client_secret` 皆以 AES-256-GCM 加密寫入資料庫；啟用任一 OAuth MCP server 但未設定金鑰時，後端在啟動階段即報錯停止。
   - Client 註冊優先序：靜態預先註冊（`clientId`／`clientSecret`）> Client ID Metadata Document（`clientMetadataUrl`）> 動態註冊（`allowDynamicRegistration: true`，預設 `false`）。
   - 若使用 Keycloak 26.8.2（預設未啟用 RFC 8707 `resource` indicators），請在 `scopes` 填入附掛 Audience Mapper 的 Keycloak Client Scope；Docker／K8s split-horizon 環境可額外設定 `authorizationUrl` 與 `tokenUrl`，同時鎖定 `expectedIssuer`。
   - Discovery、token、registration 與 revocation 網址預設強制 HTTPS 並封鎖私網位址（`allowHttp: false`、`allowPrivateNetwork: false`），僅在受信任的內網或本機開發環境開啟。
   - 只要後端設定了至少一個 OAuth MCP server，聊天工具列就會顯示 **MCP accounts** 面板，呈現各 server 狀態（`Not connected`、`Connected`、`Reconnect required`）與 **Connect**／**Reconnect**／**Disconnect** 操作；授權返回後會自動重整對話工具清單，授權失敗（`?mcpAuthError=`）會顯示可關閉的警示橫幅。若後端沒有 OAuth MCP 設定，前端畫面維持零變動。
   - 授權必須在發起它的瀏覽器完成：開始授權的請求會設定 Backstage 使用者 cookie，回呼時核對。`redirectUri` 的主機要和後端相同。App 和後端不同 origin 時，`backend.cors.credentials` 要是 `true`（Backstage 預設值）。A2A agent 的個人授權也一樣。

9. 重新啟動後端，確認連線。連不上時，記錄會出現 `MCP server <id> could not connect: <原因>`。靜態 server 依需要連線；OAuth server 採嚴格 fail-closed，不會在沒有使用者權杖時預連。第一次有人列出工具（例如開啟對話）時，記錄印出每個工具的雜湊行（見步驟 5）。

   再用 `GET /api/ai-chat/sessions/<對話 id>/tools` 確認工具清單，並可用 `GET /api/ai-chat/mcp/servers` 查詢目前使用者的個人 MCP 連線狀態。MCP 工具的 `readOnly` 欄位反映 `readOnlyTools` 的設定。

## 結果

- MCP 工具和 Backstage action 走同一套規則：工具集、工具政策、核准、輸出遮蔽（`toolOutput`）、寫入次數上限（`writesPerMinute`）和稽核。
- 唯讀的 MCP 工具直接執行。其他 MCP 工具讓 Run 停在 `waiting_approval`。
- 一個 MCP server 連不上、很慢或斷線，只會讓它自己的工具暫時消失，不會影響其他工具。靜態連線會用 0.5 秒起、最長 30 秒的間隔重試；個人模式下的 HTTP 401／403 僅隔離於該使用者，不會觸發全域退避而影響他人。
- 工具清單最多快取 30 秒。server 送出 `tools/list_changed` 通知時，後端清掉快取，下一次列工具時重讀。
- 輸出預設用標記包起來（`untrustedResults: true`）。內建的 Backstage action 的輸出不包。
- 從外部來的內容有上限。工具描述送給模型前最多留 2,000 個字元（標題 200）。工具結果最多讀 1,000,000 個字元，超過的部分被截掉，之後才套用 `maxToolOutputChars`。
- 個人連線以使用者身分（`userRef`）分槽，閒置超過 `aiChat.mcp.endpointIdleMs`（預設 15 分鐘）後關閉，每個 server 最多保留 `aiChat.mcp.maxEndpoints`（預設 32）條連線；Streamable HTTP 換權杖時零重連，且同一個 `(serverId, userRef)` 併發遇 401 時以 single-flight 鎖序列化 refresh token 旋轉。
- MCP 工具預設進入隨需工具目錄，接上工具數量多的 server 時不會每一步都送出全部 schema。可用 `aiChat.toolLoading.hints` 為來源補上簡短說明、在 Skill 的 `tools` 綁定領域工具，或將常用工具加入 `aiChat.toolLoading.alwaysLoad`。見 [20 — 接很多工具與 Skill 綁定工具](20-manage-many-tools.md)。

這一篇用到的鍵：

| 鍵                                              | 預設值                                     | 說明                                                              |
| ----------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------- |
| `mcpServers.<id>.url`                           | 無                                         | Streamable HTTP 網址。和 `command` 擇一                           |
| `mcpServers.<id>.command`                       | 無                                         | stdio server 的指令，僅限開發                                     |
| `mcpServers.<id>.headers`                       | 空                                         | 靜態模式下每個請求送出的標頭，機密值                              |
| `mcpServers.<id>.auth.mode`                     | `static`                                   | `static`（共用 `headers`/`env`）或 `oauth`（個人 OAuth 2.1）      |
| `mcpServers.<id>.auth.clientId`                 | 不設                                       | 靜態預先註冊的 OAuth client id                                    |
| `mcpServers.<id>.auth.clientSecret`             | 不設                                       | 靜態預先註冊的 OAuth client secret                                |
| `mcpServers.<id>.auth.clientMetadataUrl`        | 不設                                       | Client ID Metadata Document（CIMD）網址                           |
| `mcpServers.<id>.auth.allowDynamicRegistration` | `false`                                    | 是否允許 RFC 7591 動態用戶端註冊（DCR）                           |
| `mcpServers.<id>.auth.expectedIssuer`           | 不設                                       | 預期的 OAuth issuer，會與 discovery metadata 及回呼 `iss` 比對    |
| `mcpServers.<id>.auth.scopes`                   | 不設                                       | OAuth 授權請求的 scope 清單（例如 Keycloak audience scope）       |
| `mcpServers.<id>.auth.authorizationUrl`         | 不設                                       | 選填的靜態 authorization endpoint 覆寫                            |
| `mcpServers.<id>.auth.tokenUrl`                 | 不設                                       | 選填的靜態 token endpoint 覆寫                                    |
| `mcpServers.<id>.auth.allowHttp`                | `false`                                    | 是否允許 `http://` OAuth 端點（僅限開發）                         |
| `mcpServers.<id>.auth.allowPrivateNetwork`      | `false`                                    | 是否允許私網／loopback OAuth 端點（企業內網／開發環境）           |
| `mcpServers.<id>.timeoutSeconds`                | 30                                         | 1 到 600 的整數                                                   |
| `mcpServers.<id>.prefix`                        | server id                                  | 工具 id 的前綴                                                    |
| `mcpServers.<id>.allowTools`                    | 全部開放                                   | 開放的遠端工具名稱樣式。`[]` 表示全部不開放                       |
| `mcpServers.<id>.denyTools`                     | 空                                         | 一律不開放的樣式，勝過 `allowTools`                               |
| `mcpServers.<id>.readOnlyTools`                 | 空                                         | 算唯讀的樣式。沒列的工具都要核准                                  |
| `mcpServers.<id>.untrustedResults`              | `true`                                     | 是否用標記包住工具輸出                                            |
| `mcpServers.<id>.toolHashes`                    | 不設                                       | 固定工具定義的雜湊。`{}` 表示全部不開放                           |
| `mcpServers.<id>.onToolChange`                  | `block`                                    | 定義變了時：`block` 或 `warn`                                     |
| `mcp.boundarySecret`                            | 固定值                                     | 產生輸出標記隨機碼的密鑰                                          |
| `mcp.maxEndpoints`                              | 32                                         | 每個 MCP server 最多快取的個人連線數                              |
| `mcp.endpointIdleMs`                            | 900000                                     | 個人連線閒置逾時（毫秒），超過後關閉                              |
| `mcp.oauth.encryptionKey`                       | 不設                                       | 啟用任一 `auth.mode: oauth` 時必填的 32 位元組金鑰（base64／hex） |
| `mcp.oauth.redirectUri`                         | `<backend>/api/ai-chat/mcp/oauth/callback` | 登記於授權伺服器的 OAuth 回呼網址                                 |
| `mcp.oauth.frontendReturnBaseUrl`               | `app.baseUrl`                              | OAuth 回呼完成後導回 Backstage 的基準網址                         |

完整的鍵見[設定參考](../reference/configuration.md)。

## 出問題時

| 情況                                                                                                                    | 原因與處理方式                                                                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 後端啟動失敗，訊息是 `aiChat.mcpServers.<id> must set url or command`                                                   | server 沒有 `url`，也沒有 `command`。補其中一個                                                                                                                                                  |
| 後端啟動失敗，訊息是 `aiChat.mcpServers.<id> must set url or command, not both`                                         | 同時設了 `url` 和 `command`。刪掉一個                                                                                                                                                            |
| 後端啟動失敗，訊息是 `aiChat.mcpServers.<id>.prefix duplicates <其他 id>`                                               | 兩個 server 的 `prefix` 相同。改其中一個                                                                                                                                                         |
| 後端啟動失敗，訊息是 `aiChat.mcpServers.<id> must not set headers on a stdio server`                                    | stdio server 不能設 `headers`。改用 `env`                                                                                                                                                        |
| 後端啟動失敗，提示缺少或無效的 `aiChat.mcp.oauth.encryptionKey`                                                         | 至少一個 server 設為 `auth.mode: oauth`，但缺少 32 位元組加密金鑰。請透過環境變數提供 32 位元組 base64 或 64 字元 hex 金鑰                                                                       |
| 畫面警示 `MCP authorization failed issuer verification`（`?mcpAuthError=issuer_mismatch`）                              | discovery metadata 或回呼 `iss` 與 `expectedIssuer` 不符。請確認 `expectedIssuer` 與授權伺服器實際回傳的 issuer 字串完全一致                                                                     |
| 畫面警示 `MCP 授權失敗（user_mismatch）`                                                                                | 回呼沒有帶到發起者的使用者 cookie。請在同一個瀏覽器重新連接，並檢查 `redirectUri` 與 `backend.cors.credentials`                                                                                  |
| MCP 帳號狀態顯示 `Reconnect required`                                                                                   | 使用者的 refresh token 已失效或遭撤銷。請在 **MCP accounts** 面板點選 **Reconnect** 重新授權                                                                                                     |
| 記錄有 `MCP server <id> could not connect: ...`                                                                         | 連不上 server。檢查 `url`、網路、`headers` 的憑證。指令啟動的 server，原因若是 `ENOENT`，表示 `command` 找不到                                                                                   |
| 記錄有 `MCP server <id> did not accept Streamable HTTP; trying SSE`                                                     | server 不支援 Streamable HTTP，後端改用 SSE。如果接著連線成功，這是正常的                                                                                                                        |
| 模型看不到某個 MCP 工具                                                                                                 | 依序檢查：server 有沒有連上（OAuth 模式需先在 **MCP accounts** 完成連線）；工具有沒有被 `denyTools` 擋掉，或不在 `allowTools`；工具有沒有符合某個工具集；`toolHashes` 有沒有列它，雜湊有沒有符合 |
| 記錄有 `MCP server <id> tool <名稱> changed its description or input schema since it was first seen; it is not offered` | server 改了工具的描述或輸入格式。審查新定義。信任它的話，重啟後端，或把 `onToolChange` 設成 `warn`，或在 `toolHashes` 更新雜湊。這個事件同時寫入稽核事件 `mcp-tool-change`                       |
| MCP 工具明明是唯讀，卻還要核准                                                                                          | 工具名稱沒有符合 `readOnlyTools`，或它所在的工具集標了 `egress: true`                                                                                                                            |
| 記錄有 `MCP tool <id> is provided by more than one server; the first one is used`                                       | 兩個 server 提供同一個工具 id。改 `prefix`                                                                                                                                                       |

---

上一篇：[03 — 把 Backstage action 做成工具集](03-add-backstage-actions.md) ｜ 下一篇：[05 — 加入 Skill](05-add-skills.md) ｜ 回到[使用手冊索引](README.md)
