[English](../../user-guide/14-troubleshoot.md) | 繁體中文

# 14 — 排查常見問題

## 你要做的事

從畫面或 HTTP 回應的症狀，找出原因和處理方式。這一篇涵蓋四種情況：

- 後端回了錯誤的狀態碼：400、401、403、404、409、429、503。
- 串流斷線。
- Run 停住不動。
- 模型看不到某個工具。

**什麼時候用**

- 使用者回報「送不出去」、「一直轉圈」、「伺服器忙碌」或「工具不見了」。
- 你在寫呼叫 HTTP API 的程式，要知道每個錯誤代表什麼。

**什麼時候不要用**

- 後端啟動就失敗：訊息會寫出是哪一個設定鍵錯了。對照那個鍵所屬的那一篇使用手冊的「出問題時」，或[設定參考](../reference/configuration.md)。
- 要看每條路由的完整錯誤清單：見 [HTTP API 參考](../reference/http-api.md)。

## 前提

- 你看得到後端的記錄，最好也看得到 OpenTelemetry 指標。記錄和指標的清單見[可觀測性](../observability.md)。
- 用瀏覽器的開發者工具，或用 `curl` 帶使用者的 token，看得到 HTTP 回應的狀態碼和本文。
- 名詞見[名詞表](../glossary.md)：Run、等待核准、租約、Run 被標成 `expired`、工具集、工具政策、權限。

## 步驟

