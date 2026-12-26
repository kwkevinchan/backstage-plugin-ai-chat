[English](../../user-guide/03-add-backstage-actions.md) | 繁體中文

# 03 — 把 Backstage action 做成工具集

## 你要做的事

決定模型可以呼叫哪些 Backstage action。你用 `aiChat.toolsets` 把 action 分成幾組（工具集），再用 `default` 決定新對話開啟哪幾組。

**什麼時候用**

- 要讓模型查 catalog、呼叫其他外掛提供的 action，並且只開放其中一部分。
- 要把「只讀」和「會改東西」的 action 分成兩組，讓使用者自己決定要不要開啟後者。
- 要標記某些 action 會把資料送出組織（`egress`）。

**什麼時候不要用**

- 只想讓所有 action 都可用：不設 `aiChat.toolsets`。這時有一個 id 為 `default` 的工具集，包含所有 action，每個對話都開啟。
- 要改變「這個工具要不要核准」：用工具政策 `aiChat.policy`，不是工具集。工具集只決定「模型看不看得到」。
- 要限制「哪些使用者能用哪個工具集」：用 `ai-chat.toolset.use` 權限，見[權限參考](../reference/permissions.md)。
- 要接外部的 MCP server：見 [04 — 連接 MCP server](04-connect-mcp-servers.md)。MCP 工具也用工具集分組，規則相同。

## 前提

- 已完成 [01 — 安裝前後端與連接模型](01-install-and-connect.md)。
- 提供 action 的外掛已安裝在後端，並且已把 action 註冊到 Backstage 的 actions registry。
- 名詞見[名詞表](../glossary.md)：工具、工具集、Backstage action、egress、唯讀、核准。

## 步驟

1. 找出你要開放的 action id。action id 的格式是 `<外掛 id>:<action 名稱>`。catalog 外掛提供這些 action：

   | action id                               | 唯讀 |
   | --------------------------------------- | ---- |
   | `catalog:get-catalog-model-description` | 是   |
   | `catalog:get-catalog-entity`            | 是   |
   | `catalog:validate-entity`               | 是   |
   | `catalog:query-catalog-entities`        | 是   |
   | `catalog:register-entity`               | 否   |
   | `catalog:unregister-entity`             | 否   |
   | `catalog:refresh-catalog-entity`        | 否   |

   其他外掛的 action id，可以在對話裡看到：工具呼叫的卡片會顯示 id（例如 `dev-actions:restart-service`）。也可以呼叫 `GET /api/ai-chat/sessions/<對話 id>/tools`，列出這個對話提供給模型的所有工具。

   action 只有在自己標了 `readOnly: true` 時才算唯讀。沒有標的 action，一律視為會改東西。

2. 讓後端的 actions 服務列出那些外掛的 action。在 `app-config.yaml` 的 `backend.actions.pluginSources` 列出外掛 id：

   ```yaml
   backend:
     actions:
       pluginSources:
         - catalog
         - dev-actions
   ```

   這是 Backstage 的設定，不屬於 `aiChat`。沒有列在這裡的外掛，它的 action 不會出現在聊天裡。

3. 在 `aiChat.toolsets` 定義工具集。鍵是工具集 id：

   ```yaml
   aiChat:
     toolsets:
       catalog-read:
         title: Catalog (read only)
         actions:
           - catalog:get-*
           - catalog:query-catalog-entities
           - catalog:validate-entity
         default: true
       catalog-write:
         title: Catalog (changes)
         actions: ['catalog:*']
         exclude:
           - catalog:get-*
           - catalog:query-*
           - catalog:validate-entity
       example-services:
         title: Example services
         actions: ['dev-actions:*']
         exclude: ['dev-actions:remove-service']
   ```

   - `actions` 是必填的 action id 樣式清單，不能是空的。`*` 代表任意字元，包含 `:`。樣式只支援 `*`，不支援正規表示式。
   - `exclude` 是不屬於這個工具集的樣式。同一個 action 符合 `actions`，又符合 `exclude` 時，它不在這個工具集。
   - 工具集 id 以英文字母開頭，可以含英文字母、數字、`-` 和 `_`。
   - 同一個 action 可以屬於多個工具集。

