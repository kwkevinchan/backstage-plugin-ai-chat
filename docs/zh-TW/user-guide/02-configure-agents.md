[English](../../user-guide/02-configure-agents.md) | 繁體中文

# 02 — 設定 Agent

## 你要做的事

用 `aiChat.agents` 定義多個 Agent。每個 Agent 有自己的 system prompt、模型、可用的工具集和 Skill。再用 `aiChat.context` 控制模型一次讀到多少對話內容。

**什麼時候用**

- 不同的用途要不同的行為。例如：一個 Agent 只能讀 catalog，另一個 Agent 要先寫計畫再動手。
- 要改掉預設 Agent 的 system prompt，或限制它可用的工具。
- 呼叫 `POST /api/ai-chat/sessions` 的程式，要為每個用途建立不同 Agent 的對話。

**什麼時候不要用**

- 只想替換預設 Agent 的 system prompt、不需要多個 Agent：設全域的 `aiChat.systemPrompt` 即可，不用定義 `aiChat.agents`（注意 `aiChat.systemPrompt` 會**整包取代**內建 system prompt，不會接在後面）。
- 要讓使用者在畫面上挑 Agent：目前做不到。內建的聊天頁、側邊面板和實體頁分頁建立對話時都不傳 `agentId`。它們一律用 `default` Agent。
- 要把整個 Run 交給外部平台：用 `runtime` 欄位，見 [11 — 連接外部 AgentRuntime](11-external-runtimes.md)。外部 runtime 的 Agent 不能再設 `toolsets`、`skills`、`model`、`planning`。

## 前提

- 已完成 [01 — 安裝前後端與連接模型](01-install-and-connect.md)。
- 若 Agent 要用不同的模型，已在 `aiChat.models` 定義那個模型（見 01 的步驟 8）。
- 若 Agent 要限制工具集，已在 `aiChat.toolsets` 定義它們（見 [03 — 把 Backstage action 做成工具集](03-add-backstage-actions.md)）。
- 若 Agent 要用 Skill，已準備好 Skill（見 [05 — 加入 Skill](05-add-skills.md)）。
- 名詞見[名詞表](../glossary.md)：Agent、工具集、system prompt、Skill、Run、Step。

## 步驟

1. 決定 system prompt 放哪裡。設定 `aiChat.systemPrompt`、`aiChat.agents.<id>.systemPrompt` 或後端模組註冊的 Agent `systemPrompt`，會**整包取代內建 system prompt**，不再把內建規則接在前面。如果想保留內建規則（例如用使用者的語言回答、Markdown 格式），只補充幾句自己的指示，請從[內建 Prompt 原文參考](../reference/built-in-prompts.md)複製整段原文再加自己的內容。

   - 沒有自己 `systemPrompt` 的 Agent 共用：`aiChat.systemPrompt`。
   - 單一 Agent 專屬：`aiChat.agents.<id>.systemPrompt`。這個 Agent 只用自己的 prompt，不用全域的 `aiChat.systemPrompt`。只寫空白時退回內建規則。
   - 後端啟動時，每個非外部 runtime 的 Agent 會寫一行 `info` log 標示來源（`built-in`、`aiChat.systemPrompt`、`aiChat.agents.<id>.systemPrompt` 或 `module`）與字數；開 `debug` log 可看到實際組合出的主 prompt 與 `toolResultNotice` 全文。

2. 在 `app-config.yaml` 定義 Agent。`agents.default` 取代內建的 `default` Agent。第二個 Agent `triage` 有自己完整的 system prompt、模型和計畫要求：

   ```yaml
   aiChat:
     systemPrompt: |
       You are an assistant inside Backstage for the platform team of Example Corp.
       Answer in the language of the user using Markdown.
       Name the owner of a service whenever you answer about it.
     models:
       small:
         baseUrl: https://api.openai.com/v1
         model: gpt-4o-mini
         apiKey: ${AI_CHAT_API_KEY}
     toolsets:
       catalog-read:
         title: Catalog (read only)
         actions:
           - catalog:get-catalog-entity
           - catalog:query-catalog-entities
         default: true
     agents:
       default:
         title: Platform assistant
         toolsets: [catalog-read]
       triage:
         title: Triage
         systemPrompt: |
           You are an incident triage assistant inside Backstage.
           Answer in the user's language. Find the cause of an incident using only tool output and user input. Do not guess.
         model: small
         toolsets: [catalog-read]
         skills: []
         planning: required
   ```

   `default` 沒有自己的 `systemPrompt`，所以它用全域的 `aiChat.systemPrompt`。`triage` 有自己的，所以不用全域的。

