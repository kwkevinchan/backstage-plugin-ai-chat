# AI Chat 入門

[English](../primer.md) | 繁體中文

名詞寫法統一以[名詞表](glossary.md)為準。

這篇回答一個問題：第一次用這個外掛的人，要先知道哪些概念？內容用一個貫穿全篇的例子，依序帶出 Agent、模型、工具集、Backstage action、MCP server、Skill、工具政策、核准、權限、對話、Run、Step、佇列、分享、複製、長任務和 AgentRuntime。每個概念說明三件事：它是什麼、為什麼要有它、在哪裡設定。

- [外掛解決什麼問題](#外掛解決什麼問題)
- [誰跟誰說話](#誰跟誰說話)
- [例子：問服務狀態，再請它重啟](#例子問服務狀態再請它重啟)
- [設定：Agent、模型、工具](#設定agent模型工具)
- [控制：工具政策、核准、權限](#控制工具政策核准權限)
- [對話、Run、Step](#對話runstep)
- [Run 進行中能做的事](#run-進行中能做的事)
- [分享和複製](#分享和複製)
- [長任務和外部 AgentRuntime](#長任務和外部-agentruntime)
- [延伸閱讀](#延伸閱讀)

下一篇[一則訊息怎麼跑完](how-it-works.md)用同一個例子，寫出每一步由哪段程式負責。[概念對照表](concepts-to-plugin.md)把每個概念對到設定鍵、路由、權限和前端元件。

## 外掛解決什麼問題

Backstage 的外掛可以把自己的功能註冊成 action，例如「列出服務」或「重啟服務」。這個外掛讓使用者用聊天的方式，請 LLM 替他呼叫這些 action。

直接把 action 交給 LLM 有三個問題：

- **模型會做錯事。** 模型可能呼叫一個會改東西的 action，而使用者沒有同意。外掛規定：不是唯讀的工具，一律先問使用者。
- **權限要算在使用者身上。** 外掛用發出訊息那位使用者的身分呼叫 action。使用者自己不能做的事，模型也不能替他做。
- **工作會中斷。** 模型呼叫和工具呼叫都可能很慢，瀏覽器可能斷線，後端可能重新部署。外掛把每一步寫進資料庫，斷線後畫面重新接上，後端停了也不會讓同一個寫入執行兩次。

外掛不規定你的 action 怎麼寫，也不提供 LLM。它接上任何 OpenAI 相容的 Chat Completions 伺服器，其他 provider 由後端模組註冊。

## 誰跟誰說話

- **瀏覽器**：前端外掛的元件（`AiChatPage`、`EntityAiChatContent`、`AiChatPanel`）呼叫後端的 HTTP 路由，路由前綴是 `/api/ai-chat`。後端用 SSE 把回覆一段一段送回來。
- **AI Chat 後端**：檢查使用者是誰、能做什麼，把對話存進 Backstage 的資料庫，並執行 Agent 的迴圈。
- **模型伺服器**：後端把對話和可用的工具送過去，模型回覆文字，或要求呼叫工具。
- **工具**：Backstage actions registry 裡別的外掛的 action，以及 MCP server 的工具。後端用使用者的身分呼叫它們。

瀏覽器不直接連模型，也不直接呼叫 action。模型的 API key 和 MCP server 的憑證都只留在後端。

## 例子：問服務狀態，再請它重啟

本篇的例子用本版本庫開發用後端的兩個 action（`packages/backend/src/devActions.ts#devActionsPlugin`）：

| action                        | 唯讀 | 做什麼             |
| ----------------------------- | ---- | ------------------ |
| `dev-actions:list-services`   | 是   | 列出示範服務和狀態 |
| `dev-actions:restart-service` | 否   | 重啟一個示範服務   |

使用者做兩件事：

1. 問「payments 服務現在狀態如何？」模型呼叫 `dev-actions:list-services`，讀結果，再回答。
2. 說「請重啟 payments」。模型要求呼叫 `dev-actions:restart-service`。這個 action 不是唯讀的，所以畫面先問使用者。使用者按允許之後，action 才執行，模型再回報結果。

在你的環境裡，把這兩個 action 換成你自己的外掛提供的 action 就可以了。

## 設定：Agent、模型、工具

下面是這個例子的最小設定。後面幾節逐一說明每一塊。

```yaml
aiChat:
  llm:
    baseUrl: https://llm.example.com/v1
    apiKey: ${LLM_API_KEY}
    model: my-model
  toolsets:
    ops:
      title: Operations
      actions:
        - dev-actions:*
      default: true
  policy:
    dev-actions:remove-service: deny
  agents:
    ops:
      title: Ops assistant
      systemPrompt: Answer questions about services. Ask before you change one.
      toolsets:
        - ops
```

### 模型

- **是什麼。** 回答訊息的 LLM 伺服器。`aiChat.llm` 是 id 為 `default` 的模型。`aiChat.models` 可以再加別的模型，每個有自己的 id。
- **為什麼要有。** 不同的 Agent 可能要用不同的模型，例如便宜的模型回答簡單問題。
- **在哪裡設定。** `aiChat.llm` 和 `aiChat.models.<id>`。`provider` 內建支援 `openai-compatible`（預設）、`openai`、`anthropic`、`azure` 和 `google`；`openai-compatible` 與 `azure` 必填 `baseUrl`。其他 provider 名稱可由後端模組用 `addModelProvider` 註冊。`timeoutSeconds` 預設 120 秒。`images` 預設 false。
- 設定的格式和每個鍵的說明在 [`config.d.ts`](../../plugins/ai-chat-backend/config.d.ts)。

### Agent

- **是什麼。** 一組設定：system prompt、用哪個模型、能用哪些工具集、能載入哪些 Skill。使用者建立對話時選一個 Agent，之後這個對話一直用它。
- **為什麼要有。** 一個「維運助理」和一個「文件助理」需要不同的指示和工具。
- **在哪裡設定。** `aiChat.agents.<id>`。沒有設 `aiChat.agents` 時，只有一個 id 為 `default` 的 Agent。設了 `aiChat.agents.default` 會取代內建的那一個。
- **system prompt。** 沒寫 `systemPrompt`（或只寫空白）時，Agent 使用內建規則（見[內建 Prompt 原文參考](reference/built-in-prompts.md)）。寫了 Agent 的 `systemPrompt`（或 Agent 沒寫時改用 `aiChat.systemPrompt`）會**整包取代**內建規則，兩段文字不會合在一起。安全提醒（`aiChat.prompts.*`）獨立控制，預設維持開啟。
- **其他欄位。** `model` 指定模型 id，預設 `default`。`toolsets` 限制這個 Agent 能用的工具集；不寫表示全部，`[]` 表示沒有工具。`planning: required` 讓每個 Run 的第一個 Step 只能寫計畫。
- 寫錯的值（不存在的工具集、Skill 或模型）會讓後端啟動失敗。

### 工具集和 Backstage action

- **是什麼。** Backstage action 是別的外掛註冊在 actions registry 的動作。工具集是管理者定義的一組 action id 樣式，`*` 比對任何字元，包括 `:`。
- **為什麼要有。** actions registry 裡可能有上百個 action。管理者用工具集決定哪些可以給模型，使用者再在自己的對話裡開關工具集。
- **在哪裡設定。** `aiChat.toolsets.<id>`。`actions` 必填，`exclude` 排除樣式，`default: true` 表示新對話預設開著，`egress: true` 表示這組工具會把資料送出組織。
- 不在任何工具集裡的 action 不會給模型。
- 沒有設 `aiChat.toolsets` 時，有一個 id 為 `default` 的工具集，包含所有 action，每個對話都開著。
- 需要 secrets 的 action 不會給模型。
- **唯讀。** action 必須自己標 `readOnly: true` 才算唯讀。沒標或標別的值，都算不是唯讀。例子裡的 `dev-actions:list-services` 有標，`dev-actions:restart-service` 標的是 false。

### MCP server

- **是什麼。** 外部的 Model Context Protocol 伺服器。它的工具和 action 一起給模型，工具 id 是 `<prefix>:<遠端名稱>`，`prefix` 預設是 server id。
- **為什麼要有。** 有些工具不在 Backstage 裡，例如一個現成的 Kubernetes MCP server。
- **在哪裡設定。** `aiChat.mcpServers.<id>`：遠端用 `url`（Streamable HTTP，被拒絕時改試 SSE），開發時可以用 `command` 啟動 stdio 程式。`timeoutSeconds` 預設 30 秒。
- MCP 工具也必須在某個工具集裡才會給模型，工具集的 `actions` 寫 `<prefix>:*` 這樣的樣式。
- **唯讀。** 只有名稱符合 `readOnlyTools` 的 MCP 工具算唯讀。MCP server 自己宣稱的唯讀提示不算。
- 一個 MCP server 斷線或很慢，不會擋住其他工具。
- `aiChat.mcp.boundarySecret` 是 MCP 工具輸出外框標記用的 secret，`aiChat.mcp` 沒有其他鍵。

```yaml
aiChat:
  mcpServers:
    k8s:
      url: https://mcp.example.com/mcp
      readOnlyTools:
        - get_*
  toolsets:
    cluster:
      actions:
        - k8s:*
```

### Skill

- **是什麼。** 一份 `SKILL.md` 指示，例如「重啟服務前要先檢查什麼」。模型一開始只看到每個 Skill 的名稱和說明。模型需要時，呼叫內建工具 `load_skill` 讀全文。
- **為什麼要有。** 把所有指示都放進 system prompt 會佔掉模型輸入。Skill 讓模型只在需要時讀。
- **在哪裡設定。** `aiChat.skills.directories` 列出目錄。目錄下每個子目錄放一個 `SKILL.md`，開頭是 YAML frontmatter，有 `name` 和 `description`。`name` 必須和子目錄名稱相同。後端模組也可以用 `addSkill` 註冊 Skill。
- Agent 的 `skills` 決定它能載入哪些 Skill：不寫表示全部，`[]` 表示沒有。
- `load_skill` 讀出的全文，和 action 的輸出一樣受 `aiChat.maxToolOutputChars` 限制。

```text
skills/
  restart-checklist/
    SKILL.md
```

```markdown
---
name: restart-checklist
description: Checks to do before a service is restarted.
---

Before you restart a service, list the services and tell the user its status.
```

## 控制：工具政策、核准、權限

三個機制各管一件事，彼此不取代：

| 機制     | 回答的問題                                             | 誰決定                       |
| -------- | ------------------------------------------------------ | ---------------------------- |
| 工具政策 | 這個工具呼叫要直接執行、先問，還是不准？               | 管理者，`aiChat.policy`      |
| 核准     | 這一次呼叫，使用者同不同意？                           | 對話的擁有者，在畫面上按     |
| 權限     | 這位使用者能用哪些工具集、讀哪些對話、停不停得了 Run？ | 管理者，Backstage 的權限政策 |

### 工具政策

- **是什麼。** 依工具 id 指定 `allow`、`ask` 或 `deny`。
- **規則。** 外掛依下面的順序決定：
  1. 設定寫 `deny`：不給模型，也不執行。
  2. 工具不是唯讀，或在 `egress` 工具集裡：一律 `ask`，設定寫 `allow` 也一樣。這時後端在 log 裡警告。
  3. 其他工具：設定寫 `ask` 就問，沒寫或寫 `allow` 就直接執行。
- **在哪裡設定。** `aiChat.policy`。鍵是完整的工具 id，MCP 工具寫 `prefix:toolName`。鍵裡有 `*` 會讓後端啟動失敗。
- 例子裡的 `dev-actions:remove-service: deny` 讓模型看不到這個 action。`dev-actions:restart-service` 不用寫，它不是唯讀，本來就會問。
- 後端在執行前會再判斷一次工具政策。工具在等待期間改成 `deny`，或改成要核准而這個呼叫沒有被核准過，這個呼叫就不執行。

### 核准

- **是什麼。** 模型要求呼叫一個要核准的工具時，Run 停下來，畫面顯示這個呼叫和它的輸入。使用者按允許或拒絕。
- **為什麼要有。** 會改東西的動作，要由使用者自己確認。
- **規則。**
  - 只有對話的擁有者能做決定。
  - 一個 Step 裡所有要核准的呼叫都有決定之後，Run 才會繼續。在那之前，這個 Step 的任何工具都不執行。
  - 拒絕的呼叫得到「被拒絕」的結果，模型在下一個 Step 讀到它。
  - 每個決定都寫進稽核紀錄（`tool-call-approve` 或 `tool-call-deny`）。
- **寫入次數上限。** `aiChat.writesPerMinute` 限制每位使用者每分鐘執行幾次不是唯讀的 action，範圍 1 到 10000，預設沒有上限。超過時，核准過的呼叫也不執行，Run 繼續。

### 權限

外掛有三個 Backstage 權限：

| 權限                   | 資源      | 管什麼                       |
| ---------------------- | --------- | ---------------------------- |
| `ai-chat.session.read` | 對話 id   | 讀一個對話                   |
| `ai-chat.run.cancel`   | 對話 id   | 停止一個對話的 Run           |
| `ai-chat.toolset.use`  | 工具集 id | 這個工具集的工具能不能給模型 |

- **為什麼要有。** 管理者可以讓某些群組才能用會改正式環境的工具集。
- **權限框架關著時。** 讀對話：擁有者和被分享的人可以。停止 Run：只有擁有者。工具集：每個人都能用全部。
- **權限政策回 ALLOW 時。** 讀對話還是只限擁有者和被分享的人，包含「所有登入者」的分享，管理者不會因此讀到別人的對話。停止 Run：擁有者，或分享指名的使用者或群組。只靠「所有登入者」分享才讀得到的人不能停。
- **權限政策回 DENY 時。** 讀對話和停止 Run：擁有者也被拒絕。
- **CONDITIONAL。** 讀對話和停止 Run 用 `IS_SESSION_OWNER`、`IS_SHARED_WITH`、`IS_SHARED_WITH_SIGNED_IN_USERS` 三個規則。`IS_SHARED_WITH` 不會比對到「所有登入者」的分享。工具集用 `IS_TOOLSET`。
- 限擁有者的請求（送訊息、做核准決定、繼續 Run、插入或排隊訊息、修改或刪除對話、管理分享、上傳或刪除圖片、列對話工具）在確認擁有者後，也會問 `ai-chat.session.read`。政策拒絕讀取時，這些請求一樣回 404。
- 權限不決定一個工具呼叫要不要核准。那是工具政策的事。

## 對話、Run、Step

把例子的兩則訊息放進這三層來看：

| 層   | 例子裡的樣子                                                                                         |
| ---- | ---------------------------------------------------------------------------------------------------- |
| 對話 | 使用者在 payments 的實體頁打開聊天，建立一個對話。兩則訊息都在這個對話裡                             |
| Run  | 第一則訊息是 Run 1，模型回答後結束。第二則訊息是 Run 2，中間停下來等核准，核准後繼續，還是 Run 2     |
| Step | Run 1 有兩個 Step：呼叫 `list-services`，再回答。Run 2 也有兩個 Step：要求 `restart-service`，再回報 |

### 對話

- **是什麼。** 一位使用者擁有的一串訊息。對話記著它的 Agent、開著的工具集、綁定的實體、標題。
- **綁定實體。** 在實體頁打開的新對話，送出第一則訊息時綁定這個實體，條件是使用者讀得到它。模型每一步都會拿到這個實體的摘要。
- **保存期限。** 每小時有一個排程，刪除超過 `aiChat.retention.days`（預設 90）天沒有變動的對話。設 0 表示不刪。設 `aiChat.retention.expired.store: s3` 時，刪除前先把對話存進 S3，擁有者還能在 `/expired-sessions` 唯讀地讀它。

### Run

- **是什麼。** 使用者送出一則訊息之後，直到模型回覆完成、停下來等核准或結束為止的工作。
- **一個對話一次一個。** 一個對話同時最多一個沒結束的 Run。
- **狀態。** `running`、`waiting_approval`、`completed`、`failed`、`cancelled`、`expired`。只有 `waiting_approval` 能回到 `running`。
- **限制。**
  - `runTimeoutSeconds`：一個 Run 最多工作幾秒，預設 300，最多 600。等待核准的時間不算。Run 也會在使用者的 token 到期前 30 秒停下。
  - `maxToolCallsPerRun`：一個 Run 最多要求幾次工具呼叫，預設 30。
  - `runsPerUser`：一位使用者在所有對話、所有後端上同時最多幾個沒結束的 Run，預設 3。等核准的 Run 也算。超過時送訊息回 429。
  - `concurrentRunsLimit`：一個後端同時最多跑幾個 Run，預設 10。超過時回 503 和 `Retry-After`，畫面會自己重送。設 0 表示這個後端不跑 Run。
- 等待核准的 Run 沒有後端在跑它，也沒有自動逾時。

### Step

- **是什麼。** 一次模型呼叫，以及它要求的工具呼叫。
- **限制。**
  - `maxSteps`：一個 Run 最多幾個 Step，預設 10。
  - `maxToolCallsPerStep`：模型一次回答最多要求幾個工具呼叫，預設 8。多的不執行，仍算進 `maxToolCallsPerRun`。
  - `readConcurrency`：同一個 Step 裡同時執行的唯讀工具數，預設 4。不是唯讀的工具一次只跑一個。
  - `toolTimeoutSeconds`：一個工具呼叫最多幾秒，預設 60，最多 600。逾時的呼叫得到逾時結果，Run 繼續。
  - `maxToolOutputChars`：工具輸出最多保留幾個字元，預設 20000，最少 100。`toolOutput` 可以依 action id 樣式再降低上限，或把指定欄位換成 `"[redacted]"`。
- **模型輸入的長度。** `aiChat.context.tokenBudget`（預設 100000）是估計的模型輸入上限。超過時，舊的工具輸出先縮短，再把舊的 Step 換成摘要。最新的 `keepRecentSteps`（預設 6）個 Step 不會被縮短或拿掉。摘要也是一次模型呼叫，但不算 Step。

## Run 進行中能做的事

Run 還沒結束時，使用者有三個選擇：

- **插入訊息。** 把訊息送進同一個 Run，模型下一次呼叫時讀到。一個 Run 最多插入 `aiChat.input.insert.maxPerRun`（預設 5，最多 20）則。模型回答完時，如果還有插入的訊息沒讀到，Run 會再呼叫模型一次。
- **排進佇列。** 訊息等這個 Run 結束後，當成新的 Run 送出。一個對話的佇列最多 `aiChat.input.queue.maxMessages`（預設 5）則。前一個 Run 正常結束時，後端自動送出佇列的第一則。前一個 Run 失敗、被停止、到達上限，或使用者的 token 不夠再跑一個 Run 時，佇列暫停，等使用者繼續。
- **停止。** 停止目前的 Run。已經存下來的結果會留著。

訊息也可以附圖片和引用：

- **圖片**：要 `aiChat.llm.images: true`。一則訊息最多 `input.images.maxPerMessage`（預設 4）張，每張最多 `input.images.maxBytes`（預設 5 MB）。圖片會送到模型伺服器。
- **引用**：catalog 實體或一段文字。後端用使用者的身分讀實體。一則訊息最多 `input.references.maxPerMessage`（預設 5，最多 5）個。

## 分享和複製

- **分享。** 擁有者把一個對話唯讀地分享給一位使用者或一個群組。被分享的人能讀，不能送訊息，也不能做核准決定。指名的對象必須是呼叫者看得到、而且 `aiChat.sharing.recipients` 允許的 Catalog User 或 Group。沒寫這個鍵時，預設是每一個 User 和 Group。不在 Catalog 的 ref 以前會被接受，現在會被拒絕。還沒把人員匯入 Catalog 的組織，可以改分享給所有登入者。那種分享不查 Catalog。其他 Catalog kind 只是找擁有者的入口：存下來的對象是那個使用者或群組，在建立時決定，之後換擁有者不跟著改。分享給上層群組時，只有直接成員讀得到，除非登入設定會展開上層群組。讀取分享只比對存下來的 ref 和呼叫者的身分，不查 Catalog。
  - **快照分享**：只看得到分享當下為止的紀錄。
  - **即時分享**：跟著對話更新，直到到期。`aiChat.sharing.live` 設定是否允許（預設允許）、預設時長（預設 24 小時）和最長時長（預設 72 小時）。到期後內容停在那一刻，被分享的人還是讀得到。
  - 分享可以設定工具輸出要看到哪一筆為止。
- **複製。** 讀得到對話的人，可以把它複製成一個自己的新對話，接著聊。複製只帶走使用者訊息、模型回覆和計畫。工具呼叫、工具結果、核准、摘要和推理內容不會被複製。過期對話也可以複製。

## 長任務和外部 AgentRuntime

### 長任務

- **是什麼。** 有些工作要跑好幾分鐘甚至好幾天，例如一個 Temporal 流程。Run 把它交給一個既有的 action 啟動，不等它結束。畫面顯示一張進度卡片，定期讀取狀態。
- **為什麼要有。** 一個 Run 最多工作 600 秒，而且用的是使用者的 token。長時間的工作不能放在 Run 裡等。
- **在哪裡設定。** `aiChat.asyncTasks.<sourceId>`。`preset: temporal` 填好 Temporal 外掛的 `temporal:start-workflow` 和 `temporal:get-workflow`。外掛本身不連 Temporal。
- 使用者的 token 不會寫進 action 的輸入。

### 外部 AgentRuntime

- **是什麼。** 一個 Agent 可以不用內建的迴圈，改把每個 Run 交給外部平台處理，例如另一個 A2A agent、一個 workflow webhook 或 Dify。
- **為什麼要有。** 有些組織已經在別的平台上做好 agent，只想要 Backstage 裡的聊天畫面、權限和對話紀錄。
- **在哪裡設定。** 安裝提供 AgentRuntime 的後端模組，再設 `aiChat.agents.<id>.runtime` 為它的 id，`runtimeOptions` 是傳給它的選項。`runtime` 預設是 `harness`，也就是內建迴圈。
- 用外部 AgentRuntime 的 Agent 不能同時設 `toolsets`、`skills`、`model` 或 `planning`，因為那些由外部平台自己決定。

## 延伸閱讀

- [一則訊息怎麼跑完](how-it-works.md)：同一個例子，每一步由哪段程式負責。
- [概念對照表](concepts-to-plugin.md)：每個概念的設定鍵、路由、權限和前端元件。
- [名詞表](glossary.md)：容易混淆的詞。
- [`config.d.ts`](../../plugins/ai-chat-backend/config.d.ts)：每個設定鍵的說明（英文）。

回到[文件索引](README.md)。
