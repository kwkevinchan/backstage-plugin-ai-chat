[English](../../reference/security.md) | 繁體中文

# 安全參考

本頁是 AI Chat 的威脅模型。每一項寫出它防止什麼、怎麼做、程式在哪裡，以及它不防止什麼。名詞的寫法以[名詞表](../glossary.md)為準。

- 設定鍵的完整說明見[設定參考](configuration.md)。
- 誰能讀對話、停止 Run、用工具集，見[權限參考](permissions.md)。
- 稽核事件的欄位見[可觀測性](../observability.md)。

## 威脅總覽

| 威脅                             | 防禦                       | 章節                                  |
| -------------------------------- | -------------------------- | ------------------------------------- |
| 模型自己執行會改東西的工具       | 寫入工具一律等使用者核准   | [寫入核准](#寫入核准)                 |
| 管理者不要的工具被呼叫           | 工具政策 `deny`、`ask`     | [工具政策](#工具政策)                 |
| 核准後工具或政策改變             | 執行前再檢查一次           | [執行前的再檢查](#執行前的再檢查)     |
| 工具輸出帶出密碼或太大的資料     | 遮蔽欄位、截斷長度         | [工具輸出遮蔽](#工具輸出遮蔽)         |
| MCP 工具的輸出假裝成指令         | 不可信邊界標記             | [MCP 輸出邊界](#mcp-輸出邊界)         |
| MCP server 改了工具的定義        | 工具雜湊固定               | [MCP 工具變更](#mcp-工具變更)         |
| MCP 工具的 schema 讓驗證卡住     | 拒絕有回溯風險的 `pattern` | [MCP 工具變更](#mcp-工具變更)         |
| 長任務的輸入帶出使用者的憑證     | 拒絕並遮蔽憑證             | [長任務的憑證](#長任務的憑證)         |
| 外部執行環境連到內部網路（SSRF） | 位址檢查、重新導向檢查     | [SSRF](#ssrf)                         |
| 別人讀到對話                     | 擁有者、分享範圍           | [分享的邊界](#分享的邊界)             |
| 兩個後端同時推進同一個 Run       | 租約                       | [多個後端](#多個後端)                 |
| 錯誤訊息帶出內部資料             | 固定的錯誤文字、日誌遮蔽   | [錯誤和日誌](#錯誤和日誌)             |
| 稽核紀錄本身外洩資料             | 稽核只記 id 和數字         | [稽核不記錄的內容](#稽核不記錄的內容) |

## 寫入核准

**防止：** 模型在使用者不知道時，執行會改東西的工具。

- 不是唯讀的工具，每一次呼叫都等使用者核准。工具政策不能改變這一點。
- 唯讀，但所在工具集設了 `egress: true` 的工具，也等核准。
- 核准綁在一個工具呼叫上（`callId`）。核准一次呼叫，不會核准別的呼叫。
- 核准後，工具執行的是儲存的輸入，用的是核准請求的使用者憑證。模型不能在核准後改輸入。
- 只有對話的擁有者能核准。被分享的人收到 404。
- 等待核准超過 `aiChat.approvalTimeoutSeconds`（預設 86400 秒）的 Run 結束，結束原因是 `approval_timeout`。等待的呼叫不執行。

程式：

- `packages/ai-chat-harness/src/domain/policy.ts#needsApproval`
- `packages/ai-chat-harness/src/domain/policy.ts#decidePolicy`
- `plugins/ai-chat-backend/src/application/run/DecideApproval.ts#DecideApproval`
- `plugins/ai-chat-backend/src/application/run/ExpireStaleRuns.ts#ExpireStaleRuns`

**不防止：** 使用者核准了不該核准的呼叫。核准畫面顯示工具和輸入，判斷由使用者負責。

## 工具政策

**防止：** 管理者不要的工具被呼叫，或不經詢問就執行。

- `aiChat.policy` 的鍵是完整的工具 id，值是 `allow`、`ask` 或 `deny`。鍵不能有 `*`。
- `deny` 一律優先。被 `deny` 的工具不提供給模型，也不執行。
- `allow` 只對唯讀、而且不在 `egress` 工具集的工具有效。其他工具仍然詢問，後端在日誌寫一行警告。
- 沒有列出的工具：唯讀的直接執行，其他的詢問。
- `aiChat.writesPerMinute` 限制一位使用者每分鐘執行幾次不是唯讀的工具。所有對話和後端一起算。超過時，呼叫不執行，即使已經核准。

程式：`packages/ai-chat-harness/src/domain/policy.ts#decidePolicy`、`plugins/ai-chat-backend/src/adapters/tools/toolGuard.ts#warnUnsafeAllows`。

**不防止：** 工具自稱唯讀、但實際會改東西。action 是否唯讀由 action 自己標示；MCP 工具是否唯讀由 `aiChat.mcpServers.<id>.readOnlyTools` 決定。

## 入口網站說明

內建唯讀工具 `describe_portal` 回傳這個入口網站的外掛、頁面和實體分頁。清單由瀏覽器隨訊息放在 `portal` 送來。

**防止：** 用戶端送來的清單進到系統提示詞或儲存的資料。清單視為不可信：後端丟掉不合法的項目（路徑必須以單一個 `/` 開頭）、限制項目數量、長度和回答大小（8 KB）、不寫入資料庫，而且只以工具呼叫結果的形式交給模型，受 `aiChat.prompts.toolResultNotice` 保護。把 `aiChat.policy.describe_portal` 設成 `deny` 可以關掉這個工具，設成 `ask` 則先詢問。

**不防止：** 使用者在自己的 Run 送假清單。這只會改變模型回給這位使用者的答案。

請求裡沒有清單時（排隊的訊息、重試、或核准後繼續的 Run），工具回傳 `app.title` 和 `/catalog`、`/docs`、`/ai-chat` 三個頁面。

程式：`plugins/ai-chat-backend/src/domain/portal.ts#portalSummaryOf`。

## 執行前的再檢查

**防止：** 使用者核准之後，工具、權限或政策改變，舊的核准仍然執行。

每次執行工具前，後端依序檢查下列各項。任何一項沒通過時，工具不執行，模型收到錯誤結果：

1. 工具還在使用者能用的工具集裡。
2. 呼叫時是唯讀的工具，現在仍是唯讀。
3. 工具的 schema 改了時，儲存的輸入仍然符合新的 schema。
4. 工具政策現在不是 `deny`。
5. 工具政策現在要求核准、但這次呼叫儲存時不需要核准時，不執行。
6. 不是唯讀的工具，還在 `aiChat.writesPerMinute` 的額度內。

程式：`plugins/ai-chat-backend/src/adapters/tools/toolGuard.ts#runGuardedExecute`。

## 工具輸出遮蔽

**防止：** 工具輸出裡的密碼或權杖存進資料庫、送進串流或送給模型；太大的輸出塞滿模型輸入。

- `aiChat.toolOutput.<樣式>.redact` 列出欄位名稱。這些欄位在任何深度的值都換成 `"[redacted]"`。
- 遮蔽在截斷之前處理。原值不存進資料庫、不送進串流、不送給模型。
- 輸出巢狀超過 100 層時，整個輸出不保留。
- `aiChat.maxToolOutputChars`（預設 20000）和 `aiChat.toolOutput.<樣式>.maxOutputChars` 限制輸出的長度。
- 樣式比對 action 和 MCP 工具的 id。

程式：`plugins/ai-chat-backend/src/domain/toolOutput.ts#redactFields`、`plugins/ai-chat-backend/src/adapters/tools/toolGuard.ts#runGuardedExecute`。

**不防止：** 沒有列在 `redact` 的欄位，以及出現在一般文字裡的密碼。遮蔽只看欄位名稱，不看內容。

## MCP 輸出邊界

**防止：** MCP 工具的輸出裡有像指令的文字，模型把它當成系統或使用者的指令（提示注入）。

- `aiChat.mcpServers.<id>.untrustedResults` 預設是 `true`。這時後端在輸出前後加上邊界標記，再存進紀錄、送給模型。
- 標記是 `<<<untrusted:<nonce>>>>` 和 `<<</untrusted:<nonce>>>>`。
- nonce 是 `HMAC-SHA256(key, "<對話 id>\n<呼叫 id>")` 的前 32 個十六進位字元。同一個呼叫每次得到相同的 nonce。
- key 是 `aiChat.mcp.boundarySecret`。沒設時，用固定的內建值。
- 輸出裡像標記的文字，後端在每個 `<` 後面加一個空白，所以它不能關閉邊界。
- 標記在遮蔽和截斷之後加上，所以截斷不會切到標記。
- 內建的 action 不加標記。長任務的摘要、錯誤和等待內容，一律加標記。

程式：`plugins/ai-chat-backend/src/adapters/tools/untrustedBoundary.ts#wrapUntrustedOutput`、`plugins/ai-chat-backend/src/adapters/tools/untrustedBoundary.ts#neutralizeUntrustedMarkers`、`plugins/ai-chat-backend/src/adapters/mcp/McpToolGateway.ts#McpToolGateway`。

**不防止：** 模型不理會標記。標記只告訴模型哪一段是不可信的資料，不能保證模型照做。所以不是唯讀的工具仍然要核准。`aiChat.systemPrompt` 與 `aiChat.prompts.toolResultNotice` 和這些邊界的關係見 [02 — 設定 Agent](../user-guide/02-configure-agents.md#systemprompt-與-toolresultnotice-的關係)。

> **注意：** 沒設 `aiChat.mcp.boundarySecret` 時，key 是公開的固定值，任何人都能算出 nonce。要讓 MCP server 猜不到標記，請設定這個密鑰。

## MCP 工具變更

**防止：** MCP server 在管理者檢查之後，改了工具的說明或 schema。

- 雜湊是工具的名稱、標題、說明和輸入 schema 的 SHA-256。這些是模型看得到的欄位。
- 設了 `aiChat.mcpServers.<id>.toolHashes` 時：
  - 雜湊和 `toolHashes` 不同的工具，不提供給模型。
  - 不在 `toolHashes` 裡的工具，不提供給模型。
  - `onToolChange` 不影響這兩種情況。
- 沒設 `toolHashes` 時：
  - 後端記下這個程序第一次看到的定義，日誌寫出它的雜湊。連線關閉後重新建立，紀錄仍在。個人授權的 server 每位使用者各有一份，最多 1000 位使用者。
  - 之後定義改變時，依 `onToolChange` 處理。`block`（預設）：工具不提供給模型。`warn`：接受新的定義。
  - 後端重新啟動後，從新的定義重新記起。
- 每一次變更寫一筆稽核事件 `mcp-tool-change`，只記雜湊，不記工具的內容。
- 工具的輸入 schema 只編譯一次，每個 checker 最多快取 256 份編譯後的 schema（超過時淘汰最久未使用的）。MCP 工具的輸入 schema 裡，超過 256 字元、有反向參照、有 lookaround，或有重複群組又包含重複或選擇（例如 `(a+)+`）的 `pattern` 或 `patternProperties` 會被拿掉。schema 巢狀超過 50 層時，呼叫被拒絕。

程式：`plugins/ai-chat-backend/src/adapters/mcp/mcpToolIntegrity.ts#hashMcpTool`、`plugins/ai-chat-backend/src/adapters/tools/toolGuard.ts#SchemaChecker`、`plugins/ai-chat-backend/src/adapters/tools/safePattern.ts#isSafePattern`、`plugins/ai-chat-backend/src/adapters/tools/safePattern.ts#withoutUnsafePatterns`。

## 長任務的憑證

**防止：** 模型把使用者的 Backstage 憑證放進長任務的輸入，送到外部系統。

- 派出長任務前，後端檢查輸入裡有沒有使用者的權杖、像 JWT 的字串，或 `Bearer <權杖>`。有時，後端拒絕這次呼叫，日誌寫 `async task dispatch refused a credential`。
- 拒絕時，紀錄裡的輸入已遮蔽，憑證換成 `[redacted]`。
- 長任務的快照和錯誤訊息，回傳前也遮蔽同樣的內容。
- 物件巢狀超過 12 層時，當作含有憑證處理（拒絕）。

程式：`plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.ts#containsCredential`、`plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.ts#redactCredentials`、`plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts#AsyncTaskToolGateway`。

## 頁面上下文與 `read_current_page`

**防止：** 來自不可信任頁面 DOM 或外掛 hook 狀態的提示注入、可見畫面或表單草稿中的密鑰外洩，以及儲存的頁面大綱由 HTTP API 回傳，或複製到非擁有者的分叉對話。

- 所有客戶端送來的頁面上下文欄位（`title`、`snapshot`、`label`、`params`、`alerts`、`dialogs`、`data`）一律視為不可信任資料。寫入資料庫與送給模型前，`sanitizePageContext` 會遮蔽常見憑證樣式（PEM 私鑰、JWT、Bearer 權杖、常見 API 金鑰前綴、行內密鑰賦值）以及敏感欄位名（`password`、`passwd`、`secret`、`apiKey`、`accessToken`、`refreshToken`、`authToken`、`clientSecret`、`authorization` 與底線／連字號變體）底下的值，以 `Object.fromEntries` 安全建構物件，並套用各欄位與 `maxChars` 長度上限。
- 組裝模型輸入時，頁面卡（`<current_page_card nonce="...">`）與頁面大綱（`<current_page_snapshot nonce="...">`）會包在每次 Run 獨立產生的 12 碼隨機 hex `boundaryNonce` 邊界內，內嵌的邊界標籤會被中和並附上不可信任資料提示語。
- 相符的 `aiChat.pageContext.routes` 對查詢參數套用明確的 `queryParams` 白名單；外掛 hook 與路由規則的 `actions` 一律與當下對話實際提供的工具取交集（遵循權限、已啟用工具組與 `policy: deny`），寫入工具照舊需要使用者核准。
- 訊息送進模型的只有頁面卡片。DOM 大綱隨訊息儲存，任何 HTTP 回應或回應串流都不帶它，非擁有者分叉時也不複製。內建工具 `read_current_page` 讀取這份大綱，並遵守 4 條規則：
  1. **政策**：預設 `allow`，讀取模型已讀過的最後一則使用者訊息的大綱，不重新擷取。設成 `aiChat.policy.read_current_page: ask` 時先由使用者核准，瀏覽器再擷取一次。設成 `deny` 時不提供這個工具。
  2. **遵循 `pageSnapshot.enabled`**：當 `aiChat.input.pageSnapshot.enabled` 為 `false` 時，不提供給模型，也不列於 `ListSessionTools`。
  3. **獨立聊天頁防護**：AI Chat 不會擷取自己的 DOM。從 `/ai-chat` 送出、或移除了 Page 標籤的訊息沒有大綱，工具回傳中性訊息。在 `/ai-chat` 按下核准不會上傳新的擷取，工具改讀訊息的大綱。
  4. **多卡隔離、密鑰遮蔽與 nonce 邊界**：每份頁面都經 `sanitizePageContext` 遮蔽與裁切。核准當下擷取的畫面綁定存入該 `callId` 的 `approval` 紀錄，多張核准卡並行互不覆蓋。`tool_result` 的頁面內容包在該 Run 的 `boundaryNonce` 邊界標籤內。

程式：`packages/ai-chat-harness/src/application/steps/readCurrentPage.ts#readCurrentPageDescriptor`、`packages/ai-chat-harness/src/domain/policy.ts#decidePolicy`、`packages/ai-chat-harness/src/domain/modelInput/segments.ts#toSegments`、`plugins/ai-chat-backend/src/domain/pageSnapshot.ts#sanitizePageContext`、`plugins/ai-chat-backend/src/application/run/DecideApproval.ts#DecideApproval`、`plugins/ai-chat/src/application/prepareMessagePage.ts#buildApprovalPageContext`。

## 瀏覽器端渲染

模型和工具給的 Markdown，渲染時不處理原始 HTML，也不顯示圖片。`mermaid` 區塊只有在原始碼不會載入外部資源時才畫出來：含圖片節點、會載入檔案的標籤、CSS 網址、`init` 指令、frontmatter，或能拼出上述內容的跳脫字元時，只顯示程式碼。標籤用 SVG 文字呈現，圖也不能改 Mermaid 的樣式設定。

第二道防線是保留能阻止頁面載入外站圖片的 Content Security Policy。Backstage 後端預設送出 `img-src 'self' data:`（`backend.csp`）。App 由 nginx、CDN 或其他伺服器提供時，要在那邊送出同樣的標頭：

```
Content-Security-Policy: img-src 'self' data:
```

入口網站需要時，才把圖片主機加進清單。

## SSRF

**防止：** 外部執行環境（A2A、workflow webhook、Dify）的設定或回應讓後端連到內部網路。

`@kwkevinchan/backstage-plugin-ai-chat-node` 的 `assertSafeExternalUrl` 和 `safeExternalFetch` 做下列檢查：

- 只允許 `https`。`allowHttp: true` 時也允許 `http`。
- URL 不能帶帳號密碼。
- 主機名稱不能是 `localhost`、`metadata.google.internal`、`metadata`，也不能以 `.localhost`、`.local`、`.internal` 結尾。
- IPv4 位址不能在 `0.0.0.0/8`、`10.0.0.0/8`、`100.64.0.0/10`、`127.0.0.0/8`、`169.254.0.0/16`、`172.16.0.0/12`、`192.0.0.0/24`、`192.0.2.0/24`、`192.168.0.0/16`、`198.18.0.0/15`、`198.51.100.0/24`、`203.0.113.0/24`、`224.0.0.0/4`、`240.0.0.0/4`。
- IPv6 位址不能是 `::`、`::1`、IPv4-mapped 位址（套用 IPv4 的規則）、`fc00::/7`、`fe80::/10`、`ff00::/8`。
- 主機名稱查 DNS 後，每一個位址都要通過檢查。
- 重新導向由後端自己處理，預設最多 3 次。每一次都重新檢查 URL。
- 認證標頭，以及請求裡的 `Authorization`、`Cookie`、`Proxy-Authorization`、`X-API-Key` 標頭，只送給第一個 URL 的 origin。重新導向到別的 origin 時拿掉。會把請求本文送到別的 origin 的重新導向直接失敗。
- `allowPrivateNetwork: true` 時，跳過主機和位址的檢查。協定和帳號密碼的檢查仍然有效。

使用這些檢查的地方：

| 模組                              | 檢查的 URL                               |
| --------------------------------- | ---------------------------------------- |
| `ai-chat-backend-module-a2a`      | A2A 目標的 URL，包含讀 Agent card 的請求 |
| `ai-chat-backend-module-workflow` | `runtimeOptions.endpoint`                |
| `ai-chat-backend-module-dify`     | `runtimeOptions.baseUrl`                 |

程式：`plugins/ai-chat-node/src/safeExternalUrl.ts#assertSafeExternalUrl`、`plugins/ai-chat-node/src/safeExternalUrl.ts#safeExternalFetch`、`plugins/ai-chat-node/src/safeExternalUrl.ts#isBlockedIpAddress`。

**不防止：**

- `aiChat.mcpServers.<id>.url`、`aiChat.llm.baseUrl` 和 `aiChat.models.<id>.baseUrl` 不做私有網段檢查（無 SSRF 檢查）。這幾個端點常見於內網 LLM gateway 或 MCP server，由管理者負責設定可信的位址。
- 檢查時查一次 DNS，連線時 `fetch` 再查一次。兩次之間 DNS 的答案改變（DNS rebinding）時，檢查擋不住。
- 正式環境不要設 `allowPrivateNetwork: true`，除非目標確實在內部網路、而且可信。

## 分享的邊界

**防止：** 使用者讀到別人的對話，或被分享的人讀到分享範圍以外的內容。

- 對話屬於建立它的使用者。別人讀它時，後端回 404，和對話不存在一樣。
- 新的指名分享用呼叫者的憑證到 Catalog 檢查。對象必須是呼叫者看得到、而且 `aiChat.sharing.recipients` 允許的 User 或 Group。分享給所有登入者不查 Catalog。讀取分享只比對存下來的 ref 和呼叫者的身分，不查 Catalog。已經建立的分享照舊能用，不管它是否符合現在的設定。
- User 和 Group 以外的 kind，在建立時跟著 `ownedBy`。存下來的對象是那個使用者或群組。之後換了擁有者，分享不跟著改。
- 分享給上層群組時，只有該群組的直接成員讀得到，除非登入設定會展開上層群組。
- 快照分享只顯示到 `upToSeq` 的紀錄。即時分享顯示到到期時間為止。
- 超過 `outputsUpToSeq` 的工具結果只留狀態，輸出換成 `not shared`。超過範圍的摘要和註記整筆不顯示。
- `reasoning` 紀錄一律不給被分享的人。
- 被分享的人看不到佇列、模型輸入和等待核准的呼叫，也不能送訊息或核准。
- 取消分享後，被分享的人從下一個請求起讀不到對話。
- 分享不延續到過期對話。

程式：`plugins/ai-chat-backend/src/domain/visibility.ts#visibleItems`、`plugins/ai-chat-backend/src/domain/visibility.ts#effectiveShare`、`plugins/ai-chat-backend/src/application/session/sessionRead.ts#authorizeRead`。

**不防止：** 被分享的人複製或轉貼看得到的內容。被分享的人可以用 `POST /sessions/{id}/fork` 把看得到的紀錄複製成自己的對話。

## 多個後端

**防止：** 兩個後端同時推進同一個 Run，寫出衝突的紀錄或執行兩次工具。

- 推進 Run 的後端持有資料庫裡的租約。寫入紀錄時帶租約的 fence 值。
- 租約過期、被別的後端接手時，舊後端的寫入被拒絕。HTTP 回 409 `ConflictError`，訊息是 `The run changed in the meantime. Try again.`。
- 每 30 秒，後端結束租約過期的 Run 和等待核准逾時的 Run。

程式：`packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun`、`plugins/ai-chat-backend/src/application/run/ExpireStaleRuns.ts#ExpireStaleRuns`。

## 錯誤和日誌

**防止：** 錯誤回應或日誌帶出模型供應商、資料庫或外部系統的內部資料。

- 串流開始後失敗時，用戶端只收到固定的文字 `The run stopped.`。錯誤的內容只寫進日誌。
- 寫進日誌的 URL 去掉帳號密碼。外部執行環境的錯誤在寫進日誌前，遮蔽 Bearer 權杖和密鑰，並截到 300 字元。
- 稽核事件的失敗原因只記錯誤類別的名稱，不記錯誤訊息。

程式：`plugins/ai-chat-backend/src/adapters/http/sse.ts#sendUiMessageStream`、`plugins/ai-chat-node/src/safeExternalUrl.ts#urlForLog`、`plugins/ai-chat-node/src/safeExternalUrl.ts#sanitizeErrorForLog`、`plugins/ai-chat-backend/src/application/auditFailure.ts#auditFailureReason`。

## 稽核不記錄的內容

稽核事件寫進 Backstage 的 auditor，嚴重度是 `medium`。事件只記 id、數字和雜湊。下列內容不寫進任何稽核事件：

- 訊息的文字、圖片和引用。
- 工具呼叫的輸入和輸出。
- 模型的回答和推理。
- 使用者的憑證，以及長任務的授權權杖本身。`async-task-dispatch` 只記授權的 id、到期時間和指紋。
- MCP 工具的說明和 schema。`mcp-tool-change` 只記雜湊。
- 錯誤訊息。失敗時只記錯誤類別的名稱。

事件的清單和欄位見[可觀測性](../observability.md)。

程式：`plugins/ai-chat-backend/src/adapters/backstage/AuditorAuditLog.ts#AuditorAuditLog`。

## 自動測試的安全性質

下列測試用固定的種子跑 `fast-check`，檢查安全和並行的性質：

| 測試檔                                                                        | 檢查的性質                                          |
| ----------------------------------------------------------------------------- | --------------------------------------------------- |
| `plugins/ai-chat-node/src/safeExternalUrl.property.test.ts`                   | SSRF 的 IPv4、IPv6、IPv4-mapped 位址封鎖和 URL 遮蔽 |
| `packages/ai-chat-harness/src/domain/modelInput/messages.property.test.ts`    | 任何 token 預算下，工具呼叫和結果都成對             |
| `packages/ai-chat-harness/src/application/approvalGate.model.test.ts`         | 沒有對應核准的寫入工具不執行                        |
| `plugins/ai-chat-backend/src/domain/visibility.property.test.ts`              | 分享範圍的邊界；`reasoning` 不給被分享的人          |
| `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.property.test.ts` | 憑證的拒絕和遮蔽                                    |
| `plugins/ai-chat-backend/src/integration/collectPage.property.test.ts`        | 分頁 cursor 的編碼和解碼                            |
| `plugins/ai-chat-backend/src/application/run/RunSupervisor.model.test.ts`     | `concurrentRunsLimit` 的名額不多也不少              |

## 部署時的檢查清單

- 設定 `aiChat.mcp.boundarySecret`。
- 只對可信的 MCP server 設 `untrustedResults: false`。
- 用 `aiChat.mcpServers.<id>.toolHashes` 固定 MCP 工具，`onToolChange` 保留 `block`。
- 對會把資料送出組織的工具集設 `egress: true`。
- 正式環境不設 `allowHttp: true` 和 `allowPrivateNetwork: true`。
- 用 `aiChat.toolOutput` 遮蔽會帶出密碼的欄位。
- 不把有寫入工具的工具集的 `ai-chat.toolset.use` 給不可信的使用者。
- Backstage 有開 DCR 或 CIMD 時（例如給 MCP Actions 用），即使沒有啟用委派，也要設 `auth.omitIdentityTokenOwnershipClaim: false`。否則它簽出的 token 會被當成互動網頁登入，能呼叫 AI Chat 的寫入與核准 API；後端啟動時會記一條警告。代價是群組多的使用者，登入 token 會變大。
- 監看稽核事件 `tool-call-approve`、`tool-call-invoke`、`session-share` 和 `mcp-tool-change`。
