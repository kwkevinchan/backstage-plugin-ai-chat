[English](../../user-guide/00-try-locally.md) | 繁體中文

# 00 — 本機試跑

## 你要做的事

用這個 repo 的範例 Backstage app、範例後端和假模型伺服器，在本機跑出一段完整的對話。這個流程不需要 API key，也不需要連到外部網路。

**什麼時候用**

- 第一次看 AI Chat 的實際行為：串流回覆、工具呼叫、核准卡片。
- 要先確認 Run 怎麼停在 `waiting_approval`，再決定要不要裝進自己的 Backstage。
- 改了這個 repo 的程式，要在本機看結果。

**什麼時候不要用**

- 要把 AI Chat 裝進你自己的 Backstage app：改讀 [01 — 安裝前後端與連接模型](01-install-and-connect.md)。
- 要評估真實模型的回答品質：假模型只照固定腳本回答，見「結果」一節的腳本表。要接真實模型，見步驟 8。
- 要保留對話：範例後端把資料存在記憶體，後端重啟後對話全部消失。

## 前提

- 已安裝 Node.js 22 或 24，並已啟用 Corepack（這個 repo 用 Yarn 4）。
- 已取得這個 repo 的程式碼。
- 本機的連接埠 3000、7007、4010 沒有被其他程序使用。
- 名詞見[名詞表](../glossary.md)：對話、Run、Step、工具、核准。

## 步驟

1. 安裝相依套件：

   ```sh
   corepack enable
   yarn install
   ```

2. 在第一個終端機啟動假模型伺服器：

   ```sh
   yarn start:fake-llm
   ```

   終端機會印出 `Fake LLM listening on http://127.0.0.1:4010/v1`。

3. 在第二個終端機啟動範例後端和前端：

   ```sh
   yarn start
   ```

   第一次啟動要編譯前端，需要一到兩分鐘。終端機印出 `Listening on :7007`，後端就緒。若要改用新前端系統的範例 app，執行 `yarn start:next`。

4. 用瀏覽器開啟 `http://localhost:3000`，按 **Enter** 以 guest 身分登入。登入後，畫面導向 `/ai-chat`。

5. 在訊息框輸入 `list services`，按 Enter。對話出現一列 **List services**，狀態是 **Done**，接著出現回覆。唯讀工具不需要核准，所以直接執行。

6. 輸入 `restart payments`，按 Enter。對話出現 **Restart a service** 的核准卡片，狀態是 **Waiting for approval**。卡片顯示即將送出的輸入 `"name": "payments"`。這時 Run 停在 `waiting_approval`，工具還沒有執行。

7. 按 **Allow**。卡片顯示 `Allowed by user:default/guest` 和執行時間，狀態變成 **Done**。若按 **Deny**，工具不會執行。再輸入一次 `list services`，`payments` 的 `restarts` 是 1。這證明只有你核准的那一次呼叫改了狀態。

8. 若要改用真實模型，先停止 `yarn start`，設定三個環境變數，再重新啟動。這三個變數的名稱來自 `app-config.yaml`：

   ```sh
   export AI_CHAT_BASE_URL=https://api.openai.com/v1
   export AI_CHAT_MODEL=gpt-4o-mini
   export AI_CHAT_API_KEY=<你的 API key>
   yarn start
   ```

   真實模型不認得假模型的腳本指令，也不一定會呼叫 `dev-actions` 的工具。

9. 試完後，在兩個終端機各按 `Ctrl+C`。

## 結果

- 假模型伺服器在 `http://127.0.0.1:4010/v1`。環境變數 `FAKE_LLM_PORT` 可以改連接埠。
- 前端在 `http://localhost:3000`，後端在 `http://localhost:7007`，AI Chat 的路由在 `http://localhost:7007/api/ai-chat`。
- 範例後端用記憶體 SQLite（`:memory:`）。後端每次重啟，對話都會清空。
- 模型可用的工具有兩組：catalog 外掛的 action，和範例後端內建的四個 `dev-actions` action。唯讀的 action 直接執行，其他 action 要核准。`dev-actions` 的四個 action 裡，只有 `list-services` 是唯讀。
- 假模型依你的最後一則訊息回答：

| 輸入                | 假模型的行為                                         |
| ------------------- | ---------------------------------------------------- |
| `list ...`          | 呼叫 `list-services`（唯讀，直接執行）               |
| `restart <名稱>`    | 呼叫 `restart-service`（要核准）                     |
| `restart both`      | 一次呼叫兩個 `restart-service`（要核准兩次）         |
| `catalog ...`       | 呼叫 `query-catalog-entities`（唯讀）                |
| `plan ...`          | 呼叫內建的 `update_plan`，寫下三步的計畫             |
| `story`             | 逐字送出一段長文字                                   |
| `fail`              | 3 秒後回 HTTP 500，這個 Run 以失敗結束               |
| 其他                | 一段簡短的說明文字                                   |

## 出問題時

| 情況                                                                        | 原因與處理方式                                                                                     |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `yarn start` 印出 `EADDRINUSE`                                              | 連接埠 3000 或 7007 已被其他程序使用。停止那個程序後，再執行 `yarn start`                          |
| 送出訊息後 Run 失敗，後端記錄出現 `A run failed` 和 `errorName="ModelRequestError"` | 後端連不到模型。確認步驟 2 的終端機仍在執行。若你改了 `FAKE_LLM_PORT`，同步設定 `AI_CHAT_BASE_URL` |
| 輸入 `fail` 後 Run 失敗                                                     | 這是假模型的腳本：3 秒後回 HTTP 500。換成其他訊息即可                                              |
| 後端重啟後，左側的對話清單是空的                                            | 範例後端把資料存在記憶體。這是預期行為                                                             |
| 輸入 `restart payments` 後，卡片一直停在 **Waiting for approval**          | Run 在等你的決定。按 **Allow** 或 **Deny**                                                         |

---

下一篇：[01 — 安裝前後端與連接模型](01-install-and-connect.md) ｜ 回到[使用手冊索引](README.md)
