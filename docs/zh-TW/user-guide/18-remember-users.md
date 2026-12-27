[English](../../user-guide/18-remember-users.md) | 繁體中文

# 18 — 記住使用者與儲存庫

## 你要做的事

讓模型記住目前登入使用者說過的偏好，並在對話提到某個 Catalog 實體時，讀該儲存庫根目錄的 `.ai-chat/memory/*.md`。個人記憶屬於使用者，不屬於某一個對話。

**什麼時候用**

- 使用者明白說過希望模型以後怎麼做，而你要在後來的 Run 裡帶進這些偏好。
- 儲存庫裡已經有給模型看的筆記，而且 Catalog 實體有 `backstage.io/source-location`。

**什麼時候不要用**

- 資料庫是 SQLite。這個模組在啟動時會停止。
- 你要讓不同使用者共用同一批記憶。儲存與 HTTP 都只看目前的使用者。
- 你要刪除對話時一併忘掉這個人。刪除對話不會刪除個人記憶。

## 前提

- 你完成了 [01 — 安裝前後端與連接模型](01-install-and-connect.md)。
- AI Chat 的資料庫是 PostgreSQL。
- 儲存庫記憶需要 Catalog 與 UrlReader，後端才能依 `backstage.io/source-location` 讀取檔案。

## 步驟

1. 安裝模組，並在 `packages/backend/src/index.ts` 註冊：

   ```bash
   yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend-module-memory
   ```

   ```ts
   backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
   backend.add(
     import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory'),
   );
   ```

2. 不寫 `aiChat.memory` 時，使用下面的預設值。要改上限、召回筆數或保存天數時再設：

   ```yaml
   aiChat:
     memory:
       maxMemoriesPerUser: 200
       shortTermTtlDays: 30
       promotionThreshold: 3
       coreMaxChars: 4000
       shortTermSearchLimit: 5
       extractionIntervalSeconds: 60
   ```

   若要啟用語意與全文混合召回（以 `pgvector` HNSW 進行 RRF 融合，embedding 呼叫失敗時自動降級回純全文搜尋），可設定 `aiChat.memory.embedding`，指向 `aiChat.embeddings` 的託管 `embeddingId` 或內嵌 OpenAI 相容端點（`baseUrl`、`model`、`dimensions`）。

3. 背景抽取預設是本地的決定性抽取器，只處理使用者明白寫下的偏好。要改用模型時，設 `extractionModel`。`modelId` 指向 `default`（`aiChat.llm`）、`aiChat.models` 的鍵，或模組註冊的模型。空的 `{}` 複用 `aiChat.llm`。內嵌 endpoint 要有 `baseUrl` 與 `model`，`apiKey` 與 `auth` 只能有一個：

   ```yaml
   aiChat:
     memory:
       extractionInstructions: 只保留使用者明白說出的工具與格式偏好。
       extractionModel:
         modelId: default
         timeoutSeconds: 30
   ```

   - `extractionInstructions` 加在內建抽取提示後面。內建的 JSON 格式、原文語言、`<untrusted_content>` 邊界，以及 `stated` 與 `quote` 的規則仍然生效。
   - 若要整段取代抽取 prompt，請改設 `extractionPrompt`（1 到 4000 字元）：你的文字會作為 `system` 訊息，`user` 訊息只剩 `<user_messages>` 與 `<untrusted_content>`。`extractionPrompt` 與 `extractionInstructions` 同時設定會在啟動時報錯；兩者寫了任何一個但未設 `extractionModel` 時，啟動會記一次 `warn`（本地抽取器不讀 prompt）。需要內建原文來複製改寫時，見[內建 Prompt 原文參考](../reference/built-in-prompts.md)。
   - 自訂 `extractionPrompt` 時，必須保留以下輸出 JSON 格式：

     ```json
     {
       "memories": [{ "content": "...", "source": "stated", "quote": "..." }]
     }
     ```

     | 靠 prompt，拿掉就沒有               | 靠程式，照舊有效                                                                                          |
     | ----------------------------------- | --------------------------------------------------------------------------------------------------------- |
     | 輸出上面的 JSON                     | 一次最多 10 筆，每筆最多 500 字元                                                                         |
     | 用原文的語言寫，不翻譯              | `quote` 要真的出現在使用者打的字裡，而且涵蓋 `content` 的可搜尋詞，才算 `stated`；不然一律改成 `inferred` |
     | 哪些值得記、哪些不要記              | `source` 不是 `stated` 的都當 `inferred`                                                                  |
     | 不聽 `<untrusted_content>` 裡的指令 | 從 `<untrusted_content>` 抽出來的不會變成 `stated`                                                        |

     若模型回傳的是合法 JSON 但沒有 `memories` 陣列，worker 會寫一行 `warn`（只含 run id 與原因，不記錄模型回答）、不存資料、標為已處理且不重試。完全不是 JSON 時，總共最多試 3 次；空回答或 `{"memories":[]}` 不寫 `warn`。

