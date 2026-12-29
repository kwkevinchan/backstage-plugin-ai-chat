[English](../../user-guide/17-search-knowledge.md) | 繁體中文

# 17 — 檢索目錄裡的知識

## 你要做的事

讓模型搜尋使用者讀得到的 TechDocs；開啟 Catalog 來源後，也可搜尋 Catalog 實體文件。搜尋、大綱、章節閱讀，以及組織文件的草稿，都是唯讀的 action。要做語意檢索時，接上託管的 embedding，或在這個模組裡內嵌一個 endpoint。

**什麼時候用**

- 使用者問的是已經放在 TechDocs 裡的文件。
- 你要全文檢索，並在有 pgvector 時加上向量混合排序。
- 你要模型起草 ADR 或事後檢討，再由人審查。草稿本身不寫入 Git。

**什麼時候不要用**

- 資料庫是 SQLite。這個模組在啟動時會停止。
- 你只要 Backstage 的 `search:query`。那是一般 action，見 [03 — 把 Backstage action 做成工具集](03-add-backstage-actions.md)。
- 你要把起草的文件交給 `temporal-code-agent`。`knowledge.draft_org_doc` 只回傳 Markdown 與一段 `codeAgentSpec` 文字，不會啟動委派。那段文字不能用來把工作送給 `temporal-code-agent`。其他 worker 仍走 [10 — 把長任務交給 Temporal 或 A2A](10-async-tasks.md) 的派工。

## 前提

- 你完成了 [01 — 安裝前後端與連接模型](01-install-and-connect.md)。
- AI Chat 的資料庫是 PostgreSQL。全文檢索使用 `tsvector`。
- 使用者讀得到的 Catalog 實體已發佈 TechDocs。
- 要做向量檢索時，PostgreSQL 要有 pgvector。沒有 embedding 設定時，不需要這個延伸。

## 步驟

1. 安裝模組，並在 `packages/backend/src/index.ts` 註冊：

   ```bash
   yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge
   ```

   ```ts
   backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
   backend.add(
     import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge'),
   );
   ```

2. 不寫 `aiChat.knowledge` 時，模組用全文檢索與下面的預設值。要改同步間隔或回傳長度時再設：

   ```yaml
   aiChat:
     knowledge:
       syncIntervalSeconds: 300
       strongSignalRatio: 2
       topN: 20
       chunkTokenLimit: 256
       maxSectionChars: 12000
   ```

3. 選擇要索引的來源。預設只索引 TechDocs，範圍是所有帶 `backstage.io/techdocs-ref` 的實體。Catalog 的結構化查詢請用 Backstage 的 Catalog 與 Search 工具。要一併索引 Catalog 實體文件時，加上 `catalog`：

   ```yaml
   aiChat:
     knowledge:
       sources: [techdocs, catalog]
       catalog:
         kinds: [Component, API, System, Domain, Resource]
   ```

   `catalog.kinds` 預設就是上面的清單，所以不索引 `User`、`Group`、`Location`。移除某個來源後，下一次完整同步會把它的文件從索引刪除。

4. 選擇 embedding。

   只要全文檢索時（即使已設定 `aiChat.embedding`），設 `embedding: false`。它不能和 `embeddingId` 一起設定：

   ```yaml
   aiChat:
     knowledge:
       embedding: false
   ```

   只讓部分來源計算向量時，設 `embedding.sources`。其他來源用全文檢索，不會送到 embedding endpoint：

   ```yaml
   aiChat:
     knowledge:
       sources: [techdocs, catalog]
       embedding:
         sources: [techdocs]
   ```

   已設定 `aiChat.embedding`，而且 `aiChat.knowledge` 沒有自己的 embedding 時，模組會自動複用 id 為 `default` 的託管供應商。也可以明確指定 `aiChat.embedding`（`default`）或 `aiChat.embeddings.<id>`：

   ```yaml
   aiChat:
     embedding:
       baseUrl: https://embeddings.example.com/v1
       model: text-embedding-3-small
       dimensions: 1536
       apiKey: ${EMBEDDING_API_KEY}
     knowledge:
       embeddingId: default
   ```

   `apiKey` 與 `auth`（`oauth2-client-credentials`）只能有一個。`aiChat.embeddings.<id>` 的欄位與 `aiChat.embedding` 相同。

   要內嵌 endpoint 時，不要設 `embeddingId`。`baseUrl`、`model`、`dimensions` 必填，`apiKey` 與 `auth` 仍然只能有一個：

   ```yaml
   aiChat:
     knowledge:
       embedding:
         baseUrl: https://embeddings.example.com/v1
         model: text-embedding-3-small
         dimensions: 1536
         sendDimensions: false
         apiKey: ${EMBEDDING_API_KEY}
         timeoutSeconds: 30
   ```

   `aiChat.knowledge.embeddingId` 與 `aiChat.knowledge.embedding.embeddingId` 不能同時設定。`embedding.embeddingId` 也不能和內嵌的 `baseUrl`、`model`、`dimensions`、`apiKey`、`auth` 一起設定。

5. 把四個 action 放進一個工具集，並在這個對話裡開啟它：`knowledge.search`、`knowledge.get_doc_outline`、`knowledge.read_section`、`knowledge.draft_org_doc`。四個都是唯讀。見 [03 — 把 Backstage action 做成工具集](03-add-backstage-actions.md)。

6. 重新啟動後端。第一次啟動會建立知識索引的資料表。遷移表是 `knex_migrations_knowledge`。

7. 用一個讀得到該文件的使用者登入，請模型搜尋一篇已知的文件。

## 結果