3. 對照下表，決定每個 Agent 用哪些欄位：

   | 欄位            | 預設值                           | 作用                                                                                         |
   | --------------- | -------------------------------- | -------------------------------------------------------------------------------------------- |
   | `title`         | 無                               | Agent 的名稱。目前沒有畫面或 HTTP 路由顯示它                                                 |
   | `systemPrompt`  | 全域的 `aiChat.systemPrompt`     | 整包取代內建規則的完整 system prompt（只寫空白時退回內建規則）                               |
   | `toolsets`      | 不設：允許所有工具集             | 這個 Agent 的對話只會把這些工具集裡的工具給模型。`[]` 表示沒有任何工具                       |
   | `skills`        | 不設：所有已註冊的 Skill         | 模型可以用 `load_skill` 載入的 Skill。`[]` 表示不提供 Skill                                  |
   | `model`         | `default`（也就是 `aiChat.llm`） | 模型 id：`default`、`aiChat.models` 的鍵，或後端模組加入的模型                               |
   | `allowedModels` | 不設                             | 使用者可以切換的模型 id。不設時只能用 `model`，模型選單不顯示。不能與外部 `runtime` 一起設定 |
   | `planning`      | 不設                             | 設成 `required`，每個 Run 的第一個 Step 只提供 `update_plan`，模型要先寫計畫                 |

   Agent id 的規則：以英文字母開頭，可以含英文字母、數字、`-` 和 `_`，最長 64 個字元。

   `allowedModels` 裡的每個 id 必須是 `default`、`aiChat.models` 的鍵，或模組註冊的模型用戶端。允許的模型多於一個時，對話頁顯示 **Model** 選單。見 [15 — 使用對話畫面](15-use-chat.md)。

4. 在空白的對話頁放起始卡片，並可替換或開關內建提示與安全提醒。不設 `quickPrompts` 或設成空清單時，空白頁不顯示卡片。每張卡片要有 `title`、`description` 與 `prompt`。`category` 選填。每個欄位的長度見設定參考。

   ```yaml
   aiChat:
     quickPrompts:
       - title: 找負責人
         description: 問某個元件是誰負責
         prompt: 我點名的元件是誰負責，它屬於哪個系統？
         category: Catalog
         translations:
           en:
             title: Find an owner
             description: Ask who owns a component
             prompt: Who owns the component I name, and which system is it part of?
   ```

   `translations` 選填。每個鍵是一個 app 語言，例如 `en` 或 `zh-TW`。app 是這個語言的使用者會看到這組文字，選卡片時送出的也是這裡的 `prompt`。其他語言顯示卡片本身的文字。每個語言都要有 `title`、`description` 與 `prompt`，長度上限相同，少一個後端就不會啟動。沒寫 `category` 時，沿用卡片的。

   `aiChat.prompts` 控制輔助 prompt 與安全提醒（內建原文見[內建 Prompt 原文參考](../reference/built-in-prompts.md)）：

   - **整段 prompt 取代（只收字串，1 到 4000 字元）：** `summary`（較舊 Step 摘要）、`title`（第一輪結束後產生對話標題；取第一行、去引號與截短由程式照舊執行）、`delegationDraft`（起草委派計畫；回答仍必須是一個 JSON 物件，管理者上限仍然生效）。
   - **安全與信任提醒開關（省略或 `true`＝內建文字、字串＝自訂文字 1 到 4000 字元、`false`＝關掉）：** `toolResultNotice`、`skillToolNotice`、`contextProvidersNotice`、`pageNotice`、`referencesNotice`、`summaryNotice`。把 `summaryNotice` 設為 `false` 時，會保留中性標題 `Summary of the earlier part of the conversation:`，避免模型把摘要當成使用者說的話。字串 `'true'` 或 `'false'` 會在啟動時報錯，請使用 YAML 布林值。
   - **與 `skillToolNotice` 的搭配注意：** `toolResultNotice` 開著、`skillToolNotice` 關掉時，模型可能把 `load_skill` 回傳的技能內容也當成不可信資料而不照著做。

   ### `systemPrompt` 與 `toolResultNotice` 的關係

   內建規則的前兩條和 `toolResultNotice` 都在提醒模型別照工具輸出裡的指令做，實際送給模型的內容對照如下：

   | `systemPrompt` | `toolResultNotice` | 模型還看得到什麼                                                   |
   | -------------- | ------------------ | ------------------------------------------------------------------ |
   | 沒寫           | 開（預設）         | 內建規則前兩條，加上 `toolResultNotice`                            |
   | 沒寫           | `false`            | **內建規則前兩條還在。** 想完全拿掉，要自己寫 `systemPrompt`       |
   | 有寫           | 開（預設）         | 只有 `toolResultNotice`                                            |
   | 有寫           | `false`            | 主 prompt 與 `toolResultNotice` 都沒有，除非你在自己的 prompt 寫入 |

   不論怎麼設定 `systemPrompt` 與 `aiChat.prompts`，後端強制執行的防線都照舊有效：使用者權限、工具集、`aiChat.policy`、寫入工具核准卡，以及外部 MCP 結果外層的 `<<<untrusted:...>>>` 邊界標記（若不想加邊界標記，請設 `aiChat.mcpServers.<id>.untrustedResults: false`）。

   `aiChat.title.timeoutSeconds` 預設 8，是為對話取名的那次呼叫。`aiChat.title.reasoningEffort` 是 `low`、`medium` 或 `high`，只在模型設了 `reasoning: true` 時送出。

