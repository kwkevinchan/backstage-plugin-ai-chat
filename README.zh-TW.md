# Backstage 外掛：AI 對話

> **非官方。** 這是社群外掛，與 Backstage 專案無隸屬、背書或支援關係。

在 [Backstage](https://backstage.io) 裡和語言模型對話。模型可以**以登入者的身分**呼叫
Backstage actions registry 裡的 action：

- 只讀取的 action（`readOnly: true`）立刻執行。
- **其他所有 action 都會停下來，等使用者在對話裡核准。** 核准卡片會顯示完整的輸入；
  按 **Allow** 只會執行那份輸入，按 **Deny** 就不執行。

對話本身不認識任何 action 來源。後端有註冊 action 的外掛都能用：catalog、
[Temporal 外掛](https://github.com/kwkevinchan/backstage-plugin-temporal)、自己寫的外掛。
後端也可以把 `aiChat.mcpServers` 裡的 MCP 伺服器的工具排在這些 action 旁邊。
沒有列在 `readOnlyTools` 的 MCP 工具會先問使用者。它們不用登入者的 Backstage
憑證。MCP 工具的描述或輸入 schema 在第一次看到之後被改掉，就不再提供；管理員也可以用
`toolHashes` 釘住自己審過的工具的雜湊。設定和預設見
[後端 README](plugins/ai-chat-backend/README.md#mcp-servers)。

迴圈寫在獨立的套件 [`@kwkevinchan/ai-chat-harness`](packages/ai-chat-harness)，不依賴
Backstage。後端外掛把它接上資料庫、actions service 和 HTTP。設計文件在
[docs/design](docs/design/README.zh-TW.md)；P1 每一條需求對到哪個測試見
[p1-coverage.zh-TW.md](docs/design/p1-coverage.zh-TW.md)，PI 見
[pi-coverage.zh-TW.md](docs/design/pi-coverage.zh-TW.md)。

| 套件                                                                                                       | 角色                                                                                     |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend`](plugins/ai-chat-backend)                                 | 後端外掛（`ai-chat`）：對話、迴圈、核准、SSE、Signals、Notifications 與外部 Runtime 分派 |
| [`@kwkevinchan/backstage-plugin-ai-chat`](plugins/ai-chat)                                                 | 前端外掛：完整對話頁與側邊面板（支援新舊前端系統）                                       |
| [`@kwkevinchan/backstage-plugin-ai-chat-common`](plugins/ai-chat-common)                                   | 共用 HTTP API／Signals 型別、路由路徑、權限、非同步任務契約與 grant 驗證                 |
| [`@kwkevinchan/backstage-plugin-ai-chat-node`](plugins/ai-chat-node)                                       | 後端模組擴充點（`aiChatHarnessExtensionPoint`）、外部 Runtime 與模型提供者型別           |
| [`@kwkevinchan/backstage-plugin-ai-chat-react`](plugins/ai-chat-react)                                     | 前端擴充 API、啟動器、自訂工具結果卡片與參考來源 API                                     |
| [`@kwkevinchan/ai-chat-harness`](packages/ai-chat-harness)                                                 | 獨立 Agent 迴圈、工具政策、上下文預算與模型輸入組裝                                      |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`](plugins/ai-chat-backend-module-a2a)           | 選用後端模組：註冊 `a2a` 外部 `AgentRuntime`（A2A v0.3／v1.0）                           |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`](plugins/ai-chat-backend-module-workflow) | 選用後端模組：註冊 `workflow-webhook`（Sync-first + Async Fallback）外部 Runtime         |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`](plugins/ai-chat-backend-module-dify)         | 選用後端模組：註冊 `dify` 外部 `AgentRuntime`（`/v1/chat-messages`）                     |

## 安裝

```sh
yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend
yarn --cwd packages/app add @kwkevinchan/backstage-plugin-ai-chat
```

```ts
// packages/backend/src/index.ts
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
```

外掛用到 Backstage 的 actions 服務和 metrics 服務（`actionsServiceRef`、`metricsServiceRef`，在 `@backstage/backend-plugin-api/alpha`，`@alpha`），`createBackend()` 會提供。不是用 `createBackend()` 建的 backend 要自己裝上 `@backstage/backend-defaults/alpha` 的 `actionsServiceFactory` 和 `metricsServiceFactory`，否則外掛無法啟動。

`GET /sessions` 和 `GET /expired-sessions` 一次回一頁：`limit`（1 到 200，預設 50）
決定每頁筆數，回應裡的 `nextCursor` 就是下一頁要帶的 `cursor` 查詢參數。一頁的筆數可能少於
`limit`、甚至是空的，仍然帶 `nextCursor`；請一直讀到沒有 `nextCursor` 為止。不認得或被改過的
`cursor` 回 `400`。對話清單的畫面有 **Load more** 按鈕。這個版本之前，`GET /sessions` 回傳使用者
的全部對話，所以自己讀清單的用戶端要跟著 `nextCursor` 才拿得到全部。

`GET /sessions` 在 Run 尚未結束時會帶 `activity`（`running` 或
`waiting_approval`）。要將活動變化（`running`、`waiting_approval`、
`replied`、`idle`）推送到擁有者的 `ai-chat` Signals 頻道，依這個 Backstage
版本的方式安裝 `@backstage/plugin-signals-backend` 並加上這個 module：

```ts
import { aiChatSignalsModule } from '@kwkevinchan/backstage-plugin-ai-chat-backend';

backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
backend.add(aiChatSignalsModule);
backend.add(import('@backstage/plugin-signals-backend'));
```

使用新前端系統並開啟 `app.packages: all` 時，Backstage 會自動載入 `@backstage/plugin-app-module-user-settings`，其儲存 API 依賴 `plugin.signal.service`。請在 `packages/app` 安裝 `@backstage/plugin-signals`、在 `packages/backend` 安裝 `@backstage/plugin-signals-backend`，版本對齊 Backstage 1.56 release manifest（例如 `0.0.36` 與 `0.3.20`），否則前端啟動會報錯 `No API factory available for dependency apiRef{plugin.signal.service} of dependent apiRef{core.storage}`。

要在 Run 以 `expired` 結束時（租約過期，或 backend 在 Run 跑完前關機），透過 Backstage Notifications 通知 Session 擁有者回覆中斷、可以重送，安裝 `@backstage/plugin-notifications-backend` 並加上這個選用 module：

```ts
import { aiChatNotificationsModule } from '@kwkevinchan/backstage-plugin-ai-chat-backend';

backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
backend.add(aiChatNotificationsModule);
backend.add(import('@backstage/plugin-notifications-backend'));
```

每個 Session 一則通知。通知只帶 Session 標題（若有設定）和 `/ai-chat/<session id>` 連結，不含對話內容。app 把聊天頁掛在別的路徑時，設定 `aiChat.notifications.linkPath`。未安裝這個 module 時不會發送通知。

前端（新前端系統）：`import aiChatPlugin from '@kwkevinchan/backstage-plugin-ai-chat/alpha'`，
頁面在 `/ai-chat`，每一段對話有自己的網址 `/ai-chat/<session id>`。
`/ai-chat?entityRef=component:default/my-service` 會以那個 entity 開啟對話。
一段 Session 可以綁定一個 entity：`POST /sessions` 帶 `entityRef` 時綁定它；沒帶的話，
第一則訊息的頁面的 entity 就是它的綁定。ref 要有 kind，存成小寫（`component:default/my-service`），
而且使用者用自己的身分讀得到那個 entity。綁定之後不會改。
`GET /sessions?entityRef=component:default/my-service` 列出自己綁定那個 entity 的 Session。
別的 frontend plugin 用 `@kwkevinchan/backstage-plugin-ai-chat-react` 的
`<AiChatLauncher prompt="…" entityRef="…" />`、`useAiChatPanel()` 或
`aiChatPanelApiRef` Utility API 開啟側邊面板，並帶入 prompt 和 entity（app
沒裝 chat 外掛時按鈕不顯示）。`prompt` 會以登入者的身分立刻送出，請使用固定字串
或程式可控的內容，不要從網址參數或不受信任的輸入組合；只有 entity 時，下一則從面板
送出的訊息帶著它。面板等登入完成後才出現，掛在路由外面，換頁不會卸下進行中的對話。
舊前端系統要在 router 裡、路由外面掛一次 `<AiChatPanel>`；新前端系統註冊 plugin 就有這塊面板，
也會自動在 entity 頁面加上「AI chat」分頁，列出自己綁定該 entity 的對話與「New chat」按鈕。
這個分頁預設啟用，所有 kind 都有（包含 User、Group）。要停用，在 `app.extensions` 設
`- entity-content:ai-chat/entity-ai-chat: false`；只在某些 kind 顯示，用 `config.filter` 設 entity 條件，
例如 `filter: { kind: { $in: [component, api] } }`（範例見[英文 README](README.md#frontend-new-frontend-system)）。
舊前端系統可在 `EntityLayout` 加上 `<EntityLayout.Route path="/ai-chat" title="AI chat"><EntityAiChatContent /></EntityLayout.Route>`，詳見[英文 README](README.md#frontend-legacy-frontend-system)。
別的 frontend plugin 可以為某個 action 註冊結果顯示元件（例如把輸出畫成表格），畫在那個呼叫的列下面；
內建的列和核准卡片照舊。新前端系統用 `@kwkevinchan/backstage-plugin-ai-chat-react/alpha` 的
`AiChatToolResultBlueprint`；舊前端系統由 app 用 `createAiChatToolResultsApi([...])` 覆蓋
`aiChatToolResultsApiRef`。結果是不可信的資料：元件不能用 `dangerouslySetInnerHTML`，連結只放行
`http`、`https`、`mailto`（用 `AiChatSafeLink`）。細節見
[`ai-chat-react` 的 README](plugins/ai-chat-react/README.md#result-components-of-actions)。

輸入框上方有一排標籤，列出下一則訊息除了文字和圖片以外要帶的東西（送出內容管理）：

- **目前頁面**：預設帶上（模型看到的那一行「The user is on the page of …」）。按標籤上的 ×
  就不帶，標籤變成淡色的「＋ Current page」，點一下補回來；「Add reference」選單的
  「Current page」也可以補回。關掉後維持關閉，直到使用者換到別的頁面，換頁後恢復自動帶上。
  關掉時，送訊息、插入、排隊、核准、resume 都不帶 `page`。
- **參考**：catalog 的 entity 和文字片段，每個標籤都有 ×。「Add reference」有
  「Catalog entity」（照 Scaffolder `EntityPicker` 的做法，用名稱和標題搜尋 catalog），
  以及別的 plugin 註冊的參考來源。一則訊息最多 5 個參考，管理員可以用
  `aiChat.input.references.maxPerMessage` 調低，到上限後不能再加。文字片段超過 4,000 字的在前端截斷，
  標籤標「Truncated」。圖片不算在內。送出後，那則訊息的參考離開管理區。

後端用送出訊息的使用者的身分讀 entity，讀不到的只給模型「不提供」。文字片段照原樣送到模型供應商，
plugin 不能放機密。訊息在文字上方顯示它帶的參考，被分享的人也看得到。

別的 plugin 用 `@kwkevinchan/backstage-plugin-ai-chat-react` 的 `useAiChatPanel().open({ references })`
或 `<AiChatLauncher references={…}>` 把參考放進側邊面板的管理區，使用者送出前看得到、能移除；
同時帶 `prompt` 時，prompt 不會送出，而是放進新對話的輸入框，由使用者送出。要在「Add reference」加一項，plugin 註冊參考來源（標題和一個讓使用者挑選、
回傳參考的元件）：新前端系統用 `@kwkevinchan/backstage-plugin-ai-chat-react/alpha` 的
`AiChatReferenceSourceBlueprint`；舊前端系統由 app 用 `createAiChatReferenceSourcesApi([...])` 覆蓋
`aiChatReferenceSourcesApiRef`。細節見
[`ai-chat-react` 的 README](plugins/ai-chat-react/README.md#reference-sources)。

兩個開發用 app（`packages/app` 是舊前端系統，`packages/app-next` 是新前端系統）示範了三種用法：

- **反白後問 AI**：entity 總覽頁有一張「Runbook」卡片，使用者反白文字後，下方出現「Ask AI」。按下去呼叫
  `open({ references: [{ kind: 'text', text, title, url }] })`，帶頁面標題和路徑，反白的文字在管理區變成一個文字片段。
  plugin 可以在自己的頁面（例如文件頁）放這樣的按鈕；聊天本身不會在其他頁面加任何東西。（`AskAiOnSelection.tsx`）
- **問 AI 的按鈕**：同一張卡片有 `<AiChatLauncher references={[{ kind: 'entity', … }]} prompt="…" />`，
  按下後面板打開，entity 在管理區、prompt 在輸入框，使用者送出前什麼都不會送。（`RunbookCard.tsx`）
- **參考來源**：「Add reference」裡的「Example snippets」列出三段固定文字。（`exampleSnippetsSource.tsx`）

開發用 app 沒有安裝 TechDocs，所以反白的範例放在 entity 頁的卡片上；TechDocs 的 addon 用同樣的方式呼叫 `open()`。

後端用自己的資料庫存狀態（`sessions`、`runs`、`items` 三張表），啟動時自己跑 migration。SQLite 只允許一條連線（連線池的上限必須是 1，這是 Knex 對 SQLite 的預設，除非設定改過）。需要多條連線時用 PostgreSQL。圖片的 migration 和過期對話的 migration，在 `attachment_object_deletions` 或 `expired_sessions` 還有資料時拒絕 down（down 會讓資料遺失），請先清空資料表。

## 設定

```yaml
aiChat:
  llm:
    baseUrl: https://api.openai.com/v1 # 任何相容 OpenAI Chat Completions 的伺服器
    apiKey: ${AI_CHAT_API_KEY}
    model: gpt-4o-mini
    images: false # 圖片附件的全域開關，也是預設模型能不能讀圖片；預設 false，見下方說明
    parallelToolCalls: false # 請伺服器允許一次多個工具呼叫；預設 false
    requestsPerMinute: 60 # 選填；所有後端合計每分鐘的呼叫數
    reportUsage: true # 請伺服器回報每次回答的 token 用量（stream_options）；不接受這個欄位的伺服器設 false；預設 true
  models: # 選填；Agent 用 `model` 指定的其他模型，欄位和 llm 相同。llm 就是 default
    small:
      baseUrl: https://llm.example.com/v1
      apiKey: ${AI_CHAT_SMALL_API_KEY}
      model: some-small-model
  toolsets: # 工具分組
    catalog:
      title: Catalog
      actions: ['catalog:*'] # * 代表任意字元
      exclude: ['catalog:unregister-*'] # 選用：不屬於這一組
      default: true # 新對話預設開啟；預設 false
    web:
      actions: ['web:*']
      egress: true # 會把資料送出組織：即使唯讀也要核准
  policy: # 用完整的 action ID：allow、ask 或 deny
    'catalog:get-entity': allow
    'temporal:terminate-workflow': deny
  agents: # 選用；沒有這一段時只有 default 這一個 Agent
    default:
      title: Backstage Agent
      toolsets: [catalog]
    sre:
      title: SRE Agent
      systemPrompt: 你協助 example.com 的值班工程師排查問題。動手前先寫計畫，回答附上來源。
      toolsets: [catalog]
      # skills: [deploy-failure, rollback] # 在 aiChat.skills.directories 或 module 註冊對應 Skill 後取消註解
      model: default
      planning: required
  maxSteps: 10 # 一次 Run 的模型呼叫數；預設 10
  maxToolCallsPerRun: 30 # 一次 Run 的工具呼叫數；預設 30
  runTimeoutSeconds: 300 # 一次 Run 的工作時間（不含等核准）；預設 300，最大 600
  maxToolCallsPerStep: 8 # 模型一次回答的工具呼叫數，超過的被拒絕；預設 8
  readConcurrency: 4 # 同時執行的唯讀呼叫數；不是唯讀的一次一個，仍要核准；預設 4
  toolTimeoutSeconds: 60 # 一個工具呼叫的時間，超過時結果是逾時、Run 繼續，但 action 可能還在執行；寫入的逾時後，這一步後面的寫入不執行；預設 60，最大 600
  runsPerUser: 3 # 一個使用者同時進行的 Run 數（含等核准），超過回 429；預設 3
  concurrentRunsLimit: 10 # 這台 backend 同時執行的 Run 數，滿了回 503；0 表示不跑 Run；預設 10（暫定）
  context:
    tokenBudget: 100000 # 送給模型的內容的 token 預算（估計值）；預設 100000
    keepRecentSteps: 6 # 最近幾步一律保留；預設 6
  maxToolOutputChars: 20000 # 工具輸出（含 load_skill 回傳的 Skill 全文）存下並送給模型的字元上限；預設 20000，最小 100
  toolOutput: # 選填；鍵是 action ID 樣式（* 符合任何字元）
    '*':
      redact: [password, token] # 任何深度的這些欄位換成 "[redacted]"
    'catalog:get-entity':
      maxOutputChars: 4000 # 這個 action 的上限，只能比 maxToolOutputChars 小
  writesPerMinute: 20 # 選填；一個使用者每分鐘最多執行幾次不是唯讀的 action，所有後端合計
  input: # Run 進行中使用者可以加的訊息
    insert:
      maxPerRun: 5 # 一次 Run 最多插入幾則，最大 20；預設 5
    queue:
      maxMessages: 5 # 一段對話的佇列最多幾則；預設 5
    images: # 需要 llm.images: true
      maxPerMessage: 4 # 一則訊息最多幾張；預設 4
      maxBytes: 5242880 # 單張上限；預設 5 MB
      maxBytesPerInput: 20971520 # 一次 Run 和一次模型呼叫的圖片位元組上限；預設 20 MB，不小於 maxPerMessage 乘 maxBytes
      maxPendingPerSession: 12 # 上傳了但還沒進訊息的圖片；預設 12
      tokensPerImage: 1600 # 一張圖片在預算裡的估計 token；預設 1600
  sharing: # 啟動時讀取
    live:
      enabled: true # 分享能不能持續更新；預設 true
      defaultHours: 24 # 沒指定時，持續更新的分享維持幾小時；預設 24
      maxHours: 72 # 最長幾小時；預設 72
  retention:
    days: 90 # 最後一次變更超過這麼多天的對話會刪除；0 代表保留；預設 90
    expired: # 啟動時讀取
      store: none # 刪除前先把對話存起來：none 或 s3；預設 none
      s3: # store 是 s3 時才用；設定和 attachments.s3 一樣
        bucket: ai-chat-sessions # s3 時必填
        prefix: expired/ # 加在每個 key 前面；預設沒有
  notifications:
    linkPath: /ai-chat # 通知的連結開到的聊天頁路徑；預設 /ai-chat
  attachments: # 啟動時讀取
    store: database # 圖片的位元組放哪裡：database 或 s3；預設 database
    s3: # store 是 s3 時才用；憑證由 AWS SDK 自己找
      bucket: ai-chat-images # s3 時必填
      prefix: ai-chat/ # 加在每個 key 前面；預設沒有
      endpoint: https://minio.example.com # S3 相容的儲存；用 AWS S3 時不寫
      region: us-east-1 # 預設是 SDK 找到的 region
      forcePathStyle: true # bucket 放在路徑裡，MinIO 需要；預設 false
backend:
  actions:
    pluginSources: [catalog] # 對話只看得到這些外掛的 action
```

只有 `aiChat.llm` 是必填。啟動時會讀取並檢查整段設定，值不對會讓後端無法啟動。

**分享的上限。** `aiChat.sharing.live` 在啟動時讀取。`enabled`（預設 true）是分享能不能持續更新。`defaultHours`（預設 24）是沒有指定時，持續更新的分享維持幾小時；`maxHours`（預設 72）是最長的時數。沒寫 `sharing` 或 `live` 就用這些預設。`enabled: false` 時仍然可以分享快照，但不能建立持續更新的分享，也不能延長它。兩個小時數都必須是正整數，而且 `defaultHours` 不能大於 `maxHours`，否則後端無法啟動。

**分享。** 擁有者可透過對話上的 Share 對話框或 `/sessions/{id}/shares` 這組路由把對話唯讀分享給使用者或群組。**快照**（預設）只顯示分享當下為止的內容，擁有者按更新才往後移。**持續更新**連之後的內容也顯示，到期後停在到期當下。被分享的人看得到訊息、計畫、用了哪些工具和參數、他看得到的訊息裡的圖片，以及工具輸出（擁有者可以不給）；持續更新時，分享之後才產生的工具輸出預設不給，擁有者可以打開。不給的工具結果保留狀態，內容是「not shared」。工具輸出的界線也管由工具輸出衍生的內容：涵蓋界線外輸出的摘要，以及界線外的非同步任務 note（裡面的摘要、錯誤和連結），回應裡整筆不給，不只是畫面上藏起來。界線內的摘要，被分享的人透過 API 拿得到、畫面不顯示；Run 的用量只給擁有者。不給工具輸出時，訊息帶的東西照樣給：參考（包含用你的權限讀到的 entity 資料）、頁面和圖片。**對方看到的工具輸出是用你的權限查到的**；分享給群組時，打開當下在群組裡的人都看得到。被分享的人不能送訊息、不能核准、不能修改任何東西，這些請求的回應和對話不存在時一樣；但能透過「Copy to my sessions」（`POST /sessions/{id}/fork`）把可見範圍內的對話複製成自己的新對話——複製會帶走訊息、計畫、範圍內的圖片（成為新的附件），以及那些訊息的參考（包含用擁有者的權限讀到的 entity 資料）和送出時所在的頁面，不帶工具呼叫和工具輸出。複製出來的對話屬於複製的人，裡面的內容收不回來。對話的 Agent 已經不在設定裡時，複製出來的對話改用預設的 Agent。建立、修改、取消分享與複製都寫進 auditor（`session-share`、`session-share-update`、`session-share-revoke`、`session-fork`）。取消後立刻讀不到；已經開著的持續更新串流，在取消或到期後的一個輪詢間隔內結束。權限政策和群組只在串流開始時檢查：之後被移出群組或政策改成 DENY，已經開著的串流繼續到那個 Run 結束。`ai-chat.session.read` 管讀取：`GET /sessions/:id`、串流、圖片、複製、佇列、Run 的模型輸入，以及過期的對話（讀取和複製）；讀取被拒絕時，連擁有者也回 `404`。對話列表（`GET /sessions`、`GET /expired-sessions`）會略過 policy 不讓呼叫者讀的對話，標題和預覽不會洩漏對話本身拒絕給的內容。分頁先切頁、再略過，所以一頁可能少於 `limit`、甚至是空的，仍然帶 `nextCursor`。它不限制擁有者送訊息、核准、修改、分享和刪除自己的對話；要控制這些，另外加 permission。

**圖片。** `aiChat.llm.images` 是圖片附件的全域開關：設為 `true` 時，畫面顯示附加按鈕（`GET /input-config`）、後端接受 PNG、JPEG、WebP 或 GIF 的上傳與帶圖片的訊息（`false` 時回 400），並將圖片送給預設模型。個別模型的 `aiChat.models.<id>.images`（預設 `false`）只決定送給該模型時要送出圖片還是換成一行文字說明；因此全域開啟但 Agent 使用的模型設為 `images: false` 時，畫面仍會顯示附加按鈕，但圖片不會送給該模型。**當模型開啟 `images: true` 時，圖片會隨訊息送到該模型伺服器**；伺服器在組織之外時，圖片就離開組織。不允許時保持預設（關閉）。圖片存在後端的資料庫或 bucket（見下面）、屬於一段對話，擁有者，以及看得到那則訊息的被分享的人讀得到；送出前移除草稿圖片會立刻刪除未使用的附件（`DELETE /sessions/{id}/attachments/{attachmentId}`，稽核事件 `attachment-delete`），其餘沒有進任何訊息的圖片 24 小時後刪除。

`input.images.tokensPerImage`（預設 1600）是一張圖片在上下文預算裡算幾個 token。
它是估計值，沒有對照實際模型量過。請管理員照自己的模型調整：估太低，送給模型的內容可能超過模型的上下文上限；估太高，舊圖片會太早被拿掉。

**圖片放哪裡。** 預設圖片的位元組存在外掛的資料庫。設定 `aiChat.attachments.store: s3` 後，每張新圖片的位元組放到 S3 或 S3 相容儲存（MinIO、Google Cloud Storage 的 S3 API）的 bucket，圖片的中繼資料（大小、型別、SHA-256、被哪則訊息用到）仍在資料庫。物件的 key 是 `<prefix><session id>/<image id>`。設定檔裡沒有密鑰：憑證由 AWS SDK 自己找（`AWS_ACCESS_KEY_ID` 和 `AWS_SECRET_ACCESS_KEY`、共用設定檔，或機器、pod 的 role）。需要 prefix 底下 key 的 `s3:PutObject`、`s3:GetObject`、`s3:DeleteObject`。後端照樣做完檢查再自己讀出位元組回傳，瀏覽器不會拿到 bucket 的網址。換設定之前存的圖片，位元組留在資料庫，照樣從資料庫讀，不會搬。對 bucket 的請求不會一直等：連線 10 秒內開不起來、連線 30 秒沒有任何位元組、或整個請求超過 120 秒都會失敗；讀圖片給模型時，Run 一停止就跟著停止。不支援從 `s3` 換回 `database`：換回去後，bucket 裡的圖片讀不到。物件先寫，再寫資料庫的列；列刪掉之後才刪物件：移除圖片、24 小時後清掉沒用到的圖片、刪除或過期刪除對話時都是這樣。這時刪不掉的物件記一筆警告，由每小時的圖片清理再刪一次。

**正式環境建議用 `s3`。** 預設的 `database` 給開發和試用，就像 TechDocs 開發時用 `local` 的 builder 和 publisher；正式環境請用 `s3`，就像 TechDocs 正式環境用 S3 或 GCS。圖片會讓資料庫和備份變大；PostgreSQL 的大欄位也會加重 vacuum 和複製的負擔。估算：100 人，每人每天傳 2 張 3 MB 的圖片，用預設的 `retention.days` 90 天，資料庫大約多 54 GB（100 × 2 × 3 MB × 90 天）。每張都到預設的單張上限 `maxBytes` 5 MB 時，同樣的用量最多多 90 GB。沒有用到的上傳 24 小時後刪除，不算在內；複製的對話會多一份自己的圖片。

**保存期限。** 每小時會刪除最後一次變更超過 `aiChat.retention.days`（預設 90，一天是 24 小時）的對話，連同它的 Run、訊息、排隊的訊息和圖片。稽核紀錄會留下。還有 Run 沒結束的對話會留到那個 Run 結束。釘選或封存不會讓對話超過期限還留著；改名、釘選、封存、開關工具組，以及新的訊息，都算一次變更。`days` 設成 `0` 就全部保留。剛好滿 `days` 的對話會留下。

**過期的對話。** 設定 `aiChat.retention.expired.store: s3` 後，這項工作刪除對話之前，先把對話連同它的 Run、訊息、排隊的訊息寫成 bucket 裡的一個 JSON 物件，寫好了才刪除。寫入失敗時對話留著，下一個小時再試。每次寫入記一筆稽核紀錄（`session-expire`）。擁有者在對話清單的 **Expired** 分頁看得到這些對話，可以唯讀檢視，不能接著送訊息；按 **Copy to my sessions** 複製成新的對話再接著聊。只有擁有者看得到：分享不會延續。圖片的位元組不保存，畫面上圖片顯示成已經不在。物件的 key 是 `<prefix><session id>.json`；bucket 的設定和憑證跟 `attachments.s3` 一樣，後端需要 key 的 `s3:PutObject` 和 `s3:GetObject`。外掛不刪這些物件，要刪請用 bucket 的生命週期規則；物件不在了的對話仍留在清單上，但打不開。預設的 `none` 什麼都不保存。

寫入超過這項工作允許的時間就會取消，對話留到下一個小時再試。bucket 已經收下的物件，或寫好之後資料庫才拒絕刪除的物件，可能留在 bucket 裡；下一次執行會用同一個 key 再寫一次，剩下的由 bucket 的生命週期規則清掉。SQLite 只有一條連線，這項工作寫 bucket 時佔著它，其他請求要等寫完；有流量的部署請用 PostgreSQL。

- **Toolset**：對話只看得到自己開啟的工具組裡的 action 和 MCP 工具。不在任何一組裡的不會出現。
  樣式比對 MCP 工具 id（`<prefix>:<名稱>`），`*` 會比對到 `:`。
  使用者在自己的對話裡開關工具組（對話欄最上面、訊息列表之上的 **Toolsets**），範圍不超過你定義的。
  沒設定 `toolsets` 時，所有 action 和 MCP 工具在同一組，預設開啟。
- **Toolset 的權限**：誰能用哪個工具組由 permission `ai-chat.toolset.use`（resource type 是
  `ai-chat-toolset`，resource 是工具組 id）決定。用不了的工具組，它的工具不送給模型，`GET /toolsets` 不列出，
  對話也不能新開它。沒有開 permission framework 時（Backstage 預設 `permission.enabled: false`），每個人都能用全部的工具組。
  policy 用 `aiChatToolsetConditions.isToolset({ toolsetIds })` 和 `createAiChatToolsetConditionalDecision`
  （從 `@kwkevinchan/backstage-plugin-ai-chat-backend` 匯入）限定工具組，範例見英文 README。
- **停止 Run 的權限**：停止 Run（`POST /sessions/{id}/runs/{runId}/cancel`）要先能讀那段對話（`ai-chat.session.read`），
  讀不到就是 `404`；再看 permission `ai-chat.run.cancel`（resource type 和讀取一樣是 `ai-chat-session`，條件也一樣）。
  沒有開 permission framework 時，只有擁有者能停止，被分享的人得到 `404`。policy 回 ALLOW 時，讀得到這段對話的人都能停止，
  例如管理員停掉卡住的 Run；回 DENY 時，連擁有者也不能停止；回 CONDITIONAL 時只套用 policy 給的條件。送訊息和核准仍然只有擁有者能做。
  有開 permission framework、policy 對所有權限都回 ALLOW 的安裝，升級後被分享的人也能停止擁有者的 Run；
  要維持只有擁有者，對這個權限回 `aiChatSessionConditions.isSessionOwner` 的條件（範例見英文 README）。這是刻意的設計：讓管理員能停掉卡住的 Run。
- **升級前**：有開 permission framework、policy 預設拒絕的安裝，要先允許 `ai-chat.toolset.use`（或回 CONDITIONAL），
  不然升級後對話沒有任何工具；這段期間新建的對話存下的是空的工具組，之後要由使用者自己打開。
- **輸出上限和遮蔽**：`toolOutput` 的 `redact` 列出的欄位，在任何深度都換成 `"[redacted]"`，先遮蔽再裁切；
  遮蔽掉的值不存、不串流、不送給模型。超過 100 層的輸出不保留，結果是錯誤。`maxOutputChars` 是比
  `maxToolOutputChars` 小的上限（至少 100）。樣式重疊時，上限取最小的，欄位全部都遮蔽。`update_plan`、
  `load_skill` 不是 action，不受影響。遮蔽套在 action 和 MCP 工具的輸出。action 失敗時的錯誤訊息只截到 2,000 字，
  原樣給模型、存進紀錄，看得到工具輸出的被分享的人也看得到。action 丟出的錯誤訊息不要放機密。
- **寫入配額**：`writesPerMinute` 是一個使用者每分鐘最多執行幾次不是唯讀的 action（1 到 10000，沒寫就不限），
  跨所有對話和後端合計。超過時，即使已經核准也不執行，結果是說明原因的錯誤，Run 繼續。分鐘交界前後最多可能到兩倍。
- **Policy**：`deny` 永遠不執行也不提供；`ask` 每次都問；`allow` 只對標了
  `readOnly: true` 而且不在 `egress` 工具組的工具有效。沒標 `readOnly` 的
  action 當成不是唯讀，仍然要核准。MCP 工具只有列在 `readOnlyTools` 才是唯讀，
  遠端的提示不算。只有 `policy` 把這種工具（或 `egress` 工具組裡的唯讀工具）設成
  `allow` 時，才會在 log 記一筆警告。
- **上限**：一次 Run 是一則使用者訊息加上之後的核准。步數、工具呼叫數、工作時間任何一個到上限
  就停下來。工作時間不含等核准的時間，而且 Run 會在使用者 token 過期之前結束。
- **上下文**：超過 `tokenBudget` 時，先把舊的工具輸出縮成一行；還是超過，就把舊的步驟換成模型寫的摘要，
  畫面會提示較早的內容被省略。紀錄本身不變。
- **Agent**：沒有 `aiChat.agents` 時只有 `default`（內建規則加上 `aiChat.systemPrompt`）。Agent 的 id 最多 64 個字元；設定檔裡更長的 id 會讓後端啟動失敗，後端 module 註冊更長的 id 會被拒絕。
  設定檔裡的 Agent，系統提示是內建規則再加上該 Agent 的 `systemPrompt`；沒寫就改用全站的
  `aiChat.systemPrompt`，兩段額外說明不疊加。`toolsets` 必須是已經定義的工具組，只有這些工具組的工具送給模型（`[]` 就是沒有，沒填就是全部）；
  對話開著別的工具組也不會給這個 Agent。
  Agent 的 `skills` 已經生效：決定這個 Agent 能用哪些已註冊的 Skill（沒填就是全部，`[]` 就是沒有），
  填了不存在的 Skill id 時後端無法啟動。`planning: required` 已經生效：這個 Agent 每個 Run 的第一步只拿得到
  `update_plan`，先寫計畫再做事。`model` 決定這個 Agent 的 Run 和自動標題用哪個模型：`default`（`aiChat.llm`）、
  `aiChat.models` 的 id，或 module 加的 model client；不存在的 id 讓後端無法啟動。
- **計畫**：每個 Agent 都有唯讀的內建工具 `update_plan`（預設 `allow`，`policy` 設成 `update_plan: deny` 就關掉）。
  每次呼叫取代整份計畫（最多 20 項，狀態是 `pending`、`in_progress`、`completed`），目前的計畫每一步都放進上下文，畫面把每次更新顯示成清單。
  `aiChat.skills.directories` 可載入子目錄內的 `SKILL.md`（上下文只含 id 與一句說明，由唯讀內建工具 `load_skill` 延遲載入全文；相對路徑以後端的工作目錄為基準；符號連結會跟過去，但子目錄或 `SKILL.md` 解析後在設定的目錄外面時，後端無法啟動）。值不對會讓後端無法啟動。
- 別的 backend module 透過 `@kwkevinchan/backstage-plugin-ai-chat-node` 註冊 Agent、外部 Runtime、Hook、Skill、model client 與 Context provider（`addAgent`、`addAgentRuntime`、`addHook`、`addSkill`、`addModelClient`、`addContextProvider`），不必
  import 宿主。模組註冊的 Agent 也套同一套內建規則。設定檔和 module 用了同一個 id 時，後端無法啟動。
  `addAgentRuntime` 註冊外部 Agent／Workflow Runtime，由 `aiChat.agents.<id>.runtime`（預設 `harness`）與 `runtimeOptions` 指定；外部 runtime 不可同時設定 `toolsets`、`skills`、`model` 或 `planning`（啟動時立即失敗）。遠端對話指標存在 `ai_chat_external_threads`（複製對話時不複製），`GET /sessions/:id/tools` 回傳空清單並標註 `externalRuntime: true`，`model-inputs` 回傳空陣列，且未宣告能力的外部 runtime 會拒絕 mid-run 插話（`409 InsertNotSupported`）與圖片附件（`400 ImagesNotSupported`）。
  選用模組包含 `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`（`runtime: a2a`，支援 A2A v0.3／v1.0、串流、`input-required` 多輪續跑、取消與 SSRF 防護，見 [plugins/ai-chat-backend-module-a2a/README.md](plugins/ai-chat-backend-module-a2a/README.md)）、`@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`（`runtime: workflow-webhook`，Sync-first + Async Fallback 免 SSE 直送，見 [plugins/ai-chat-backend-module-workflow/README.md](plugins/ai-chat-backend-module-workflow/README.md)）與 `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`（`runtime: dify`，首輪 `inputs` 注入、多輪 `conversation_id`、blocking／streaming 與 `/stop` 取消，見 [plugins/ai-chat-backend-module-dify/README.md](plugins/ai-chat-backend-module-dify/README.md)），設定範例：

  ```yaml
  aiChat:
    agents:
      deploy-assistant:
        title: Deploy Assistant
        runtime: a2a
        runtimeOptions:
          agentCardUrl: https://agent.example.com
          auth:
            type: bearer
            token: ${A2A_AGENT_TOKEN}
      ops-workflow:
        title: Ops Workflow
        runtime: workflow-webhook
        runtimeOptions:
          endpoint: https://workflows.example.com/hooks/ops
          syncWaitSeconds: 10
          auth:
            type: bearer
            token: ${WORKFLOW_WEBHOOK_TOKEN}
      dify-assistant:
        title: Dify Assistant
        runtime: dify
        runtimeOptions:
          baseUrl: https://api.dify.ai
          apiKey: ${DIFY_APP_API_KEY}
          responseMode: streaming
          entityContextInputKey: backstage_context
  ```

  `addHook` 支援 `beforeModelCall`、`beforeToolCall`、`afterToolCall` 與 `onRunEnd`。`beforeToolCall` 只能調嚴（`ask`／`deny`），不能放寬。
  `addModelClient` 只新增模型，用了設定檔的 id 時後端無法啟動；client 用 `opts.readImage` 讀圖片的位元組；`requestsPerMinute` 的限流只套在設定檔的模型。
  Hook 丟例外時：`beforeModelCall` 讓 Run 失敗；`beforeToolCall` 讓這個工具呼叫被拒絕，Run 繼續；
  `afterToolCall` 讓這個工具結果變成錯誤，不保留原始輸出，Run 繼續；`onRunEnd` 只記 log，不影響 Run。
  Context provider 在每次呼叫模型前回傳一段文字（或不回傳），接在最新的訊息後面，當成不可信的資料，不是指令，也不放進系統提示。系統提示維持 Agent 的提示、工具輸出的提醒和 Skills 清單，所以頁面或計畫變了，系統提示和較早的訊息仍一字不差。
  排在內建的 `user`（使用者的 ref）、`entity`（綁定的 entity 的幾個欄位，用使用者的身分讀 catalog）和 `plan`（目前的計畫）之後。
  每段最多 8000 字元，全部最多 16000 字元。每個最多等 5 秒；丟例外或逾時時，模型會看到這段內容這一步拿不到，Run 繼續。
  module 用了 `user`、`entity`、`plan` 或重複的 id 時，後端無法啟動。
  這個庫的 `plugins/ai-chat-backend-module-example` 是可以照抄的範例（Agent id 是 `guide`、Skill id 是 `getting-started`、Context provider id 是 `docs-site`），
  不是要安裝的套件。

細節見[英文 README](README.md#agents)。

模型伺服器送來文字的 reasoning 時，外掛把它存下來，在回答前面給 Session 的擁有者顯示成預設收起的「Reasoning」區塊。同一個 Turn 裡連續的工具呼叫迴圈，會把該 Turn 的 reasoning 和 opaque `providerMetadata` 原樣送回模型（D-33）。跨 Turn、摘要、分享對象都還是不送；`providerMetadata` 不進瀏覽器。加密或只給 id 的 reasoning 略過。

## TechDocs 搜尋

對話用 Backstage search backend（`@backstage/plugin-search-backend`）的 `search:query` 搜尋 TechDocs。這個外掛沒有自己的搜尋 action。
安裝 search backend 和它的 TechDocs collator（`@backstage/plugin-search-backend-module-techdocs`），把 `search` 加進既有的
`backend.actions.pluginSources` 清單（這個設定會取代整個清單），再把 action 放進一個工具組：

```yaml
backend:
  actions:
    pluginSources: [catalog, search] # 你原本的清單，再加上 search
permission:
  enabled: true # 沒有開時，search backend 不依權限過濾
aiChat:
  toolsets:
    docs:
      title: Docs
      actions: ['search:query']
      default: true
  agents:
    docs:
      title: Docs
      systemPrompt: >-
        Answer from TechDocs. Search with the type techdocs and a pageLimit of
        5. Cite every result you use with a Markdown link to its location.
```

- action 用送出訊息的使用者的身分執行。只有 `permission.enabled` 是 `true` 時，search backend 才拿掉這個使用者不能讀的文件。
  TechDocs 的文件要有它所屬 entity 的 `catalog.entity.read`。沒有開 permission 時，每個人都搜得到全部的文件。
- `permission.enabled: true` 會讓整個 Backstage 進入權限模式，不只是搜尋：每個外掛都會向 permission backend
  （`@backstage/plugin-permission-backend`）要決定。要裝這個 backend，並且有會判斷 `catalog.entity.read` 的政策。
- `search:query` 是唯讀的，`policy` 沒有另外設定時直接執行，不用核准。模型看到的名稱是 `search_query`（工具名稱不能有 `:`）。
- 每一筆結果的文字是一頁裡一段的全文；對話從搜尋結果讀文件。TechDocs backend 的 `techdocs:get-techdocs-metadata`
  回傳網站的目錄，不回傳內容。要提供它，把 `techdocs` 加進 `backend.actions.pluginSources`，再把它放進一個工具組。
- 每一筆結果有 `document.title` 和 `document.location`。`location` 是路徑（`/docs/...`），對話會把單一 `/` 開頭的
  Markdown 連結依 `app.baseUrl` 補成同源完整網址，所以模型可以直接引用 `document.location`。`search.collators.techdocs.locationTemplate` 保留預設：
  它套用在整個搜尋索引，TechDocs 閱讀頁的搜尋框會把 `location` 當成 app 裡的路徑去換頁。
- 這個 action 的 input schema 有遞迴的 `$ref`（在 `filters`）。不接受工具 schema 裡有 `$ref` 的模型伺服器會拒絕請求。
- 搜尋失敗時，模型收到 `Request failed with <狀態碼> <狀態文字>`，不含搜尋引擎的錯誤內容。搜尋不回應時，過了 `toolTimeoutSeconds` 結果是逾時；`runTimeoutSeconds` 先到就結束 Run。
- 輸出算在 `maxToolOutputChars` 裡。action 預設回傳 10 筆（`pageLimit`）；輸出被裁掉時，最後幾筆結果和它們的連結會不見，所以像上面一樣請模型少拿幾筆。

## 核准的規則

- 核准時執行的是**後端存起來的輸入**；`decision` 路由不接受請求帶來的新輸入。執行前會用
  action 現在的 schema 和政策再檢查一次，變了就不執行。
- 一次決定只會被接受一次（資料庫的唯一索引），而且只有對話的擁有者能決定；別人得到 `404`。
- 不是唯讀的 action，沒有核准就絕不執行；唯讀與否看 actions service 的屬性，不看模型的說法。
- 一步裡有多個要核准的呼叫時，各自決定；全部決定後，核准的照順序執行。
- 等核准的 Run 會佔住那段對話：新訊息得到 `409`。按 **Stop** 會結束它，那些呼叫不會執行。
- 不是唯讀的 action 執行前先記「開始執行」。後端在執行中途停掉時不會重跑，畫面顯示「Result unknown」。
- 不是唯讀的 action 的核准、拒絕與執行會寫入 Backstage auditor
  （`tool-call-approve`、`tool-call-deny`、`tool-call-invoke`）；唯讀的 action 執行時不稽核。
- 誰開始、誰停止 Run 也寫入 auditor：訊息開始 Run 時寫 `run-start`，使用者停止 Run（執行中或等核准）時寫 `run-cancel`。
  meta 只有使用者（`actor`）、`sessionId` 和 `runId`，沒有訊息內容。開始的紀錄寫不進去時，Run 不會開始；停止已經結束的 Run 記成失敗。
  從佇列送出的訊息是 `queued-message-send`。Run 的結束不記。封存對話時會一併結束等核准的 Run、刪除對話會把它移除，這兩種都不另外寫事件（保存期限刪除對話之前會寫 `session-expire`）。
- 以失敗結束的稽核紀錄只帶錯誤類別的名稱（例如 `Error`），不帶錯誤訊息：資料庫錯誤的訊息含代入使用者文字的 SQL，工具的錯誤是工具自己寫的內容。後端的 log 仍可能看到訊息。Auditor 從 HTTP request 取得 actor，這些事件不在 request 裡執行，所以使用者在 meta 的 `actor`，Auditor 的 actor 是外掛自己的身分。
- MCP 伺服器的工具定義被改掉，或和 `toolHashes` 不符時，寫入 `mcp-tool-change`，只有雜湊，沒有描述和 schema。

## 觀測

外掛對每次模型呼叫、每個工具結果、每個結束的 Run 各寫一筆 log，並透過 Backstage 的 metrics 服務（`@alpha`）記錄 OpenTelemetry 的 metric。
內容只有數字、id 和固定的分類詞：沒有訊息、提示、上下文、工具的輸入和輸出、工具或模型伺服器的錯誤訊息，也沒有使用者。
模型呼叫失敗時，log 只記錯誤的名稱和 HTTP 狀態碼：錯誤訊息可能帶回對話的內容。

| log          | 欄位                                                                                                                                                                                                                                                                                                                                                                         |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Model call` | `sessionId`、`runId`、`agentId`、`modelId`、`purpose`（`step`、`summary`、`title`）、`step`、`durationMs`、`outcome`（`ok`、`empty`、`failed`、`cancelled`（使用者停止、backend 關機或租約遺失）、`timeout`）、`errorStatus`、`inputTokens`、`outputTokens`、`toolCallsRequested`、`context`（各部分的估計 token 和個數）、`providers`（每個 context provider 的狀態和長度） |
| `Tool call`  | `sessionId`、`runId`、`agentId`、`step`、`position`、`callId`、`toolId`（模型要的工具不在清單裡時是 `unknown`）、`readOnly`、`status`、`reason`（被拒絕的原因：`policy`、`run_limit`、`step_limit`、`hook`、`user`、`earlier_write_timed_out`）、`durationMs`（執行過的才有）、`truncated`                                                                                   |
| `Run ended`  | `sessionId`、`runId`、`agentId`、`status`、`endReason`、`stepsUsed`、`toolCallsUsed`、`elapsedSeconds`                                                                                                                                                                                                                                                                       |

| metric                             | 類型            | 單位             | 屬性                                   |
| ---------------------------------- | --------------- | ---------------- | -------------------------------------- |
| `ai_chat.model.duration`           | histogram       | `s`              | `agent`、`model`、`purpose`、`outcome` |
| `ai_chat.model.tokens`             | histogram       | `{token}`        | `agent`、`model`、`purpose`、`type`    |
| `ai_chat.context.tokens`           | histogram       | `{token}`        | `agent`、`part`                        |
| `ai_chat.context_provider.results` | counter         | `{result}`       | `agent`、`provider`、`status`          |
| `ai_chat.tool.calls`               | counter         | `{call}`         | `agent`、`tool`、`status`、`reason`    |
| `ai_chat.tool.duration`            | histogram       | `s`              | `agent`、`tool`、`status`              |
| `ai_chat.model.rate_limit.wait`    | histogram       | `s`              | `model`、`outcome`                     |
| `ai_chat.run.duration`             | histogram       | `s`              | `agent`、`status`、`end_reason`        |
| `ai_chat.run.steps`                | histogram       | `{step}`         | `agent`、`status`                      |
| `ai_chat.run.tool_calls`           | histogram       | `{call}`         | `agent`、`status`                      |
| `ai_chat.run.active`               | up-down counter | `{run}`          | 無                                     |
| `ai_chat.run.refused`              | counter         | `{run}`          | 無                                     |
| `ai_chat.notification.sent`        | counter         | `{notification}` | `result`、`reason`                     |
| `ai_chat.storage.operations`       | counter         | `{operation}`    | `store`、`op`、`result`                |
| `ai_chat.session.expired`          | counter         | `{session}`      | `kept`、`result`                       |

- token 是模型伺服器回報的數字（`reportUsage`）；沒有回報的伺服器就沒有這兩個欄位。上下文的大小是外掛算預算用的估計值。
- Session 的擁有者在每個結束的 Run 的回答底下看到一行用量：步數、工具呼叫數、秒數，以及伺服器回報過的 input、output tokens（含摘要那次呼叫）。分享對象看不到。
- 用量那一行下面的「What the model saw」可以打開這個 Run 每一步模型收到的內容：經過摘要和預算之後的訊息、context provider 的文字、工具，以及哪些被拿掉或縮短。Agent 的系統提示不顯示，只顯示字數。後端在每次呼叫模型之前只存紀錄推不回的部分（系統提示、迴圈加的指示和工具清單每段 Session 各存一份，context provider 的文字，以及哪些 Item 被拿掉或縮短），擁有者打開時再用紀錄組回來。分享對象拿不到。
- metric 沒有 Session、Run、呼叫和使用者的屬性；log 有這些 id，可以追一個 Run，也可以用 `runId`、`callId` 對照 auditor 的紀錄。
- `ai_chat.run.active` 是這台 backend 佔用 `concurrentRunsLimit` 名額的 Run 數（啟動中或執行中）。Run 的狀態寫入後就還名額；等核准的 Run 不佔。`ai_chat.run.refused` 是因為滿了回 `BackendBusy` 的次數。兩個都是每台各自的數字，整個叢集要加總。
- `ai_chat.notification.sent` 記錄 `aiChatNotificationsModule` 送出的過期 Run 通知（`result`：`ok`、`failed`、`timeout`；`reason`：`lease_expired`、`shutdown`）。`ai_chat.storage.operations` 記錄 S3 物件儲存操作（`store: s3`、`op`：`put`、`get`、`delete`、`copy`、`result`：`ok`、`failed`），包含圖片和過期 Session 封存。`ai_chat.session.expired` 記錄過期清除處理的 Session 數（`kept`：`true`、`false`；`result`：`ok`、`failed`）。
- meter 的名稱是 `backstage-plugin-ai-chat`。backend 沒有裝 OpenTelemetry SDK 時，meter 不處理 metric，也不送出任何東西；要匯出時，照 Backstage 文件的說明設定 OpenTelemetry。

### Tracing

外掛不自建 OpenTelemetry span。照 Backstage 的做法，在 backend app 層安裝 OpenTelemetry auto-instrumentation（`instrumentation.js`），作法見 Backstage 官方文件 [Setup OpenTelemetry](https://backstage.io/docs/tutorials/setup-opentelemetry/)。啟用後，HTTP 路由、資料庫查詢、呼叫模型伺服器的對外請求（`fetch`）都會自動產生 span。

## 多台 backend

Run 的狀態在資料庫，不在行程裡，所以可以部署多台，也可以重啟。

- 關掉分頁或斷線不會停止 Run。它會跑完並存檔，重新打開就看得到。
- 執行中的 Run 在資料庫持有租約，由那一台每 10 秒續約。等核准的 Run 沒有租約，所以收到最後一個決定的那一台
  （不一定是當初開 Run 的）接手繼續，工具只執行一次。
- 在 PostgreSQL 上，停止 Run 會在幾毫秒內送到正在跑那個迴圈的一台（`LISTEN` / `NOTIFY`，內容只有 run id）。
  每 10 秒的續約仍是後備。SQLite 不使用 `LISTEN` / `NOTIFY`。
- 一台 backend 關機時，不再接新的 Run，最多給進行中的 Run 20 秒，沒跑完的標成 `expired`。它只動自己的 Run。這件事在各外掛停止接受請求之前做，所以 `aiChatNotificationsModule` 的通知還送得出去。
- 一台 backend 沒有關機就當掉時，租約過期（30 秒，每 30 秒檢查一次）後，別台把它的 Run 標成 `expired`，
  那段對話就可以送新訊息。畫面對 `expired` 的 Run 顯示「The last run stopped before it gave an answer.」和重送的按鈕。

這個外掛是短期對話。Run 用使用者的 token 呼叫工具，token 只放在收到請求那台的記憶體，不存下來，所以 Run 在 `runTimeoutSeconds`（最多 600 秒）內、token 到期前結束。要跑很久的工作是非同步任務：`aiChat.asyncTasks` 把它交給既有的 action 並立刻回傳。Temporal workflow 是常見的對象（`preset: temporal`），亦可搭配 `aiChat.a2a.targets` 與 `preset: a2a` 將長任務派工給外部 A2A Agent。進度卡接著看，下一個 Run 不用按按鈕也看得到結果。使用者的 bearer token 不會寫進任務。Temporal 的 `args` 當參數列看：物件就把信封（`aiChat`）寫在物件裡；陣列、單一值或沒給時，在最後附加一個含信封的物件。打開 `humanIdentity` 時要有 `workflowId`，模型沒給就在使用者核准之前退回。

### 每台的 Run 數

Run 在收到請求的那台執行，主要吃記憶體：每一步讀整段紀錄組模型輸入，圖片在每次呼叫前轉成 base64 data URL。CPU 用得很少，大多在等模型伺服器。`aiChat.concurrentRunsLimit` 是一台同時執行的 Run 數上限。

- 會多開一個 Run 的請求（送訊息、最後一個決定、接續、繼續佇列）在建立 Run 之前回 503，`error.name` 是 `BackendBusy`，帶 `Retry-After: 3`，什麼都不寫入（決定照樣存下）。佇列自動送下一則時遇到滿了，佇列暫停。
- 畫面等 `Retry-After` 秒再加最多一半的亂數，送同一個請求，最多 3 次；等待時顯示「The server is busy. Trying again...」。負載平衡可能把下一次交給別台。最後一次也被拒絕時顯示「The server is busy. Try again in a moment.」。
- 關機中的 backend 對同樣的請求也回 503 和 `Retry-After: 1`（不接新的 Run），畫面用同樣的方式重送。輪替部署時，送到正在停止的那台的請求會由還在線上的那台接手；前提是負載平衡在這幾秒內把停止中的那台移出。這個 header 也列在 `Access-Control-Expose-Headers`，別的 origin 的畫面讀得到。
- Run 還在跑時串流的連線斷了（換網路、筆電睡眠、代理切斷長連線），畫面會重讀 Session，Run 仍是 `running` 就重新接上串流，等 1、2、4、8、15 秒，最多 5 次。後端從 Run 的第一筆重播，畫面不會重複顯示。最後一次也失敗時，錯誤留在畫面上，顯示已存下的內容；送訊息、決定或停止會重新計次。聊天頁和側邊面板都一樣。
- 名額在行程裡、請求要名額的那一刻計算，同時進來的請求不會一起超過上限。不做跨台的佇列，也不在同一台裡排隊：別台用不到使用者的 token，跨台執行時串流也只能每秒讀紀錄。
- `0` 表示這台不跑 Run，只回其他路由。

預設值 10 是暫定的，由量測和這條規則算出：上限 = pod 的記憶體上限 × 0.6 ÷ 一個 Run 的記憶體峰值。量測方法、結果和換算見英文 README 的「Runs per backend」。重點：沒有圖片時一個 Run 不到 2 MB；四張 4.5 MB 的圖片約 95 MB（約圖片位元組的五到七倍）。`input.images.maxBytesPerInput`（預設 20 MB）限制一次呼叫的圖片，所以預設的圖片上限下一個 Run 最多約 100 MB；記憶體上限 2 GiB 的 pod 得到 2048 × 0.6 ÷ 100 ≈ 12，取 10。

### 部署

- **負載平衡不要開 sticky session**：畫面重送被拒絕的請求，是為了讓別台接。
- **每個模型設 `requestsPerMinute`**：所有 backend 共用；沒設定就不限，不管有幾台。
- **設 pod 的 memory request 和 limit**，照 limit 算 `concurrentRunsLimit`。HPA 依記憶體擴容，不依 CPU。
- **`terminationGracePeriodSeconds` 至少 40 秒。** 收到 SIGTERM 時，chat 的 before-shutdown hook 不再接新的 Run（503），等這台的 Run 最多 20 秒，沒跑完的中止並標成 `expired`，再等 2 秒，最後最多 10 秒等 `onRunEnd` hook 和 `aiChatNotificationsModule` 的通知，合計約 32 秒；`backend.lifecycle.serverShutdownDelay` 同時進行。寬限期再長也不會讓 Run 跑完：20 秒是固定的，超過的 Run 以 `expired` 結束（畫面提供重送），和 `runTimeoutSeconds` 無關。等核准的 Run 不佔任何東西，哪一台都能接手。

## 已知限制

- 正在跑的 Run 在任何一台都能接回。跑那個迴圈的一台先送已經寫下的文字，再送同一則的後續內容；
  同一個 Run 之後若還有下一則回覆，在接回串流上會等它完成後整段送出。別台大約每秒送一個已完成的
  Item（整段，沒有逐字片段，輪詢項目之間沒有 step 邊界），Run 離開 `running` 時結束串流
  （`failed` 和 `expired` 一律回 `"The run stopped."`）。等核准、已結束、或沒有 Run 時，
  `GET /sessions/:id/stream` 仍回 `204`。
- 摘要涵蓋最新使用者訊息之前的步驟；同一個 Run 裡的舊步驟只縮短和省略，不做摘要。
- 對話可以依標題搜尋，也可以釘選、改名、封存。第一輪正常結束後會自動產生短標題；你自己改過的標題會留下。產生不出標題時，對話照常結束。
- entity 頁面的分頁只列自己的 Session，不含分享給自己的。
- 對話列表不列出分享給自己的對話。被分享的人接回進行中的 Run 時，每秒收到一次已完成的內容（沒有逐字片段）。

完整的安全說明、API 與試用方式見[英文 README](README.md)。

## 授權

[Apache License 2.0](LICENSE)。
