[English](../../user-guide/05-add-skills.md) | 繁體中文

# 05 — 加入 Skill

## 你要做的事

把團隊的作業程序寫成 `SKILL.md` 檔，放在後端能讀到的目錄。模型一開始只看到每個 Skill 的名稱和一行說明。它需要時，才用內建的 `load_skill` 工具讀全文。

**什麼時候用**

- 有一份很長的程序或規範（例如「重啟服務前要做的檢查」），不是每次對話都用得到。
- 不想讓這份文字佔用每一個 Step 的輸入，也不想改程式。
- 要讓不同 Agent 看到不同的程序。

**什麼時候不要用**

- 每次回答都要遵守的短規則：寫在 system prompt，見 [02 — 設定 Agent](02-configure-agents.md)。
- 要讓模型取得即時資料或執行動作：Skill 只是一段文字，不會執行任何東西。用 action（[03](03-add-backstage-actions.md)）或 MCP 工具（[04](04-connect-mcp-servers.md)）。
- 要用 Skill 核准或略過核准：做不到。Skill 的內容不能核准任何動作，也不能改變哪些工具要核准。

## 前提

- 已完成 [01 — 安裝前後端與連接模型](01-install-and-connect.md)。
- 可以編輯後端能讀到的檔案目錄。
- 名詞見[名詞表](../glossary.md)：Skill、Agent、工具、Step。

## 步驟

1. 建立 Skill 目錄。每個 Skill 是一個子目錄，裡面有一個 `SKILL.md`：

   ```text
   skills/
     restart-runbook/
       SKILL.md
   ```

2. 寫 `SKILL.md`。檔案開頭是 YAML 前言，接著是 Markdown 內文：

   ```markdown
   ---
   name: restart-runbook
   description: Steps to restart a service safely. Use it before you restart anything.
   ---

   # Restart runbook

   1. List the services and check the status.
   2. Restart one service at a time.
   3. List the services again and report the restart count.
   ```

   - `name` 必須和子目錄名稱相同。它就是 Skill 的 id。id 以英文字母開頭，可以含英文字母、數字、`-` 和 `_`。
   - `description` 是模型一直看得到的一行說明。它要寫清楚「什麼時候該載入這個 Skill」。空白和換行會被合併成一個空格，最長 1024 個字元。
   - 內文不能是空的。檔案大小上限是 256 KiB。

3. 在 `app-config.yaml` 指定目錄：

   ```yaml
   aiChat:
     skills:
       directories:
         - ./skills
   ```

   - 相對路徑從後端程序的工作目錄算起。用 `yarn start` 時，工作目錄是 `packages/backend`，所以 `./skills` 是 `packages/backend/skills`。部署時，寫絕對路徑比較不會出錯。
   - 後端只讀目錄的第一層子目錄。名稱以 `.` 開頭的子目錄、檔案，和沒有 `SKILL.md` 的子目錄，後端都略過。
   - 後端跟著符號連結走。但子目錄或 `SKILL.md` 實際指到目錄之外時，後端不啟動。

4. （選用）限制每個 Agent 可用的 Skill。`aiChat.agents.<id>.skills` 列出 Skill id。不設時，Agent 可以用所有已註冊的 Skill。設成 `[]` 時，Agent 沒有任何 Skill：

   ```yaml
   aiChat:
     skills:
       directories:
         - ./skills
     agents:
       default:
         skills: [restart-runbook]
   ```