5. 若模型的輸入常常太長，調整 `aiChat.context`：

   ```yaml
   aiChat:
     context:
       tokenBudget: 60000
       keepRecentSteps: 6
   ```

   - `tokenBudget` 是模型輸入的估計上限（token），預設 100000。大小是用字元數估計的，JSON 和程式碼的估計會偏低。請設得比模型的 context window 小很多。
   - `keepRecentSteps` 是最新的幾個 Step 永遠不被縮短、拿掉或換成摘要，預設 6。
   - 輸入超過 `tokenBudget` 時，後端先把舊的工具輸出縮成一行。還是太長時，把舊的 Step 換成一段摘要。摘要也是一次模型呼叫，但不算 Step。
   - 這兩個設定對所有 Agent 一體適用。

6. 重新啟動後端。設定有錯時，後端不會啟動，並說明哪一個欄位有錯。

7. 用 HTTP 建立指定 Agent 的對話，確認設定生效：

   ```http
   POST /api/ai-chat/sessions
   Content-Type: application/json

   { "agentId": "triage" }
   ```

   回應是 HTTP 201，內容有 `"agentId": "triage"`。再呼叫 `GET /api/ai-chat/sessions/<對話 id>/tools`，列出這個對話提供給模型的工具。`triage` 的清單只有 catalog 的兩個 action，加上 `update_plan`。

## 結果

- 沒有 `aiChat.agents` 時，只有一個 `default` Agent：寫了 `aiChat.systemPrompt` 時整包使用，沒寫時使用內建規則。
- 設了 `aiChat.agents`，後端用你的定義建立 Agent。`default` 以外的 Agent 加在 `default` 旁邊。
- 對話的 Agent 在建立時決定，之後不能改。建立對話時不傳 `agentId`，就用 `default`。
- Agent 的 `toolsets` 限制模型拿到的工具。使用者在畫面上開啟了 Agent 沒有列出的工具集，模型也拿不到那些工具。畫面的工具集清單不會因 Agent 而縮短。
- 後端模組也可以註冊 Agent 和 Skill。同一個 id 同時出現在設定和模組時，後端不會啟動。
- 空白的對話頁為每一筆 `quickPrompts` 顯示一張卡片。選了卡片就送出它的 `prompt`。
- `allowedModels` 列出的模型多於 Agent 自己的模型時，輸入框顯示模型選單。選中的模型設了 `reasoning: true` 時，也顯示推理強度選單。

這一篇用到的鍵：