4. 決定哪些工具集預設開啟。`default: true` 的工具集，會在新對話建立時開啟。`default` 不設時是 `false`。沒有任何工具集設 `default: true` 時，新對話一開始沒有工具。使用者要自己在畫面上開啟。

5. 若某個工具集的 action 會把資料送出組織，加上 `egress: true`：

   ```yaml
   aiChat:
     toolsets:
       external-notify:
         title: Notifications to outside
         actions: ['notifications:*']
         egress: true
   ```

   `egress: true` 的工具集裡的 action，即使是唯讀，也一定要使用者核准。只要有一個包含這個 action 的工具集標了 `egress`，不論那個工具集有沒有開啟，這個 action 都要核准。

6. （選用）依外掛自動產生工具集，不必逐一列出。`autoToolsetsByPlugin` 預設是 `false`。設成 `true` 時，`backend.actions.pluginSources` 裡每個格式正確、又不在 `autoToolsetsExclude` 的外掛 id，會變成一個工具集：id 和顯示名稱都是外掛 id，`actions` 是 `['<外掛 id>:*']`，`default` 是 `true`，`egress` 是 `false`。

   ```yaml
   aiChat:
     autoToolsetsByPlugin: true
     autoToolsetsExclude: ['auth', 'scaffolder']
   ```

   `autoToolsetsExclude` 預設是空清單。外掛 id 不符合工具集 id 的格式時，後端略過它，並在記錄寫 `aiChat.autoToolsetsByPlugin: skipping ...`。`aiChat.toolsets` 裡同一個 id 只覆寫你寫下的欄位，可以不寫 `actions`。其他 id（例如 MCP 工具集）附加在清單後方。

7. 重新啟動後端。後端記錄會列出工具集：

   ```text
   AI chat toolsets: catalog-read, catalog-write, example-services
   ```

8. 在聊天頁確認。訊息框上方有 **Toolsets (n of m on)**，點開後每個工具集有一個勾選框。使用者可以在自己的對話開啟或關閉工具集，但只能用你定義的工具集。

   也可以用 HTTP 確認。`GET /api/ai-chat/toolsets` 列出使用者可用的工具集，每一筆有 `id`、`title`、`default` 和 `egress`。

## 結果

- 模型只拿到「已開啟的工具集」裡的工具。不在任何已開啟工具集的 action，模型看不到，也呼叫不了。
- `aiChat.toolsets` 和 `aiChat.autoToolsetsByPlugin` 都沒設時，後端建立一個 id 為 `default`、`actions: ['*']` 的工具集，每個對話都開著。兩者設了任一個，這個工具集就不存在。要保留「所有 action 都可用」，自己定義一個 `actions: ['*']` 的工具集。
- 唯讀、而且不在 `egress` 工具集的 action，直接執行。其他 action 讓 Run 停在 `waiting_approval`，等使用者按 **Allow** 或 **Deny**。
- 工具政策 `aiChat.policy` 可以把唯讀的 action 改成每次都問（`ask`），或完全禁止（`deny`）。被禁止的工具不會給模型。`policy` 的鍵是完整的 action id，不能用 `*`。
- action 的 `schema.secrets` 有值時（action 需要機密輸入），聊天不提供這個 action。
- 若 Agent 設了 `toolsets`（見 [02 — 設定 Agent](02-configure-agents.md)），模型只拿到 Agent 列出的工具集。使用者開啟了 Agent 沒列的工具集，也沒有作用。
- 使用者要有 `ai-chat.toolset.use` 權限才能用某個工具集。沒有開啟 Backstage 權限框架時，所有使用者可以用所有工具集。
- 要讓模型搜尋 TechDocs，在已安裝 Backstage search 後端的前提下，把 `search` 加進 `backend.actions.pluginSources`，並把唯讀的 `search:query` action 放進工具集。
- 預設情況下，action 會放在隨需工具目錄裡，等模型呼叫 `load_tools` 或綁定 `tools` 的 Skill 時才載入為原生工具。要把高頻 action 固定常駐，或關閉隨需載入，見 [20 — 接很多工具與 Skill 綁定工具](20-manage-many-tools.md)。