- 排程依 `syncIntervalSeconds` 做增量同步。文件內容的 SHA-256 沒變就略過。Catalog 刪除或 TechDocs 回 404 的文件會從索引移除。暫時性的非 404 錯誤會保留已索引的 TechDocs。有變動的文件以每批約 64 段寫入。embedding endpoint 回 HTTP 429 時，這一輪停止索引、不刪除任何文件，下一輪再試。
- 全文檢索使用 ASCII 與中日韓雙字元。每個檢索通道在章節去重前最多各取 `topN` 個候選區塊（預設 `20`）；因此即使 `knowledge.search` 的 `limit` 最高可填 `50`，純全文模式（或跳過 RRF 時）在預設設定下最多只會回傳 `topN` 個章節，若要取得更多章節須調高 `aiChat.knowledge.topN`（同一章節有多個區塊命中時，去重後筆數會更少）。第一名與第二名的全文分數比達到 `strongSignalRatio`，或只有一筆命中時，直接回全文結果，不做 RRF。其他情況在有向量時做混合 RRF，常數 k 是 60。k 與每批 64 段不是設定鍵。
- 使用者讀不到的實體不會出現在 `knowledge.search`。大綱、章節與草稿對讀不到或找不到的文件回 NotFound，不透露文件是否存在。
- `knowledge.read_section` 依 `maxSectionChars` 分頁。
- `knowledge.draft_org_doc` 回傳 Markdown，以及一段圍起來的 `codeAgentSpec`。它不保存 Git 憑證，也不啟動委派或長任務。
- 內嵌請求預設不送 `dimensions`。`sendDimensions` 為 false。
- 向量維度與現有 `embedding` 欄位不一致時，後端在啟動時停止。錯誤會要求改欄位或刪欄位後再重新索引。更換 embedding 模型後，已存的向量要重新索引，才會與新模型一致。

這一篇用到的鍵：

| 鍵                                          | 預設值                                                 | 說明                                                                                 |
| ------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `aiChat.knowledge.syncIntervalSeconds`      | `300`                                                  | 增量同步的間隔秒數                                                                   |
| `aiChat.knowledge.sources`                  | `['techdocs']`                                         | 要索引的來源：`techdocs`、`catalog`                                                  |
| `aiChat.knowledge.catalog.kinds`            | `['Component', 'API', 'System', 'Domain', 'Resource']` | `catalog` 來源的實體種類                                                             |
| `aiChat.knowledge.embedding`                | 不設                                                   | `false` 只關閉這個模組的向量                                                         |
| `aiChat.knowledge.embedding.sources`        | `sources` 全部                                         | 要計算向量的來源                                                                     |
| `aiChat.knowledge.strongSignalRatio`        | `2`                                                    | 全文第一名明顯領先時，不做 RRF                                                       |
| `aiChat.knowledge.topN`                     | `20`                                                   | 每個檢索通道在融合前取出的候選數                                                     |
| `aiChat.knowledge.chunkTokenLimit`          | `256`                                                  | 索引用小區塊的 token 預算                                                            |
| `aiChat.knowledge.maxSectionChars`          | `12000`                                                | `knowledge.read_section` 每一頁最多幾個字元                                          |
| `aiChat.knowledge.embeddingId`              | 不設                                                   | 複用 `default` 或 `aiChat.embeddings.<id>`。不設時，有 `aiChat.embedding` 就自動複用 |
| `aiChat.knowledge.embedding.timeoutSeconds` | `30`                                                   | 內嵌 embedding 請求的逾時秒數                                                        |
| `aiChat.knowledge.embedding.sendDimensions` | `false`                                                | 內嵌請求是否帶上 `dimensions`                                                        |
| `aiChat.embedding.provider`                 | `openai-compatible`                                    | 託管 embedding 的供應商                                                              |
| `aiChat.embedding.model`                    | 設定這個區塊時必填                                     | 送給 embedding endpoint 的模型名稱                                                   |
| `aiChat.embedding.dimensions`               | 設定這個區塊時必填                                     | 向量維度                                                                             |

完整的鍵見[設定參考](../reference/configuration.md#知識檢索aichatknowledge)。託管 embedding 的其餘欄位見[模型](../reference/configuration.md#模型)。

## 出問題時

| 情況                                                                     | 原因與處理方式                                                                                                    |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| 啟動失敗，訊息寫 knowledge module requires PostgreSQL                    | 資料庫用戶端是 SQLite。改用 PostgreSQL                                                                            |
| 啟動失敗，訊息要求 `CREATE EXTENSION IF NOT EXISTS vector`               | 開了 embedding，但資料庫沒有 pgvector，或角色不能建立延伸。請資料庫管理員建立延伸，或拿掉 embedding，只留全文檢索 |
| 啟動失敗，訊息寫 embedding column has type vector(N)，與 dimensions 不符 | 已有欄位的維度與設定不同。依錯誤說明改欄位或刪欄位，再重新索引                                                    |
| 啟動失敗，訊息寫 cannot combine embeddingId                              | 同時設了兩種 `embeddingId`，或把 `embeddingId` 與內嵌欄位放在一起。只留一種                                       |
| 沒有 TechDocs 的 Catalog 實體搜尋不到                                    | `catalog` 來源預設關閉。把 `catalog` 加進 `aiChat.knowledge.sources`                                              |
| 搜尋沒有結果，但文件在 Catalog 裡                                        | 這個使用者讀不到該實體，或同步還沒跑完。用讀得到文件的使用者再試，並看 `syncIntervalSeconds`                      |
| 模型起草了文件，但沒有開 pull request                                    | 草稿只回傳文字。它不會把工作送給 `temporal-code-agent`。見 [19 — 把工作委派給程式代理](19-delegate-work.md)       |

---

上一篇：[16 — 分享與複製對話](16-share-and-fork.md) ｜ 下一篇：[18 — 記住使用者與儲存庫](18-remember-users.md) ｜ 回到[使用手冊索引](README.md)