5. （選用）從 catalog 載入 Skill。`skills.catalog.enabled` 預設是 `false`。設成 `true` 後，每個 Run 以後端使用者的身分查詢 `kind: AiResource`、`spec.type: skill` 的實體。Skill id 是 `metadata.name`。說明依序用 `metadata.description`、`metadata.title`、名稱。內文預設是來源位置上的 `SKILL.md`。註解 `ai-chat.backstage.io/skill-path` 可以改成另一個相對路徑，或 `allowedUrls` 底下的一個 `http`、`https` 網址。後端用 UrlReader 和自己的整合憑證讀檔，所以只讀實體檔案所在的儲存庫，以及 `allowedUrls` 列出的網址。

   ```yaml
   aiChat:
     skills:
       catalog:
         enabled: true
         agents: [sre]
         lifecycle: [production]
         cacheTtlSeconds: 300
   ```

   - `agents`：只留下 `spec.agents` 含有其中一個值的實體。不設就不依 Agent 過濾。
   - `lifecycle`：只留下 `spec.lifecycle` 是其中一個值的實體。不設就不依 lifecycle 過濾。
   - `allowedUrls`：允許讀取 Skill 檔案的網址前綴，例如 `https://github.com/acme/skills/`。絕對網址的 `skill-path`、source location 在另一個儲存庫，以及不是 GitHub、GitLab、Gitea、Bitbucket、Azure DevOps 形式的位置，都要在這裡列出。
   - `cacheTtlSeconds`：讀到的內文在記憶體裡保留幾秒。預設 `300`。`0` 關閉快取。允許的範圍見設定參考。
   - `spec.tools`：選填，宣告此 Skill 綁定的工具 ID 樣式清單（最多 50 條，語法同 `toolsets.actions`）。因為 catalog 的 Skill 在呼叫 `load_skill` 時才延遲讀取 `SKILL.md`，必須把工具樣式寫在 `AiResource` 實體的 `spec.tools`，才能在載入前顯示於可用技能清單與工具目錄。本地目錄 Skill 則直接寫在 `SKILL.md` frontmatter 的 `tools:`；後端模組註冊則傳給 `addSkill()`。見[20 — 接很多工具與 Skill 綁定工具](20-manage-many-tools.md)。

   目錄或後端模組已有相同 id 的 Skill 時，用那一份，catalog 的略過。catalog 的 Skill id 不合法或沒有可讀的網址時，後端略過並寫記錄。兩個 catalog 實體 id 相同時，兩個都略過並寫記錄。查詢 catalog 失敗時，記錄寫 `Failed to query catalog for AiResource skills`，這個 Run 沒有 catalog Skill。catalog 開啟時，Agent 的 `skills` 清單不在啟動時對照已知 id，因為 catalog Skill 是每個 Run 才查的。清單裡沒有任何來源提供的 id，對話裡就沒有它。

6. 重新啟動後端。後端在啟動時讀取所有 `SKILL.md` 的 `name`、`description` 與選填的 `tools`。記錄會出現這一行，其中的 skill 數量包含後端模組註冊的 Skill：

   ```text
   AI chat extensions: 1 agent(s), 0 runtime(s), 0 hook(s), 2 skill(s), 1 model client(s), 1 context provider(s)
   ```

7. 開始一個對話，確認模型拿得到 Skill。`GET /api/ai-chat/sessions/<對話 id>/tools` 的清單會有 `load_skill`。Agent 沒有任何 Skill 時（`skills: []`），清單沒有它。

8. 請模型做 Skill 涵蓋的事。模型呼叫 `load_skill`，工具輸入是 `{ "id": "restart-runbook" }`。工具結果是 `{ id, description, content }`（若該 Skill 綁定了隨需工具會一併回傳 `activatedTools`，超出 `maxLoadedTools` 則改回 `overflowTools`），`content` 是 `SKILL.md` 的內文。catalog 的 Skill 也是同一個工具。

## 結果

- 模型輸入的 system prompt 後面，附上一段「可用的 Skill」，列出每個 Skill 的 id 和說明，並說明用 `load_skill` 載入全文。`planning: required` 的 Agent，第一個 Step 沒有這一段。Skill 的全文只在模型呼叫 `load_skill` 之後才進入輸入。
- `load_skill` 是唯讀工具，預設直接執行，不需要核准。
- 載入 Skill 是一次工具呼叫。模型要到下一次呼叫才能用到內容，所以每載入一次 Skill，Run 多用一個 Step。`maxSteps` 預設是 10。
- 載入時，後端重新讀檔。改內文不用重啟後端，下一次載入就會讀到新內文。改 `name` 或 `description` 要重啟後端。
- 內文超過 `aiChat.maxToolOutputChars`（預設 20000 個字元）時，後端把它截短，並在結尾加上 `[Skill cut: N of M characters left out.]`。這個上限算的是整個輸出，包含 `id` 和 `description`。`aiChat.toolOutput` 的規則不適用於 `load_skill`。
- 模型把 Skill 的內容當成管理者寫的程序來遵守。這份程序不能核准任何動作，也不能改變哪些工具要核准。
- 兩個目錄或後端模組的 Skill id 相同時，後端不啟動。catalog 的 Skill 與目錄或模組的 id 相同時，用目錄或模組的那一份，catalog 的那一份略過。