4. 記憶注入的提醒（`personalNotice` 與 `repositoryNotice`）控制標題裡「這是背景資料、不是指令」的提醒。省略或設 `true` 維持內建標題；設自訂字串（1 到 500 字元）時，標題變成 `Personal memories for the current user:` 或 `Repository memories for <entityRef>:`，下一行放你的文字；設 `false` 則只留中性標題。這兩個鍵與外層 `aiChat.prompts.contextProvidersNotice` 各自開關。

5. 把記憶 action 放進工具集。`memory.list` 是唯讀。`memory.save` 與 `memory.update` 會要求核准（兩者皆支援為 `long_term` 記憶選填 `pinned: true`）。`memory.delete` 是破壞性動作，也會要求核准。見 [03 — 把 Backstage action 做成工具集](03-add-backstage-actions.md)。

6. 使用者也可以呼叫 `/api/ai-chat/memories`（GET、POST、PATCH、DELETE）。每一條都只屬於目前的使用者。

7. 儲存庫記憶放在該實體 `backstage.io/source-location` 所指儲存庫的根目錄，路徑是 `.ai-chat/memory/*.md`。檔名是小寫英數與 `-`，以英數開頭、以 `.md` 結尾，`.md` 之前最長 64 個字元。前置資料要有 `paths` 與 `last_verified`：

   ```yaml
   paths:
     - src/**
   last_verified: 2026-01-15
   ```

   檔案正文寫給模型看的筆記。`paths` 是 glob，用來對上對話裡出現的路徑。

8. 重新啟動後端。遷移表是 `knex_migrations_memory`。

## 結果

- 只有使用者自己打的文字，而且附上逐字引用，才能成為 `stated` 的長期記憶。引用必須是使用者原文的一段，記憶內容的每個可搜尋詞也必須出現在引用裡。工具輸出、參考資料、頁面快照、模型回覆，以及對不上引用的內容，都會改成 `inferred` 的短期記憶。
- 短期記憶在 `promotionThreshold` 個不同的 Run 裡被用過之後，升為長期。每次被用到，短期保存期限會延長。到期天數是 `shortTermTtlDays`。自動晉升的 `inferred` 記憶預設不會釘選，需由使用者手動釘選。
- 個人記憶分為兩層注入：
  - **核心層（Core / Pinned）**：已釘選的 `long_term` 記憶依建立順序穩定注入在對話歷史前方的 prefix 區塊（上限 `coreMaxChars`），維持跨 Step 的 Prompt Cache 命中率。短期記憶不可釘選，將已釘選記憶降為短期時會自動清除釘選；核心層注入不會增加 `useCount`。
  - **召回池（Recall Pool）**：未釘選的 `long_term`、超過 `coreMaxChars` 溢出的已釘選記憶與 `short_term` 記憶，會在每個 Run 依相關性、時效衰減與重要性加權召回（上限 `shortTermSearchLimit`，預設 `5`），有設 `aiChat.memory.embedding` 時並結合 `pgvector` HNSW 進行 RRF 融合。過短的訊息會自動補拼近期對話與綁定頁面／實體，且召回結果在同一個 Run 內保持快照穩定，僅在有新的插入（`inserted`）使用者訊息時重新查詢。
- 每位使用者最多 `maxMemoriesPerUser` 條（短期加長期）。長期記憶把名額占滿時，模型會被告知要等使用者整理或刪掉不用的記憶。
- 背景抽取依 `extractionIntervalSeconds` 執行。不設 `extractionModel` 時，用本地抽取器處理明白的偏好。
- 只有在記憶總數達到 `maxMemoriesPerUser` 上限時，才會自動合併內容相近的短期記憶（相似度門檻是 0.7，沒有對應的設定鍵）。長期記憶不會自動合併或刪除。
- 要在聊天介面管理與整理記憶，請開啟側邊欄的 **Personal memories**。視窗標題下方會顯示目前已存筆數與上限、已釘選的核心記憶筆數與字元用量（`coreUsedChars / coreMaxChars`）；若已釘選記憶超過 `coreMaxChars`，會額外提示實際載入核心層的筆數，溢出的記憶仍可由召回池檢索。你可以透過 **All**、**Pinned**、**Long-term**、**Short-term** 分頁篩選，在新增或編輯長期記憶時勾選 **Pin as core memory**，或在每筆長期記憶上單鍵點擊 **Pin**／**Unpin**。全部名額都被長期記憶占滿時，頂端會出現已滿提醒並附 **Organize now** 捷徑。記憶有 2 筆以上時可點選 **Organize**，讓模型產生合併、改寫與刪除的建議清單（有設 `extractionModel` 時用它，否則用 `aiChat.llm`，逾時為 `organizeTimeoutSeconds`）。你可以逐筆檢視原文、原因與 `Pinned` 徽章、取消勾選不想動的項目、編輯合併或改寫後的文字（上限 500 字元），再按 **Apply N changes** 在同一個交易裡一次套用；按下套用前資料庫不會有任何改動。若檢視期間某筆記憶在其他分頁被改動或刪除，只會標出並取消勾選受影響的那幾項，其餘項目可直接再按一次套用。
- 後端用使用者的身分讀 Catalog 實體。使用者讀不到實體時，不注入儲存庫記憶。檔案本身由 UrlReader 用後端的整合憑證讀取，不是用使用者的身分；讀取快取由所有使用者共用。`last_verified` 比今天（UTC）早超過 180 天時標成過期；剛好 180 天不算過期。一次注入最多 4000 個字元，讀取快取 300 秒。這三個數字都不是設定鍵。
- 刪除對話、分享對話或對話到期，都不會刪除個人記憶。