1. **情況 A：後端回了錯誤的狀態碼**

   錯誤的本文是 Backstage 的格式：`{ "error": { "name", "message" }, "request", "response": { "statusCode" } }`。先看 `error.name`，它分辨同一個狀態碼的不同原因。`error.message` 給人看，程式不要依賴它的文字。完整的名稱清單見 [HTTP API 參考的錯誤名稱](../reference/http-api.md#錯誤名稱)。

   | 狀態 | `error.name`                                                                         | 代表什麼                                                                                                        | 處理方式                                                                               |
   | ---- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
   | 400  | `InputError`                                                                         | 本文不符合規則，或指定的工具集、Agent、實體不存在。訊息是 `Invalid request: <欄位>: <原因>`                     | 照訊息改請求。工具集和 Agent 的 id 必須是設定裡的                                      |
   | 400  | `ImagesNotSupported`、`TooManyAttachments`、`TooManyReferences`、`TooManyImageBytes` | 圖片或引用超過上限，或模型、外部 runtime 不讀圖片                                                               | 用 `GET /api/ai-chat/input-config` 讀目前的上限                                        |
   | 401  | `AuthenticationError`                                                                | 請求沒有憑證                                                                                                    | 帶上使用者的 Backstage token                                                           |
   | 403  | `NotAllowedError`                                                                    | 憑證不是使用者的，例如服務 token。每條路由只接受使用者                                                          | 改用使用者的 token。聊天不給服務呼叫                                                   |
   | 404  | `NotFoundError`                                                                      | 對話、Run、工具呼叫或長任務不存在；或呼叫者不是擁有者；或 `ai-chat.session.read`、`ai-chat.run.cancel` 沒有通過 | 確認 id 和登入的使用者。後端不分辨「不存在」和「沒有權限」，避免洩漏別人的對話是否存在 |
   | 409  | `ConflictError`                                                                      | 這個對話已經有沒結束的 Run；或呼叫、Run 不在請求要的狀態                                                        | 等目前的 Run 結束，或把訊息排進佇列                                                    |
   | 429  | `TooManyActiveRuns`                                                                  | 使用者沒結束的 Run 已經有 `aiChat.runsPerUser` 個（預設 3），等待核准的也算                                     | 等其他對話的 Run 結束，或去決定等待中的核准。這個回應不帶 `Retry-After`                |
   | 429  | `AsyncTaskPollLimited`                                                               | 讀長任務狀態的次數超過 `polling.maxPerMinute`                                                                   | 照 `Retry-After: 60` 等。見 [10 — 把長任務交給 Temporal 或 A2A](10-async-tasks.md)     |
   | 503  | `BackendBusy`                                                                        | 這個後端同時跑的 Run 已經到 `aiChat.concurrentRunsLimit`（預設 10）                                             | 回應帶 `Retry-After: 3`。後端還沒建立 Run。等一下再送，負載平衡器可能交給別的後端      |
   | 503  | `ServiceUnavailableError`                                                            | 這個後端正在關機                                                                                                | 回應帶 `Retry-After: 1`。等一下再送                                                    |

   - 收到 503 時，畫面依 `Retry-After` 等，最多重送 3 次。都失敗時，畫面顯示 `The server is busy. Try again in a moment.`。
   - `BackendBusy` 常常出現時，看指標 `ai_chat.run.active` 和 `ai_chat.run.refused`，再決定加 replica，或提高 `concurrentRunsLimit`。
   - 串流開始後才發生的錯誤，不會改變狀態碼。畫面從串流收到一段錯誤訊息。錯誤的原因不送給畫面，只寫在後端記錄 `A run failed`。

2. **情況 B：串流斷線**

   - 斷線不會停止 Run。Run 在後端繼續跑。
   - Run 還沒結束時，畫面自己重新接上：第一次等 1 秒，每次加倍，最多等 15 秒，最多試 5 次。重新接上用 `GET /api/ai-chat/sessions/<對話 id>/stream`。後端從這個 Run 的第一筆紀錄重播，畫面不會重複顯示。
   - 試了 5 次還失敗時，錯誤留在畫面上，畫面顯示已存下的內容。使用者送出新訊息、做核准決定或按停止，計數重新開始。
   - 經常斷線時，檢查負載平衡器或代理伺服器：
     - 閒置逾時要長於 15 秒。後端每 15 秒送一行 `: keep-alive`。
     - 不要緩衝或壓縮 `text/event-stream`。
   - 重新接上回 204：這個對話沒有進行中的 Run，Run 已結束，或在等待核准。重新整理畫面看結果。

3. **情況 C：Run 停住不動**

   先用 `GET /api/ai-chat/sessions/<對話 id>` 看 Run 的狀態，再照下表處理：

   | Run 的狀態                         | 原因                                         | 處理方式                                                                                                                                                                                 |
   | ---------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `waiting_approval`                 | 有工具呼叫在等使用者決定。這時沒有後端在跑它 | 在畫面上允許或拒絕。超過 `aiChat.approvalTimeoutSeconds`（預設 86400 秒）沒有決定時，Run 被標成 `expired`，結束原因 `approval_timeout`                                                   |
   | `waiting_approval`，但都已經決定了 | 決定寫進去之後、Run 接著跑之前，請求斷了     | 呼叫 `POST /api/ai-chat/sessions/<對話 id>/resume`。後端接著跑                                                                                                                           |
   | `running`，跑它的後端已經停了      | 租約沒有續                                   | 租約 30 秒。排程每 30 秒把這種 Run 標成 `expired`。之後對話可以開始新的 Run。裝了通知模組時，擁有者收到通知，見 [13 — 通知被中斷的回覆](13-notifications.md)                             |
   | `running`，很久沒有新的內容        | 模型或工具很慢                               | 一次模型呼叫最多等 `aiChat.llm.timeoutSeconds`（預設 120 秒）。一次工具呼叫最多等 `aiChat.toolTimeoutSeconds`（預設 60 秒）。整個 Run 最多工作 `aiChat.runTimeoutSeconds`（預設 300 秒） |
   | 按了停止，還是 `running`           | 停止請求還沒傳到跑它的後端                   | 停止回 202。迴圈被要求停止後，10 秒內還沒停的 Step 不再等，Run 直接寫成 `cancelled`                                                                                                      |

   - Run 到了 `runTimeoutSeconds` 時，結束為 `completed`，結束原因 `timeout`。等待核准的時間不算在內。`timeout` 是 Run。一次模型呼叫在 `aiChat.llm.timeoutSeconds` 內沒有回答時，Run 失敗，結束原因是 `model_timeout`。
   - Run 到了 `maxSteps` 或 `maxToolCallsPerRun` 時，結束為 `completed`，結束原因 `max_steps` 或 `max_tool_calls`。
   - 模型達到輸出上限、而且有留下文字時，Run 結束為 `completed`，結束原因 `output_limit`。文字保留。那一次回答裡的工具呼叫不會執行，佇列暫停，對話也不會取標題。內容過濾留下部分文字時，結束為 `completed`，結束原因 `content_filter`，佇列和標題的規則相同。什麼都沒留下時，Run 失敗，結束原因是 `model_output_limit` 或 `model_content_filter`。
   - 失敗的模型呼叫存 `model_<reason>`（`model_unreachable`、`model_rate_limited`、`model_server_error`、`model_rejected`、`model_invalid_response`、`model_interrupted`、`model_empty`，以及上面兩個），不再是 `error`。畫面只會顯示一則對應的固定句子與 **Retry** 按鈕（重新整理後仍在）。模型伺服器的回應本文不會進畫面，日誌裡只留狀態碼。
   - 後端記錄有 `Marked <n> run(s) expired: lease or approval wait timed out` 時，表示排程剛把 Run 標成 `expired`。

4. **情況 D：模型看不到某個工具**

   先用 `GET /api/ai-chat/sessions/<對話 id>/tools` 列出這個對話提供給模型的工具。清單裡沒有的工具，模型就拿不到。依序檢查：

   1. 提供 action 的外掛有沒有列在 `backend.actions.pluginSources`。沒有列的外掛，actions 服務不列出它的 action。
   2. action 有沒有符合某個工具集的 `actions`，又沒有被 `exclude` 排除。不在任何工具集的工具，不會給模型。
   3. 這個對話有沒有開著那個工具集。只有 `default: true` 的工具集在新對話預設開著。
   4. 對話的 Agent 有沒有設 `toolsets`。設了時，只有列出的工具集給模型。
   5. 使用者有沒有 `ai-chat.toolset.use` 權限。`GET /api/ai-chat/toolsets` 不列出使用者不能用的工具集。
   6. `aiChat.policy` 有沒有把它設成 `deny`。`deny` 的工具不列出。
   7. MCP 工具：server 有沒有連上，工具有沒有被 `denyTools` 擋掉，`toolHashes` 有沒有列它。見 [04 — 連接 MCP server](04-connect-mcp-servers.md)。
   8. 清單是空的，而且回應有 `externalRuntime: true`：這個對話的 Agent 用外部 runtime，工具由外部平台決定。見 [11 — 連接外部 AgentRuntime](11-external-runtimes.md)。

   若工具出現在 `GET /api/ai-chat/sessions/<對話 id>/tools` 且帶有 `onDemand: true`，表示它位於隨需工具目錄中，第一輪不會直接作為原生工具送出；模型會透過 `load_tools` 或綁定 `tools` 的 Skill 載入它。見 [20 — 接很多工具與 Skill 綁定工具](20-manage-many-tools.md)。

   工具出現了，但每次都要核准：不是唯讀的工具一律要核准；`egress: true` 的工具集裡的工具也一律要核准。工具政策寫 `allow` 也一樣。見 [03 — 把 Backstage action 做成工具集](03-add-backstage-actions.md)。

## 結果

- 你能從狀態碼和 `error.name` 判斷問題在請求、權限、上限，還是後端的狀態。
- 你能分辨 Run 是在等使用者、在等慢的模型或工具，還是跑它的後端已經停了。
- 你能依序找出模型看不到某個工具的原因。

## 出問題時

| 情況                                                                                     | 原因與處理方式                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 別的使用者說看得到對話，你卻收到 404                                                     | 對話屬於建立它的使用者。別人分享給你的對話，只能用分享相關的路由讀。見 [16 — 分享與複製對話](16-share-and-fork.md)                                                                                                                     |
| 每個請求都是 403                                                                         | 呼叫端用的是服務 token，或 Backstage 的認證設定沒有發使用者 token                                                                                                                                                                      |
| 429 `TooManyActiveRuns` 之後一直送不出去                                                 | 使用者在其他對話留了等待核准的 Run。決定它們，或等它們在 `approvalTimeoutSeconds` 後被標成 `expired`                                                                                                                                   |
| 重新部署後，部分 Run 被標成 `expired`，結束原因 `shutdown`                               | 舊的後端關機時，Run 在 20 秒內沒有跑完。見 [12 — 資料庫、保存期限與多個 replica](12-storage-retention-and-replicas.md)                                                                                                                 |
| 升級後，AI 不再用使用者的語言回答，或 Markdown／程式碼格式變了                           | `aiChat.systemPrompt`、`aiChat.agents.<id>.systemPrompt` 與模組註冊 Agent 的 `systemPrompt` 現在會整包取代內建規則，不再加在後面。要保留內建規則，請從[內建 Prompt 原文參考](../reference/built-in-prompts.md)複製原文放在自訂文字前面 |
| 模型使用常用工具前先呼叫 `load_tools`，或希望恢復成每步全送所有工具                      | 非內建工具預設隨需載入。可把高頻工具加進 `aiChat.toolLoading.alwaysLoad`、在 Skill 的 `tools` 綁定領域工具，或設 `aiChat.toolLoading.alwaysLoad: ['*']` 回到每步全送。見 [20 — 接很多工具與 Skill 綁定工具](20-manage-many-tools.md)   |
| 後端記錄警告 `aiChat.toolLoading.alwaysLoad` 或 `hints` 沒命中，或忽略 `load_tools: ask` | 對照 `GET /api/ai-chat/sessions/<對話 id>/tools` 檢查樣式拼寫，並確認對應的 action 外掛或 MCP server 已設定。`aiChat.policy` 對 `load_tools` 只接受 `allow` 或 `deny`；`ask` 會被忽略（`deny` 則退回每步全送所有工具）                 |
| 本篇沒有列出的錯誤                                                                       | 用 `error.name` 查 [HTTP API 參考](../reference/http-api.md#錯誤名稱)。後端記錄的警告和錯誤見[可觀測性](../observability.md)                                                                                                           |

---

上一篇：[13 — 通知被中斷的回覆](13-notifications.md) ｜ 下一篇：[15 — 使用對話畫面](15-use-chat.md) ｜ 回到[使用手冊索引](README.md)