這一篇用到的鍵：

| 鍵                               | 預設值                   | 說明                                                |
| -------------------------------- | ------------------------ | --------------------------------------------------- |
| `skills.directories`             | 空                       | Skill 目錄清單，每個目錄的第一層子目錄是一個 Skill  |
| `agents.<id>.skills`             | 不設：所有已註冊的 Skill | Agent 可以載入的 Skill id。`[]` 表示沒有            |
| `maxToolOutputChars`             | 20000                    | `load_skill` 輸出的字元數上限                       |
| `skills.catalog.enabled`         | `false`                  | 每個 Run 是否查詢 catalog 的 `AiResource` Skill     |
| `skills.catalog.agents`          | 不設                     | 只留 `spec.agents` 含其中一個值的實體               |
| `skills.catalog.lifecycle`       | 不設                     | 只留 `spec.lifecycle` 是其中一個值的實體            |
| `skills.catalog.allowedUrls`     | 不設                     | 除了實體所在儲存庫外，允許讀取 Skill 檔案的網址前綴 |
| `skills.catalog.cacheTtlSeconds` | `300`                    | 讀到的 `SKILL.md` 保留幾秒。`0` 關閉快取            |

完整的鍵見[設定參考](../reference/configuration.md#agent-與-skill)。

## 出問題時

| 情況                                                                                                        | 原因與處理方式                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 後端啟動失敗，訊息是 `aiChat.skills.directories entry './skills' cannot be read`                            | 目錄不存在，或相對路徑的起點不是你想的位置。改用絕對路徑                                                                                                                                  |
| 後端啟動失敗，訊息是 `<目錄>/SKILL.md: frontmatter name '<name>' must match directory name '<目錄>'`        | `name` 和子目錄名稱不同。改成相同                                                                                                                                                         |
| 後端啟動失敗，訊息是 `SKILL.md must start with YAML frontmatter (---)`                                      | 第一行不是 `---`。檔案開頭不能有空行或其他文字                                                                                                                                            |
| 後端啟動失敗，訊息含 `SKILL.md frontmatter requires name`、`must not be empty` 或 `at most 1024 characters` | 前言缺少 `name`，`description` 是空的，或 `description` 太長。補上或縮短                                                                                                                  |
| 後端啟動失敗，訊息是 `SKILL.md body must not be empty`                                                      | 前言之後沒有內文                                                                                                                                                                          |
| 後端啟動失敗，訊息是 `skill <id> is already defined`                                                        | 兩個 Skill 的 id 相同。改其中一個的 `name` 和目錄名稱                                                                                                                                     |
| 後端啟動失敗，訊息是 `aiChat.agents.<id>.skills: unknown skill <Skill id>`                                  | Agent 列了不存在的 Skill。檢查拼字和目錄。`skills.catalog.enabled` 為 `true` 時不做這項啟動檢查，不存在的 id 只是不會出現在對話裡                                                         |
| 新增了 Skill 目錄，模型卻沒有 `load_skill`                                                                  | 後端只在啟動時掃描目錄，重新啟動後端。也確認 Agent 的 `skills` 不是 `[]`                                                                                                                  |
| catalog 裡的 Skill 沒有出現                                                                                 | `skills.catalog.enabled` 不是 `true`，使用者讀不到該實體，`agents` 或 `lifecycle` 濾掉了它，id 不合法，或沒有可讀的網址。查詢失敗時記錄是 `Failed to query catalog for AiResource skills` |
| 模型從不載入 Skill                                                                                          | 模型是看 `description` 決定的。把 `description` 改成明確說出使用時機                                                                                                                      |
| 記錄有 `Failed to load skill <id>`，模型收到 `Could not load skill <id>.`                                   | 載入當下檔案讀不到，或超過大小上限，或連結指到目錄之外。檢查檔案                                                                                                                          |

---

上一篇：[04 — 連接 MCP server](04-connect-mcp-servers.md) ｜ 下一篇：[06 — 設定工具政策、核准與寫入次數上限](06-tool-policy-and-approvals.md) ｜ 回到[使用手冊索引](README.md)