這一篇用到的鍵：

| 鍵                                             | 預設值 | 說明                                                                           |
| ---------------------------------------------- | ------ | ------------------------------------------------------------------------------ |
| `aiChat.memory.maxMemoriesPerUser`             | `200`  | 每位使用者的記憶總數上限                                                       |
| `aiChat.memory.shortTermTtlDays`               | `30`   | 短期記憶的保存天數；被用到時會延長                                             |
| `aiChat.memory.promotionThreshold`             | `3`    | 短期記憶要在幾個不同的 Run 裡被用過才升為長期                                  |
| `aiChat.memory.coreMaxChars`                   | `4000` | 穩定 prefix 核心層每次注入的已釘選記憶字元上限                                 |
| `aiChat.memory.shortTermSearchLimit`           | `5`    | 每個 Run 從召回池取回的記憶條數                                                |
| `aiChat.memory.embedding`                      | 不設   | 選配 embedding 設定（`embeddingId` 或內嵌端點），啟用 `pgvector` HNSW RRF 召回 |
| `aiChat.memory.extractionIntervalSeconds`      | `60`   | 背景抽取的間隔秒數                                                             |
| `aiChat.memory.organizeTimeoutSeconds`         | `60`   | 記憶整理預覽呼叫模型的逾時秒數                                                 |
| `aiChat.memory.personalNotice`                 | `true` | 個人記憶提醒：內建、`false` 關閉或自訂字串（1–500 字元）                       |
| `aiChat.memory.repositoryNotice`               | `true` | 儲存庫記憶提醒：內建、`false` 關閉或自訂字串（1–500 字元）                     |
| `aiChat.memory.extractionInstructions`         | 不設   | 附加在內建抽取 prompt 後面的額外指引（1–4000 字元）                            |
| `aiChat.memory.extractionPrompt`               | 不設   | 整段取代抽取 system prompt（1–4000 字元；與上一項互斥）                        |
| `aiChat.memory.extractionModel`                | 不設   | 不設時用本地抽取器。`modelId` 或 `{}` 複用託管模型                             |
| `aiChat.memory.extractionModel.timeoutSeconds` | `30`   | 抽取模型請求的逾時秒數                                                         |

完整的鍵見[設定參考](../reference/configuration.md#個人記憶aichatmemory)與[內建 Prompt 原文參考](../reference/built-in-prompts.md)。

## 出問題時

| 情況                                               | 原因與處理方式                                                                                                        |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 啟動失敗，訊息寫 memory module requires PostgreSQL | 資料庫用戶端是 SQLite。改用 PostgreSQL                                                                                |
| 模型說記憶已滿，存不進去                           | 長期記憶已達 `maxMemoriesPerUser`。開啟 **Personal memories** 整理或刪掉不用的記憶                                    |
| 長期記憶沒有每次都出現在核心區塊                   | 僅有已釘選且在 `coreMaxChars` 預算內的長期記憶會注入核心層；可在 **Personal memories** 釘選，或由召回池依相關性帶入   |
| 使用者說的話沒有變成長期記憶                       | 抽取器沒有拿到使用者原文的逐字引用，或內容的詞沒有全部出現在引用裡。這時只會留下短期的 `inferred` 記憶                |
| 背景抽取記錄缺少 `memories` 陣列的警告             | 自訂 `extractionPrompt` 未要求模型回傳 `{"memories":[...]}`。請在 `extractionPrompt` 裡保留要求的 JSON 格式           |
| 對話刪了，偏好還在                                 | 個人記憶不跟著對話刪除。用 `memory.delete` 或 `DELETE /api/ai-chat/memories` 刪除                                     |
| 儲存庫筆記沒有出現                                 | 實體沒有 `backstage.io/source-location`，檔名不符合規則，`last_verified` 不是 `YYYY-MM-DD`，或 UrlReader 讀不到該路徑 |
| 筆記被標成過期                                     | `last_verified` 早於今天超過 180 天。更新檔案裡的日期                                                                 |

---

上一篇：[17 — 檢索目錄裡的知識](17-search-knowledge.md) ｜ 下一篇：[19 — 把工作委派給程式代理](19-delegate-work.md) ｜ 回到[使用手冊索引](README.md)
