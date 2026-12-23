[English](../../user-guide/08-set-limits.md) | 繁體中文

# 08 — 設定 Run 的上限

## 你要做的事

限制一個 Run 能做多少事、跑多久、輸出多長，以及同時能有幾個 Run。你設定三層上限：

- 一個 Run 裡面：Step 數、工具呼叫次數、逾時、工具輸出長度。
- 一位使用者：同時有幾個沒結束的 Run。
- 一個後端：同時執行幾個 Run。

每個上限都有預設值。這一篇說明每個上限超過時，後端怎麼做、使用者看到什麼。

**什麼時候用**

- 模型一直呼叫工具、停不下來，你要它早一點停（`maxSteps`、`maxToolCallsPerRun`）。
- 某些 action 很慢，或常常沒有回應（`toolTimeoutSeconds`）。
- 某個工具的輸出很大，佔滿模型的輸入（`maxToolOutputChars`、`toolOutput`）。
- 後端的記憶體或模型伺服器的額度有限，你要限制同時執行的 Run（`concurrentRunsLimit`、`runsPerUser`）。

**什麼時候不要用**

- 要限制每分鐘的寫入次數，或核准的等待時間：見 [06 — 設定工具政策、核准與寫入次數上限](06-tool-policy-and-approvals.md)。
- 要限制每分鐘呼叫模型的次數：用 `aiChat.llm.requestsPerMinute`，見[設定參考](../reference/configuration.md#模型)。
- 要限制長對話給模型的內容：用 `aiChat.context`，見[設定參考](../reference/configuration.md#模型輸入與使用者輸入)。
- 要限制訊息的圖片、引用、插入訊息和佇列：見 [09 — 設定圖片附件與訊息輸入的上限](09-attachments-and-input.md)。

## 前提

- 已完成 [01 — 安裝前後端與連接模型](01-install-and-connect.md)。
- 名詞見[名詞表](../glossary.md)：Run、Step、等待核准、工具結果。

## 步驟

1. 設定一個 Run 裡面的上限。下面的值都是預設值：

   ```yaml
   aiChat:
     maxSteps: 10
     maxToolCallsPerRun: 30
     maxToolCallsPerStep: 8
     readConcurrency: 4
   ```

   - `maxSteps`：一個 Run 最多呼叫模型幾次。每次呼叫是一個 Step。摘要和標題也呼叫模型，但不算 Step。
   - `maxToolCallsPerRun`：一個 Run 裡，模型最多要求幾次工具呼叫。
   - `maxToolCallsPerStep`：模型一次回答最多要求幾次工具呼叫。多出來的呼叫被拒絕，而且仍算進 `maxToolCallsPerRun`。
   - `readConcurrency`：同一次回答裡，同時執行幾個唯讀的呼叫。不是唯讀的呼叫一律單獨執行。
   - 一個 Run 從使用者送出一則訊息開始。核准後接著跑的還是同一個 Run，所以核准前後的 Step 和工具呼叫一起算。

2. 設定時間的上限：

   ```yaml
   aiChat:
     toolTimeoutSeconds: 60
     runTimeoutSeconds: 300
   ```

   - `toolTimeoutSeconds`：一次工具呼叫最多幾秒。1 到 600 的整數。
   - `runTimeoutSeconds`：一個 Run 最多工作幾秒，不算等待核准的時間。工作時間包含重試、兩次嘗試之間的等待，以及等待每分鐘上限的時間。1 到 600 的整數。
   - `aiChat.llm.maxRetries` 和 `aiChat.models.<id>.maxRetries`：還沒產生任何輸出的失敗請求最多重試幾次。0 到 5 的整數。預設是 2，所以一個請求最多送 3 次。閘道完全不通時，請求量最多可以到 3 倍。設 `maxRetries: 0` 就只送一次。每一次重試都再佔一次 `requestsPerMinute`。一個 Step 不管嘗試幾次都只算一個 Step。Embedding，以及記憶或知識模組透過 `AiChatModelsHandle` 發出的模型呼叫，不會重試。外部執行環境不在範圍內。失敗的嘗試仍可能被模型伺服器計費。記錄的 token 用量是伺服器最後回報的那一次。

   ```yaml
   aiChat:
     llm:
       maxRetries: 2
   ```

   - 上限 600 秒是 Backstage `auth.backstageTokenExpiration` 允許的最短 token 壽命。工具用使用者的 token 執行，所以 Run 不能比 token 活得久。
   - 等待核准的時間由 `aiChat.approvalTimeoutSeconds` 另外限制，見 06。

3. 設定使用者和後端的上限：

   ```yaml
   aiChat:
     runsPerUser: 3
     concurrentRunsLimit: 10
   ```

   - `runsPerUser`：一位使用者同時最多有幾個沒結束的 Run。所有對話一起算，共用同一個資料庫的所有後端也一起算。等待核准的 Run 也算。
   - `concurrentRunsLimit`：這個後端同時執行幾個 Run。每個後端各自計算。等待核准的 Run 沒有後端在執行，不佔名額。
   - `concurrentRunsLimit` 可以是 0。0 表示這個後端不執行 Run，只回答其他路由。
   - `concurrentRunsLimit` 的預設值 10 是暫定的值。請依後端的記憶體和模型伺服器的負載調整。

4. 設定工具輸出的長度：

   ```yaml
   aiChat:
     maxToolOutputChars: 20000
     toolOutput:
       'catalog:*':
         maxOutputChars: 5000
       'dev-actions:list-services':
         maxOutputChars: 2000
         redact: [serviceUrl]
   ```

   - `maxToolOutputChars`：每個工具輸出最多保留幾個字元，包含 Backstage action、MCP 工具和 `load_skill`。至少 100。
   - `toolOutput` 的鍵是工具 id 樣式，`*` 比對任何字元。`maxOutputChars` 是 100 到 `maxToolOutputChars` 的整數。
   - 多個樣式都符合同一個工具時，取最小的 `maxOutputChars`，所有 `redact` 欄位都套用。
   - `redact` 列出的欄位，值換成 `"[redacted]"`。原值不存進資料庫、不送給模型。
   - `toolOutput` 的鍵不得是 `update_plan` 或 `load_skill`。

5. 重新啟動後端。值不合規則時，後端停止啟動，訊息寫出哪個鍵錯了。例如：

   ```text
   aiChat.maxToolOutputChars must be an integer of at least 100, got 50
   ```

## 結果

每個上限超過時，後端這樣處理：

| 上限                               | 超過時後端怎麼做                                                                                                 | 使用者或用戶端看到什麼                                                                                                                    |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `maxSteps`                         | 不再呼叫模型。Run 結束，狀態是 `completed`，結束原因是 `max_steps`。最後一個 Step 的工具呼叫都有結果             | 已經執行的工具結果留在對話裡。後端不另外寫回答                                                                                            |
| `maxToolCallsPerRun`               | 超過的呼叫不執行，結果是 `denied`，原因是 `run_limit`。用完後不再呼叫模型，Run 結束，結束原因是 `max_tool_calls` | 卡片寫 `Blocked: call limit for this run.`                                                                                                |
| `maxToolCallsPerStep`              | 同一次回答裡超過的呼叫不執行，結果是 `denied`，原因是 `step_limit`。其他呼叫照常處理                             | 卡片寫 `Blocked: tool call limit for this step.`                                                                                          |
| `toolTimeoutSeconds`               | 那次呼叫的結果是 `timeout`。模型在下一個 Step 讀到它，Run 繼續                                                   | 結果寫 `The tool did not answer within <n> seconds. It may still have made its change, and it is not run again.`                          |
| `runTimeoutSeconds`                | Run 結束，狀態是 `completed`，結束原因是 `timeout`。還在等待或已核准、但還沒執行的呼叫不執行                     | Run 停止，沒有新的回答                                                                                                                    |
| `runsPerUser`                      | 拒絕新的訊息，不建立 Run，也不存這則訊息                                                                         | HTTP 429，`error.name` 是 `TooManyActiveRuns`，訊息是 `You have <n> runs going on. Wait for one to end, or stop one.`。不帶 `Retry-After` |
| `concurrentRunsLimit`              | 在建立 Run 之前拒絕新的訊息、核准決定或佇列                                                                      | HTTP 503，`error.name` 是 `BackendBusy`，標頭 `Retry-After: 3`。畫面自己重送。負載平衡器可以把重送交給別的後端                            |
| `maxToolOutputChars`、`toolOutput` | 輸出截到上限，其餘的不存                                                                                         | 結果寫 `The output was cut: the stored output is at most <n> characters of <原長度>.`                                                     |

- 工具逾時時，action 可能還在執行。後面的唯讀呼叫不等它。同一次回答裡、後面不是唯讀的呼叫不執行。
- 上限太低時，Run 會在模型寫出回答之前結束。
- 後端每 30 秒檢查一次租約過期和等待核准逾時的 Run。

這一篇用到的鍵：

| 鍵                                         | 預設值               | 範圍                         |
| ------------------------------------------ | -------------------- | ---------------------------- |
| `maxSteps`                                 | `10`                 | 正整數                       |
| `maxToolCallsPerRun`                       | `30`                 | 正整數                       |
| `maxToolCallsPerStep`                      | `8`                  | 正整數                       |
| `readConcurrency`                          | `4`                  | 正整數                       |
| `toolTimeoutSeconds`                       | `60`                 | 1 到 600                     |
| `runTimeoutSeconds`                        | `300`                | 1 到 600                     |
| `llm.maxRetries`、`models.<id>.maxRetries` | `2`                  | 0 到 5                       |
| `runsPerUser`                              | `3`                  | 正整數                       |
| `concurrentRunsLimit`                      | `10`                 | 0 或正整數                   |
| `maxToolOutputChars`                       | `20000`              | 至少 100                     |
| `toolOutput.<樣式>.maxOutputChars`         | `maxToolOutputChars` | 100 到 `maxToolOutputChars`  |
| `toolOutput.<樣式>.redact`                 | `[]`                 | 欄位名稱，每個 1 到 200 字元 |

完整的鍵見[設定參考](../reference/configuration.md#run-的上限)。錯誤本文的格式見 [HTTP API 參考](../reference/http-api.md#錯誤本文)。

## 出問題時

| 情況                                                                                                                        | 原因與處理方式                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Run 結束了，但模型沒有回答                                                                                                  | Run 的結束原因是 `max_steps`、`max_tool_calls` 或 `timeout`。用 `GET /api/ai-chat/sessions/<對話 id>` 看 `runs[].endReason`，調高對應的上限 |
| 工具卡片寫 `Blocked: tool call limit for this step.`                                                                        | 模型一次要求的呼叫超過 `maxToolCallsPerStep`。模型通常會在下一個 Step 再要求。需要時調高這個值                                              |
| 工具結果是 `timeout`，但系統其實已經改了                                                                                    | action 比 `toolTimeoutSeconds` 慢。後端不重做這次呼叫。調高 `toolTimeoutSeconds`，或把 action 改成長任務                                    |
| 送訊息收到 429 `TooManyActiveRuns`                                                                                          | 使用者在其他對話已有 `runsPerUser` 個沒結束的 Run，包含等待核准的 Run。核准、拒絕或停止其中一個                                             |
| 送訊息收到 503 `BackendBusy`                                                                                                | 這個後端已經在執行 `concurrentRunsLimit` 個 Run。在 `Retry-After` 秒後重送。常常發生時，加後端或調高這個值                                  |
| 模型說工具結果不完整                                                                                                        | 輸出超過 `maxToolOutputChars` 或 `toolOutput` 的上限，被截斷了。調高上限，或讓 action 回傳比較少的資料                                      |
| 後端啟動失敗，訊息是 `aiChat.runTimeoutSeconds must be at most 600, got ...`                                                | 值超過 600。改成 600 以下                                                                                                                   |
| 後端啟動失敗，訊息是 `aiChat.toolOutput.<樣式>.maxOutputChars must be an integer from 100 to aiChat.maxToolOutputChars ...` | `maxOutputChars` 比 100 小，或比 `maxToolOutputChars` 大                                                                                    |

---

上一篇：[07 — 用權限政策控制讀取、停止與工具集](07-configure-permissions.md) ｜ 下一篇：[09 — 設定圖片附件與訊息輸入的上限](09-attachments-and-input.md) ｜ 回到[使用手冊索引](README.md)