工具的輸入 schema 若含有參照循環（例如 catalog 與 search 外掛的查詢 action），在送給模型之前會先改寫：不再留下 `$ref`，巢狀位置則用一句簡短的「Nested value ...」文字說明。沒有循環的 schema 會原樣送出。引數仍會依照 action 原本的 schema 檢查。

這一篇用到的鍵：

| 鍵                      | 預設值   | 說明                                                            |
| ----------------------- | -------- | --------------------------------------------------------------- |
| `toolsets.<id>.actions` | 無，必填 | action id 樣式清單，`*` 代表任意字元                            |
| `toolsets.<id>.exclude` | 空       | 不屬於這個工具集的樣式                                          |
| `toolsets.<id>.title`   | 無       | 畫面顯示的名稱，不設時畫面顯示 id                               |
| `toolsets.<id>.default` | `false`  | 新對話是否開啟這個工具集                                        |
| `toolsets.<id>.egress`  | `false`  | 工具會把資料送出組織時設 `true`，一律要核准                     |
| `autoToolsetsByPlugin`  | `false`  | 為 `backend.actions.pluginSources` 的每個外掛 id 產生一個工具集 |
| `autoToolsetsExclude`   | `[]`     | `autoToolsetsByPlugin` 為 `true` 時要略過的外掛 id              |

完整的鍵見[設定參考](../reference/configuration.md#工具集與工具政策)。

## 出問題時

| 情況                                                                             | 原因與處理方式                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 模型看不到某個 action                                                            | 依序檢查：外掛有沒有列在 `backend.actions.pluginSources`；action 有沒有符合某個工具集的 `actions`，又沒被 `exclude` 排除；這個對話有沒有開啟那個工具集；Agent 的 `toolsets` 有沒有列它；使用者有沒有 `ai-chat.toolset.use` 權限 |
| 後端啟動失敗，訊息是 `aiChat.toolsets.<id>.actions must not be empty`            | `actions` 是空清單。至少列一個樣式                                                                                                                                                                                              |
| 後端啟動失敗，訊息是 `aiChat.toolsets.<id>: the id must start with a letter ...` | 工具集 id 的格式不對。改成以英文字母開頭，只用英文字母、數字、`-` 和 `_`                                                                                                                                                        |
| 新對話一開始沒有任何工具                                                         | 沒有工具集設 `default: true`，或 `autoToolsetsByPlugin` 為 `true` 但每個外掛 id 都被排除或略過。把常用的工具集設成 `default: true`，或從 `autoToolsetsExclude` 拿掉 id                                                          |
| 某個外掛沒有變成工具集                                                           | `autoToolsetsByPlugin` 不是 `true`，外掛 id 在 `autoToolsetsExclude`，或 id 不是合法的工具集 id。非法 id 的記錄是 `aiChat.autoToolsetsByPlugin: skipping ...`                                                                   |
| 唯讀的 action 還是要核准                                                         | 這個 action 在 `egress` 工具集，或 action 沒有標 `readOnly: true`。檢查 `egress` 設定，並確認 action 的註冊程式                                                                                                                 |
| `GET /api/ai-chat/toolsets` 少了某個工具集                                       | 使用者沒有那個工具集的 `ai-chat.toolset.use` 權限。見[權限參考](../reference/permissions.md)                                                                                                                                    |
| 設了 `aiChat.toolsets` 或 `autoToolsetsByPlugin` 後，原本可用的 action 不見了    | 隱含的 `default` 工具集不再存在。把需要的 action 加進你定義的工具集                                                                                                                                                             |

---

上一篇：[02 — 設定 Agent](02-configure-agents.md) ｜ 下一篇：[04 — 連接 MCP server](04-connect-mcp-servers.md) ｜ 回到[使用手冊索引](README.md)