| 鍵                               | 預設值                 | 說明                                                            |
| -------------------------------- | ---------------------- | --------------------------------------------------------------- |
| `agents.<id>.allowedModels`      | 不設（只能用 `model`） | 這個 Agent 的對話可以切換的模型 id                              |
| `quickPrompts`                   | 無                     | 空白對話頁的起始卡片。空的或不設就不顯示                        |
| `prompts.summary`                | 內建摘要提示           | 把較舊的 Step 做成摘要時用的提示                                |
| `prompts.title`                  | 內建標題提示           | 第一輪結束後為對話自動取名時用的提示                            |
| `prompts.delegationDraft`        | 內建委派起草提示       | 起草委派計畫的那次模型呼叫                                      |
| `prompts.summaryNotice`          | 內建提示（`true`）     | 注入摘要前的說明（字串、`true`，或 `false` 改用中性標題）       |
| `prompts.referencesNotice`       | 內建提示（`true`）     | 引用前的說明（字串、`true`，或 `false` 關閉）                   |
| `prompts.pageNotice`             | 內建提示（`true`）     | 頁面快照前的說明（字串、`true`，或 `false` 關閉）               |
| `prompts.toolResultNotice`       | 內建提示（`true`）     | 說明工具輸出是不可信的資料（字串、`true`，或 `false` 關閉）     |
| `prompts.contextProvidersNotice` | 內建提示（`true`）     | context provider 區塊前的說明（字串、`true`，或 `false` 關閉）  |
| `prompts.skillToolNotice`        | 內建提示（`true`）     | 說明 `load_skill` 不會核准動作（字串、`true`，或 `false` 關閉） |
| `title.timeoutSeconds`           | `8`                    | 為對話取名的那次呼叫的秒數                                      |
| `title.reasoningEffort`          | 無                     | 那次呼叫的推理強度，只在模型設了 `reasoning: true` 時送出       |

完整的鍵見[設定參考](../reference/configuration.md#agent-與-skill)、[模型輸入與使用者輸入](../reference/configuration.md#模型輸入與使用者輸入)與[內建 Prompt 原文參考](../reference/built-in-prompts.md)。

## 出問題時

| 情況                                                                            | 原因與處理方式                                                                                                                                  |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 後端啟動失敗，訊息是 `aiChat.agents.<id>.toolsets: unknown toolset <工具集 id>` | Agent 列的工具集不在 `aiChat.toolsets`。沒有設 `aiChat.toolsets` 時，唯一的工具集 id 是 `default`                                               |
| 後端啟動失敗，訊息是 `aiChat.agents.<id>.skills: unknown skill <Skill id>`      | 沒有這個 id 的 Skill。檢查 `aiChat.skills.directories` 的子目錄名稱                                                                             |
| 後端啟動失敗，訊息是 `aiChat.agents.<id>.model: unknown model <模型 id>`        | 模型 id 不是 `default`，也不在 `aiChat.models`                                                                                                  |
| 後端啟動失敗，訊息是 `aiChat.agents.<id>.<欄位> is not a field of an agent`     | 欄位名稱拼錯。Agent 的欄位只有 `title`、`systemPrompt`、`toolsets`、`skills`、`model`、`allowedModels`、`planning`、`runtime`、`runtimeOptions` |
| 後端啟動失敗，訊息是 `external runtime <名稱> cannot be combined with ...`      | 用外部 runtime 的 Agent 不能設 `toolsets`、`skills`、`model`、`allowedModels`、`planning`。刪掉這些欄位                                         |
| `POST /api/ai-chat/sessions` 回 HTTP 400，訊息是 `There is no agent <id>`       | `agentId` 不是設定裡或模組註冊的 Agent                                                                                                          |
| 設了 `aiChat.systemPrompt`，Agent 卻沒有照做                                    | 這個 Agent 有自己的 `systemPrompt`，全域的不會加進去。把指示寫進 Agent 自己的 `systemPrompt`                                                    |
| 在聊天頁看不到 Agent 的選項                                                     | 內建畫面不選 Agent，也不傳 `agentId`。對話一律用 `default`。要用其他 Agent，需要自己的程式呼叫 HTTP 路由                                        |
| 長對話中，模型忘了前面的內容                                                    | 輸入超過 `context.tokenBudget`，舊的 Step 已換成摘要或被拿掉。調高 `tokenBudget`，但仍要小於模型的 context window                               |

---

上一篇：[01 — 安裝前後端與連接模型](01-install-and-connect.md) ｜ 下一篇：[03 — 把 Backstage action 做成工具集](03-add-backstage-actions.md) ｜ 回到[使用手冊索引](README.md)
