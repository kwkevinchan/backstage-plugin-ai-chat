[English](../public-interfaces.md) | 繁體中文

# 公開介面

本頁列出別的程式可以依賴的 AI Chat 介面：11 個 npm 套件的每一個匯出、HTTP 路由、權限和設定鍵。每個套件附一個最小的範例。名詞的寫法以[名詞表](glossary.md)為準。

- 要寫後端模組擴充 AI Chat、在前端加結果元件、或從別的程式呼叫後端時讀這篇。
- 安裝步驟見[使用者指南](user-guide/README.md)。分層見[架構](architecture.md)。

## 穩定度

每個匯出在 API report 裡有 release tag：

| 標記      | 意思                                                 |
| --------- | ---------------------------------------------------- |
| `@public` | 正式支援的 API。改變時，changelog 會寫出來           |
| `@alpha`  | 可以用，但版本之間不保證相容。只出現在 `/alpha` 入口 |

HTTP API、權限和設定鍵沒有自己的標記。它們跟著提供它們的套件 `@kwkevinchan/backstage-plugin-ai-chat-backend`。

## npm 入口和匯出數

匯出數是 API report 裡 `export` 開頭的行數。`yarn check:docs` 檢查下表和 API report 一致。

| 入口                                                                         | 角色                  | API 報告                                                             | 匯出數 |
| ---------------------------------------------------------------------------- | --------------------- | -------------------------------------------------------------------- | ------ |
| `@kwkevinchan/ai-chat-harness`                                               | node-library          | `packages/ai-chat-harness/report.api.md`                             | 139    |
| `@kwkevinchan/ai-chat-harness/testing`                                       | node-library          | `packages/ai-chat-harness/report-testing.api.md`                     | 16     |
| `@kwkevinchan/backstage-plugin-ai-chat-common`                               | common-library        | `plugins/ai-chat-common/report.api.md`                               | 172    |
| `@kwkevinchan/backstage-plugin-ai-chat-node`                                 | node-library          | `plugins/ai-chat-node/report.api.md`                                 | 103    |
| `@kwkevinchan/backstage-plugin-ai-chat-react`                                | web-library           | `plugins/ai-chat-react/report.api.md`                                | 28     |
| `@kwkevinchan/backstage-plugin-ai-chat-react/alpha`                          | web-library           | `plugins/ai-chat-react/report-alpha.api.md`                          | 9      |
| `@kwkevinchan/backstage-plugin-ai-chat`                                      | frontend-plugin       | `plugins/ai-chat/report.api.md`                                      | 31     |
| `@kwkevinchan/backstage-plugin-ai-chat/alpha`                                | frontend-plugin       | `plugins/ai-chat/report-alpha.api.md`                                | 2      |
| `@kwkevinchan/backstage-plugin-ai-chat-backend`                              | backend-plugin        | `plugins/ai-chat-backend/report.api.md`                              | 11     |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`                   | backend-plugin-module | `plugins/ai-chat-backend-module-a2a/report.api.md`                   | 19     |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`              | backend-plugin-module | `plugins/ai-chat-backend-module-workflow/report.api.md`              | 11     |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`                  | backend-plugin-module | `plugins/ai-chat-backend-module-dify/report.api.md`                  | 11     |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge`             | backend-plugin-module | `plugins/ai-chat-backend-module-knowledge/report.api.md`             | 57     |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory`                | backend-plugin-module | `plugins/ai-chat-backend-module-memory/report.api.md`                | 93     |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation`   | backend-plugin-module | `plugins/ai-chat-backend-module-temporal-delegation/report.api.md`   | 7      |
| `@kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider` | backend-plugin-module | `plugins/auth-backend-module-keycloak-bearer-provider/report.api.md` | 5      |
| `@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway`          | node-library          | `plugins/backend-module-action-scope-gateway/report.api.md`          | 15     |

## `@kwkevinchan/ai-chat-harness`

Agent 迴圈本身。它不依賴 Backstage。後端外掛用它推進 Run；寫後端模組時，用它的型別。

### 迴圈和埠

| 匯出                 | 類型      | 用途                                                                                                                                                                   |
| -------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AdvanceRun`         | class     | Agent 迴圈。推進一個 Run，直到它結束或等待核准                                                                                                                         |
| `AdvanceRunDeps`     | type      | `AdvanceRun` 需要的外部依賴                                                                                                                                            |
| `AdvanceRunRequest`  | type      | 對一個 Run 呼叫一次迴圈的請求                                                                                                                                          |
| `RunOutcome`         | type      | 一次迴圈呼叫的結果                                                                                                                                                     |
| `decideNextAction`   | function  | 只從紀錄算出下一步，所以任何後端都能接著推進 Run                                                                                                                       |
| `NextAction`         | type      | 迴圈的下一步                                                                                                                                                           |
| `StopReason`         | type      | 完成的 Run 為什麼提前停下：`max_steps`、`max_tool_calls`、`timeout`（Run 的工作時間）、`output_limit`、`content_filter`                                                |
| `CallContext`        | interface | 迴圈每次呼叫一起傳的資料                                                                                                                                               |
| `Clock`              | interface | 時間的埠，測試可以固定時間                                                                                                                                             |
| `IdGenerator`        | interface | 產生 id 的埠                                                                                                                                                           |
| `ItemLog`            | interface | 一個對話的紀錄：依序號排列，寫入後不改                                                                                                                                 |
| `ModelInputLog`      | interface | 保存每次模型輸入中、紀錄無法重建的部分                                                                                                                                 |
| `RunControl`         | interface | 迴圈需要的 Run 紀錄操作                                                                                                                                                |
| `RunFence`           | type      | 證明寫入者持有 Run 的租約                                                                                                                                              |
| `RunObserver`        | interface | 接收迴圈的量測，轉成日誌和指標                                                                                                                                         |
| `ToolGateway`        | interface | 迴圈能用的工具                                                                                                                                                         |
| `ModelClient`        | interface | 呼叫模型                                                                                                                                                               |
| `ModelStreamOptions` | type      | 模型呼叫除了輸入之外拿到的選項，包含從對話附件讀取 `{ mediaType, bytes }`（若已刪除則回傳 `undefined`）的 `readImage(image)`、選填 `reasoningEffort`，以及選填 `runId` |
| `ReasoningEffort`    | type      | 傳遞給支援可調推理模型配接器的推理強度（`'low' \| 'medium' \| 'high'`）                                                                                                |
| `ModelChunk`         | type      | 模型回答的一個片段，包含 `finish`（`stop`、`length`、`content_filter`、`tool_calls`、`other`）                                                                         |
| `ModelFinishReason`  | type      | 模型為什麼停下。客戶端送出 `finish` 片段時才有                                                                                                                         |
| `ModelFailureReason` | type      | 模型呼叫為什麼失敗。只從錯誤的 `reason` 讀，而且只接受這十個值                                                                                                         |

### 紀錄和 Run

| 匯出                   | 類型      | 用途                                          |
| ---------------------- | --------- | --------------------------------------------- |
| `Item`                 | type      | 紀錄的一筆                                    |
| `ItemKind`             | type      | 紀錄的種類                                    |
| `ItemBody`             | type      | 一筆紀錄的內容                                |
| `ItemDraft`            | type      | 迴圈要求寫入的紀錄                            |
| `UserMessageBody`      | type      | 使用者的訊息                                  |
| `AgentMessageBody`     | type      | 模型在一個 Step 的文字                        |
| `ReasoningBody`        | type      | 模型在一個 Step 的推理                        |
| `ToolCallBody`         | type      | 模型要求執行一個工具                          |
| `ToolCallItem`         | type      | 工具呼叫的紀錄                                |
| `ToolStartedBody`      | type      | 不是唯讀的工具執行前寫的紀錄                  |
| `ToolResultBody`       | type      | 工具結果的紀錄                                |
| `ToolResultParams`     | type      | 工具結果訊息裡的值，依名稱                    |
| `ToolResultStatus`     | type      | 工具結果的狀態                                |
| `ToolDeniedReason`     | type      | 工具呼叫被拒的原因                            |
| `ApprovalBody`         | type      | 使用者對一個呼叫的核准或拒絕                  |
| `PlanUpdateBody`       | type      | 計畫更新的內容                                |
| `PlanUpdateItem`       | type      | 計畫更新的紀錄                                |
| `Plan`                 | type      | 整個計畫。更新時整個取代                      |
| `PlanItem`             | type      | 計畫的一項                                    |
| `PlanItemStatus`       | type      | 計畫一項的狀態                                |
| `SummaryBody`          | type      | 到 `coversUpToSeq` 為止的摘要                 |
| `NoteBody`             | type      | 給對話讀者的註記                              |
| `Delivery`             | type      | 使用者訊息怎麼進入紀錄                        |
| `AttachmentRef`        | type      | 使用者訊息附的圖片                            |
| `PageContext`          | type      | 使用者送訊息時所在的頁面                      |
| `MessageReference`     | type      | 使用者附在訊息上的引用：實體或文字片段        |
| `ReferencedEntity`     | type      | 後端讀到的被引用實體                          |
| `SeqRange`             | type      | 序號的範圍，兩端都包含                        |
| `DuplicateItem`        | class     | 紀錄裡已有同一個去重鍵的紀錄                  |
| `dedupeKeyOf`          | function  | 讓一個寫入只發生一次的鍵                      |
| `decisionOf`           | function  | 使用者對一個呼叫的決定。沒有時是 `undefined`  |
| `insertStatesOf`       | function  | 每則插入訊息模型是否讀過                      |
| `unreadInserted`       | function  | 上一個 Run 裡模型還沒讀的插入訊息             |
| `RunStatus`            | type      | Run 的狀態                                    |
| `isActiveStatus`       | function  | Run 是否還沒結束。一個對話最多一個            |
| `assertTransition`     | function  | 不允許的狀態變更時拋出 `InvalidRunTransition` |
| `RunUsage`             | type      | Run 到目前用掉的量                            |
| `RunSummary`           | interface | `onRunEnd` hook 拿到的 Run 結束資料           |
| `Limits`               | type      | 一個 Run 的上限                               |
| `HarnessEvent`         | type      | 迴圈執行時回報的事件                          |
| `HarnessError`         | class     | harness 錯誤的基底類別                        |
| `InvalidRunTransition` | class     | Run 變成不能變成的狀態                        |
| `LeaseLost`            | class     | Run 的租約已屬於別人                          |

### 模型輸入

| 匯出                 | 類型     | 用途                                               |
| -------------------- | -------- | -------------------------------------------------- |
| `ModelInput`         | type     | 送給模型的輸入                                     |
| `ModelInputExtra`    | type     | 迴圈在紀錄之外加進輸入的內容                       |
| `ModelMessage`       | type     | chat completion 格式的訊息                         |
| `ModelToolCall`      | type     | 模型 API 格式的工具呼叫                            |
| `ModelReasoning`     | type     | 一個 Step 的推理，只在同一輪送回模型               |
| `ModelImage`         | type     | 訊息的圖片，不含位元組                             |
| `ModelImageData`     | type     | 圖片的位元組                                       |
| `modelInputOf`       | function | 建立模型輸入，同時回報截掉的部分、大小和預算的決定 |
| `modelInputOfRecord` | function | 從紀錄和保存的資料重建一次模型輸入                 |
| `ModelInputRecord`   | type     | 一次模型輸入中、紀錄無法重建的部分                 |
| `ModelInputLayout`   | type     | 預算對一次模型輸入的決定                           |
| `ModelInputSize`     | type     | 模型輸入的估計大小                                 |
| `sizeOfModelInput`   | function | 估計任何模型輸入的大小                             |
| `StepModelInput`     | type     | 一個 Step 的模型輸入紀錄                           |
| `ContextBudget`      | type     | 模型可以拿到多少內容                               |
| `planSummary`        | function | 判斷舊的 Step 要不要變成摘要，以及哪些             |
| `SummaryPlan`        | type     | 要變成摘要的舊紀錄                                 |
| `buildSummaryInput`  | function | 建立產生摘要的請求                                 |
| `baseSystemPromptOf` | function | Agent 的系統提示，加上工具輸出的說明               |
| `PromptOverrides`    | type     | 選填的系統內建摘要提示詞與不可信任資料提示語覆寫   |

### 工具和政策

| 匯出                        | 類型     | 用途                                                                      |
| --------------------------- | -------- | ------------------------------------------------------------------------- |
| `ToolDescriptor`            | type     | 迴圈看到的工具                                                            |
| `ToolOutput`                | type     | 工具回傳的結果                                                            |
| `ValidationResult`          | type     | 檢查工具輸入的結果                                                        |
| `decidePolicy`              | function | 依工具和工具政策決定 `allow`、`ask` 或 `deny`                             |
| `needsApproval`             | function | 一次呼叫是否要等使用者決定                                                |
| `PolicyName`                | type     | `allow`、`ask`、`deny`                                                    |
| `PolicySettings`            | type     | 管理者的工具政策                                                          |
| `LOAD_SKILL_TOOL_ID`        | const    | 內建唯讀工具 `load_skill` 的 id                                           |
| `DESCRIBE_PORTAL_TOOL_ID`   | const    | 內建唯讀工具 `describe_portal` 的 id                                      |
| `describePortalDescriptor`  | function | `describe_portal` 的 `ToolDescriptor`                                     |
| `READ_CURRENT_PAGE_TOOL_ID` | const    | 內建唯讀工具 `read_current_page` 的 id                                    |
| `readCurrentPageDescriptor` | function | `read_current_page` 的 `ToolDescriptor`                                   |
| `loadSkillDescriptor`       | function | `load_skill` 的 `ToolDescriptor`                                          |
| `LOAD_TOOLS_TOOL_ID`        | const    | 內建唯讀工具 `load_tools` 的 id                                           |
| `loadToolsDescriptor`       | function | `load_tools` 的 `ToolDescriptor`                                          |
| `ToolLoadingOptions`        | type     | `AdvanceRunRequest` 的漸進式工具載入設定                                  |
| `ToolLoadingPartition`      | type     | 將提供工具分為常駐原生與隨需目錄兩組的結果                                |
| `partitionToolsForLoading`  | function | 將提供工具分為常駐原生與隨需目錄兩組的純函式                              |
| `RevealedToolsResult`       | type     | 從對話紀錄推導出的動態揭露工具與淘汰數量                                  |
| `resolveRevealedTools`      | function | 從對話紀錄推導動態揭露工具集合，套用數量與 schema token 預算雙重 LRU 上限 |
| `UPDATE_PLAN_TOOL_ID`       | const    | 內建工具 `update_plan` 的 id                                              |
| `updatePlanDescriptor`      | function | `update_plan` 的 `ToolDescriptor`                                         |

### 擴充

| 匯出                          | 類型      | 用途                                                                                                     |
| ----------------------------- | --------- | -------------------------------------------------------------------------------------------------------- |
| `AiChatHarnessExtensionPoint` | interface | 後端模組能加的東西：Agent、context provider、hook、模型、Skill                                           |
| `AgentDefinition`             | type      | 一個 Agent                                                                                               |
| `PlanningMode`                | type      | `required` 時，Run 的第一個 Step 只提供 `update_plan`                                                    |
| `Skill`                       | interface | 一組指示。名稱和說明放進內容，全文用 `load_skill` 讀取（可選填 `tools` 樣式綁定工具）                    |
| `SkillProvider`               | interface | 每次模型呼叫前與 `load_skill` 時查詢的動態 Skill 來源                                                    |
| `SKILL_PROVIDER_TIMEOUT_MS`   | const     | 每個 Step 等一個動態 skill provider 的時間                                                               |
| `resolveAgentSkills`          | function  | 從註冊的 Skill 算出 Agent 能用的 Skill                                                                   |
| `resolveStepSkills`           | function  | 合併靜態 Skill 與動態 `SkillProvider` 算出一個 Step 能用的 Skill                                         |
| `ContextProvider`             | interface | 每個 Step 加進內容的文字來源（單一 provider 上限 8,000 字元、單一 Step 合計上限 16,000 字元，逾時 5 秒） |
| `CONTEXT_PROVIDER_TIMEOUT_MS` | const     | 每個 Step 等一個 context provider 的時間（5,000 毫秒／5 秒）                                             |
| `ContextProviderRecord`       | type      | 一個 context provider 在一個 Step 的結果                                                                 |
| `ContextProviderStatus`       | type      | context provider 結果的狀態                                                                              |
| `planContextProvider`         | function  | 內建的 context provider `plan`：對話目前的計畫                                                           |
| `StepContext`                 | interface | hook、Skill、context provider 拿到的 Step 資料                                                           |
| `Hooks`                       | interface | 後端模組能用 `addHook` 註冊的 hook                                                                       |
| `HookName`                    | type      | hook 的名稱                                                                                              |
| `HookRegistry`                | type      | 依階段分組的 hook                                                                                        |
| `BeforeToolCallDecision`      | type      | `beforeToolCall` hook 的決定                                                                             |
| `ToolCall`                    | interface | hook 拿到的、已驗證的工具呼叫                                                                            |
| `ToolResult`                  | type      | `afterToolCall` hook 拿到和回傳的工具結果                                                                |
| `Extensions`                  | type      | 迴圈從後端模組讀到的註冊                                                                                 |
| `emptyExtensions`             | function  | 沒有任何註冊的 `Extensions`                                                                              |
| `ModelCallOutcome`            | type      | 模型呼叫怎麼結束：`ok`、`empty`、`failed`、`cancelled`、`timeout`、`truncated`                           |
| `ModelCallRecord`             | type      | 迴圈量測的一次模型呼叫                                                                                   |
| `ToolLoadingRecord`           | type      | 啟用漸進式工具載入時附在 `ModelCallRecord` 的量測欄位                                                    |
| `ToolCallRecord`              | type      | 寫進紀錄的一筆工具結果的量測                                                                             |

### JSON 型別

| 匯出            | 類型 | 用途          |
| --------------- | ---- | ------------- |
| `JsonValue`     | type | 任何 JSON 值  |
| `JsonObject`    | type | JSON 物件     |
| `JsonArray`     | type | JSON 陣列     |
| `JsonPrimitive` | type | JSON 的基本值 |

### 範例

```ts
import {
  decidePolicy,
  type ToolDescriptor,
} from '@kwkevinchan/ai-chat-harness';

const tool: ToolDescriptor = {
  id: 'catalog:get-entity',
  description: 'Reads one entity.',
  inputSchema: { type: 'object', properties: {} },
  schemaHash: 'h',
  readOnly: true,
};

// 'ask'：工具政策要求詢問。
const policy = decidePolicy(tool, { byTool: { 'catalog:get-entity': 'ask' } });
```

## `@kwkevinchan/ai-chat-harness/testing`

測試用的假物件。用來測自己的 `ItemLog`、`ToolGateway` 或 hook。

| 匯出                    | 類型     | 用途                                      |
| ----------------------- | -------- | ----------------------------------------- |
| `FakeClock`             | class    | 測試說了才前進的時鐘                      |
| `FakeRunControl`        | class    | 測試用的 `RunControl`                     |
| `FakeToolGateway`       | class    | 測試用的 `ToolGateway`                    |
| `FakeTool`              | type     | 假工具閘道的一個工具                      |
| `InMemoryItemLog`       | class    | 存在記憶體的 `ItemLog`                    |
| `itemLogContract`       | function | 每個 `ItemLog` 都要通過的測試             |
| `ItemLogSession`        | type     | 紀錄可以寫入的對話，加上一個 Run 的 fence |
| `ItemLogSubject`        | type     | `itemLogContract` 需要的實作              |
| `ScriptedModel`         | class    | 照腳本回答的模型：第 n 次呼叫得到第 n 步  |
| `ScriptedStep`          | type     | 模型在一次呼叫做的事                      |
| `SequentialIdGenerator` | class    | 產生 `prefix-1`、`prefix-2`… 的 id        |
| `say`                   | const    | 文字片段                                  |
| `think`                 | const    | 推理片段                                  |
| `callTool`              | const    | 工具呼叫片段                              |
| `usedTokens`            | const    | 帶 token 用量的片段                       |
| `waitForAbort`          | const    | 等到 signal 中止才結束的一步              |

```ts
import { FakeClock } from '@kwkevinchan/ai-chat-harness/testing';

const clock = new FakeClock();
```

## `@kwkevinchan/backstage-plugin-ai-chat-common`

前端和後端共用的型別、權限、常數和函式。從別的程式呼叫 HTTP API 時，用這裡的請求和回應型別。

### 權限

| 匯出                          | 類型  | 用途                                  |
| ----------------------------- | ----- | ------------------------------------- |
| `aiChatSessionReadPermission` | const | `ai-chat.session.read`：能不能讀對話  |
| `aiChatRunCancelPermission`   | const | `ai-chat.run.cancel`：能不能停止 Run  |
| `aiChatToolsetUsePermission`  | const | `ai-chat.toolset.use`：能不能用工具集 |

### HTTP 的路徑、請求和回應

| 匯出                         | 類型      | 用途                                                                      |
| ---------------------------- | --------- | ------------------------------------------------------------------------- |
| `chatPaths`                  | const     | 路由的路徑，相對於 `/api/ai-chat`                                         |
| `CreateChatSessionRequest`   | interface | `POST /sessions` 的本文                                                   |
| `StartAsyncTaskRequest`      | interface | `POST /sessions/{id}/async-tasks` 的本文                                  |
| `StartAsyncTaskResponse`     | interface | 直接開始的回應                                                            |
| `ChatDirectStart`            | interface | `GET /input-config` 上的一個直接開始按鈕                                  |
| `UpdateChatSessionRequest`   | interface | `PATCH /sessions/{id}` 的本文                                             |
| `SendChatMessageRequest`     | interface | `POST /sessions/{id}/runs` 的本文                                         |
| `InsertChatMessageRequest`   | interface | `POST /sessions/{id}/runs/{runId}/messages` 的本文                        |
| `QueueChatMessageRequest`    | interface | `POST /sessions/{id}/queue` 的本文                                        |
| `UpdateQueuedMessageRequest` | interface | `PATCH /sessions/{id}/queue/{queuedId}` 的本文                            |
| `ReorderQueueRequest`        | interface | `PUT /sessions/{id}/queue/order` 的本文                                   |
| `InsertQueuedMessageRequest` | interface | `POST /sessions/{id}/queue/{queuedId}/insert` 的本文                      |
| `PortalSummary`              | type      | 入口網站有什麼；送出和插入訊息本文的選填 `portal`                         |
| `PortalPlugin`               | type      | `PortalSummary` 裡的一個外掛                                              |
| `PortalPage`                 | type      | `PortalSummary` 裡的一個頁面或實體分頁                                    |
| `DecideToolCallRequest`      | interface | `POST /sessions/{id}/tool-calls/{callId}/decision` 的本文                 |
| `ResumeChatRunRequest`       | interface | `POST /sessions/{id}/resume` 的本文                                       |
| `CreateChatShareRequest`     | interface | `POST /sessions/{id}/shares` 的本文。可省略的 `viaRef` 只用於檢查，不儲存 |
| `UpdateChatShareRequest`     | interface | `PATCH /sessions/{id}/shares/{shareId}` 的本文                            |
| `ChatSessionList`            | interface | `GET /sessions` 的回應                                                    |
| `ChatSessionDetail`          | interface | `GET /sessions/{id}` 的回應                                               |
| `ChatSharedView`             | interface | 被分享的人讀對話時，`GET /sessions/{id}` 多出的欄位                       |
| `ChatToolList`               | interface | `GET /sessions/{id}/tools` 的回應                                         |
| `ChatToolsetList`            | interface | `GET /toolsets` 的回應                                                    |
| `ChatShareList`              | interface | `GET /sessions/{id}/shares` 的回應                                        |
| `ChatShareRecipient`         | interface | `GET /share-recipients` 的一位使用者或一個群組                            |
| `ChatShareRecipientList`     | interface | `GET /share-recipients` 的回應                                            |
| `ChatModelInputList`         | interface | `GET /sessions/{id}/runs/{runId}/model-inputs` 的回應                     |
| `ChatExpiredSessionList`     | interface | `GET /expired-sessions` 的回應                                            |
| `ChatExpiredSession`         | interface | `GET /expired-sessions/{id}` 的回應                                       |
| `ChatInputConfig`            | interface | `GET /input-config` 的回應                                                |
| `ChatQuickPrompt`            | interface | `ChatInputConfig.quickPrompts` 中的快捷提問卡片                           |
| `ChatQuickPromptTranslation` | interface | 快捷提問卡片在一種語言的文字                                              |
| `ChatModelInfo`              | interface | `ChatInputConfig.models` 中去敏的模型資訊                                 |
| `ChatAgentModels`            | interface | `ChatInputConfig.agentModels` 中每個 Agent 的預設與白名單模型             |
| `ChatReasoningEffort`        | type      | 推理模型的可調強度（`'low' \| 'medium' \| 'high'`）                       |
| `ChatDecisionResponse`       | interface | 核准路由不回串流時的 JSON 回應                                            |

### 對話、Run 和紀錄

| 匯出                        | 類型      | 用途                                                                            |
| --------------------------- | --------- | ------------------------------------------------------------------------------- |
| `ChatSession`               | interface | 一個對話                                                                        |
| `ChatExpiredSessionSummary` | interface | 清單裡的一個過期對話                                                            |
| `ChatRun`                   | interface | 一個 Run                                                                        |
| `ChatRunStatus`             | type      | Run 的狀態                                                                      |
| `ChatRunUsage`              | interface | Run 到目前用掉的量                                                              |
| `MODEL_END_REASON_MESSAGES` | const     | `model_<reason>` 以及留下文字的 `output_limit`、`content_filter` 的固定英文句子 |
| `ModelEndReasonMessageKey`  | type      | `MODEL_END_REASON_MESSAGES` 的一個鍵                                            |
| `modelEndReasonMessage`     | function  | 已儲存 `endReason` 的固定句子；不認識時是 `undefined`                           |
| `ChatItem`                  | type      | 紀錄的一筆                                                                      |
| `ChatItemKind`              | type      | 紀錄的種類                                                                      |
| `ChatItemBody`              | type      | 紀錄的內容                                                                      |
| `ChatDelivery`              | type      | 使用者訊息怎麼進入 Run：`direct`、`inserted`、`queued`                          |
| `ChatInsertState`           | type      | 模型是否讀過插入訊息：`read`、`pending`、`unread`                               |
| `ChatAttachment`            | interface | 訊息的一張圖片                                                                  |
| `ChatPageContext`           | interface | 使用者所在的頁面（輕量頁面卡或擷取到的可見大綱）                                |
| `ChatPageContextRoute`      | interface | 將 Backstage 路徑對應至頁面工具與查詢參數白名單的路由規則                       |
| `MatchedPageContextRoute`   | interface | 頁面路徑比對路由規則後的結果                                                    |
| `ChatReferenceInput`        | type      | 使用者附在訊息上的引用                                                          |
| `ChatMessageReference`      | type      | 訊息保存的引用                                                                  |
| `ChatReferencedEntity`      | interface | 後端讀到的被引用實體                                                            |
| `ChatPlan`                  | interface | Agent 的計畫                                                                    |
| `ChatPlanItemStatus`        | type      | 計畫一項的狀態                                                                  |
| `ChatQueue`                 | interface | 對話的佇列                                                                      |
| `ChatQueuedMessage`         | interface | 等 Run 結束才送的訊息                                                           |
| `ChatQueuePausedReason`     | type      | 佇列沒有自動送出下一則的原因                                                    |
| `ChatShare`                 | interface | 擁有者看到的一個分享。一定有 `audience`。                                       |
| `ChatShareAudience`         | type      | `subject` 或 `signed-in`                                                        |
| `ChatShareMode`             | type      | `snapshot` 或 `live`                                                            |
| `ChatStepModelInput`        | interface | 一個 Step 給模型的輸入                                                          |
| `ChatModelMessage`          | type      | 模型輸入的一則訊息                                                              |
| `ChatTool`                  | interface | 對話提供給模型的工具（放入隨需目錄時附帶選填 `onDemand`）                       |
| `ChatToolset`               | interface | 使用者可以在對話開關的工具集                                                    |
| `ChatToolResultStatus`      | type      | 工具結果的狀態                                                                  |
| `ChatToolDeniedReason`      | type      | 工具呼叫被拒的原因                                                              |
| `TOOL_RESULT_NOT_KNOWN`     | const     | 結果未知的呼叫，`tool-output-error` 的 `errorText`                              |
| `messageIdOfRun`            | function  | 一個 Run 在串流裡建立的 assistant 訊息 id                                       |

### 串流的資料 chunk

| 匯出               | 類型      | 用途                       |
| ------------------ | --------- | -------------------------- |
| `ChatDataParts`    | interface | 依名稱列出串流的資料 chunk |
| `ChatRunData`      | interface | `data-run` 的資料          |
| `ChatItemData`     | interface | `data-item` 的資料         |
| `ChatNoticeData`   | interface | `data-notice` 的資料       |
| `ChatQueueData`    | interface | `data-queue` 的資料        |
| `ChatInsertedData` | interface | `data-inserted` 的資料     |

### Signals

| 匯出                        | 類型      | 用途                                  |
| --------------------------- | --------- | ------------------------------------- |
| `AI_CHAT_SIGNAL_CHANNEL`    | const     | 後端通知擁有者對話變更的 Signals 頻道 |
| `SESSION_SIGNAL_ACTIVITIES` | const     | 頻道上的活動名稱                      |
| `SessionSignalActivity`     | type      | 一個活動名稱                          |
| `SessionActivitySignal`     | type      | 頻道上一則訊息的內容                  |
| `BACKGROUND_TASK_STATUSES`  | const     | 背景任務的狀態清單                    |
| `BackgroundTaskStatus`      | type      | 背景任務的狀態                        |
| `BackgroundTaskList`        | interface | `GET /background-tasks` 的回應        |
| `BackgroundTaskCounts`      | interface | 進行中和待處理的背景任務數            |
| `BackgroundTaskItem`        | type      | 清單中的一個計畫、委派或長任務        |
| `BackgroundTaskBase`        | interface | 每個背景任務都有的欄位                |

### 長任務

| 匯出                               | 類型     | 用途                                                                        |
| ---------------------------------- | -------- | --------------------------------------------------------------------------- |
| `AsyncTaskSnapshot`                | type     | 一個長任務，派出工具和 `GET /sessions/{id}/async-tasks/{taskId}` 回傳的形式 |
| `AsyncTaskStatus`                  | type     | 長任務的狀態                                                                |
| `ASYNC_TASK_STATUSES`              | const    | A2A 任務的狀態，加上 `unknown`                                              |
| `AsyncTaskProgress`                | type     | 任務的進度                                                                  |
| `AsyncTaskArtifact`                | type     | 任務產出的檔案或頁面                                                        |
| `ASYNC_TASK_CONTRACT_VERSION`      | const    | 長任務資料格式的版本                                                        |
| `ASYNC_TASK_KIND`                  | const    | `AsyncTaskSnapshot` 的 `kind`                                               |
| `ASYNC_TASK_POLL_INITIAL_MS`       | const    | 卡片第一次讀狀態前等待的時間                                                |
| `ASYNC_TASK_POLL_MAX_MS`           | const    | 卡片兩次讀狀態之間最長的等待                                                |
| `isAsyncTaskSnapshot`              | function | 值是不是 `AsyncTaskSnapshot`                                                |
| `isAsyncTaskStatus`                | function | 值是不是長任務的狀態                                                        |
| `isTerminalAsyncTaskStatus`        | function | 狀態是不是已結束                                                            |
| `publicAsyncTask`                  | function | 畫面或回應可以顯示的副本                                                    |
| `mintAsyncTaskGrant`               | function | 簽出一個授權                                                                |
| `verifyAsyncTaskGrant`             | function | 檢查一個授權                                                                |
| `asyncTaskGrantFingerprint`        | function | 授權的 SHA-256，64 個十六進位字元                                           |
| `AsyncTaskGrantClaims`             | type     | 綁進授權的 claims                                                           |
| `AsyncTaskGrantBinding`            | type     | worker 要求的 claims                                                        |
| `AsyncTaskGrantResult`             | type     | `verifyAsyncTaskGrant` 的結果                                               |
| `AsyncTaskGrantFailure`            | type     | `verifyAsyncTaskGrant` 拒絕的原因                                           |
| `ASYNC_TASK_GRANT_MAX_TTL_SECONDS` | const    | 授權最長的有效秒數                                                          |

### 檢查和上限

| 匯出                              | 類型     | 用途                                            |
| --------------------------------- | -------- | ----------------------------------------------- |
| `isEntityRef`                     | function | 文字是不是 catalog 格式的實體 ref               |
| `isHttpUrl`                       | function | 值是不是絕對的 `http:` 或 `https:` URL          |
| `isPagePath`                      | function | 文字是不是頁面路徑                              |
| `isReferenceUrl`                  | function | 文字能不能當文字片段的來源連結                  |
| `matchPageContextRoute`           | function | 比對頁面路徑與路由規則並套用查詢參數白名單      |
| `resolvePageContextRoutes`        | function | 合併管理員路由規則與內建 Catalog、TechDocs 規則 |
| `stripStackTrace`                 | function | 去掉看起來像 stack frame 的行                   |
| `BUILT_IN_PAGE_CONTEXT_ROUTES`    | const    | 內建 Catalog 與 TechDocs 頁面上下文路由規則     |
| `MAX_MESSAGE_LENGTH`              | const    | 一則訊息最多 8000 字元                          |
| `MAX_TITLE_LENGTH`                | const    | 對話標題最多 200 字元                           |
| `MAX_REFERENCES_PER_MESSAGE`      | const    | 一則訊息最多 5 個引用                           |
| `MAX_REFERENCE_TEXT_LENGTH`       | const    | 一個文字片段最多 4000 字元                      |
| `MAX_REFERENCE_TITLE_LENGTH`      | const    | 文字片段的標題最多 200 字元                     |
| `MAX_REFERENCE_URL_LENGTH`        | const    | 文字片段的連結最多 2000 字元                    |
| `MAX_PAGE_TITLE_LENGTH`           | const    | 擷取的頁面標題最多 300 字元                     |
| `MAX_PAGE_SNAPSHOT_LENGTH`        | const    | 擷取的頁面快照硬上限 8000 字元                  |
| `MAX_PAGE_LABEL_LENGTH`           | const    | `ChatPageContext.label` 最多 200 字元           |
| `MAX_PAGE_PARAMS`                 | const    | `ChatPageContext.params` 最多 20 個項目         |
| `MAX_PAGE_PARAM_KEY_LENGTH`       | const    | `ChatPageContext.params` 鍵名最多 64 字元       |
| `MAX_PAGE_PARAM_VALUE_LENGTH`     | const    | `ChatPageContext.params` 鍵值最多 300 字元      |
| `MAX_PAGE_ACTIONS`                | const    | `ChatPageContext.actions` 最多 20 個工具 ID     |
| `MAX_PAGE_ALERTS`                 | const    | `ChatPageContext.alerts` 最多 10 則可見警告     |
| `MAX_PAGE_ALERT_LENGTH`           | const    | `ChatPageContext.alerts` 單則最多 500 字元      |
| `MAX_PAGE_DIALOGS`                | const    | `ChatPageContext.dialogs` 最多 5 個可見對話框   |
| `MAX_PAGE_DIALOG_LENGTH`          | const    | `ChatPageContext.dialogs` 單個最多 800 字元     |
| `MAX_PAGE_ROUTE_QUERY_PARAMS`     | const    | 單條路由規則的白名單查詢參數最多 10 個          |
| `MAX_PORTAL_PLUGINS`              | const    | 最多 100 個外掛                                 |
| `MAX_PORTAL_PAGES`                | const    | 最多 100 個頁面                                 |
| `MAX_PORTAL_ENTITY_TABS`          | const    | 最多 50 個實體分頁                              |
| `MAX_PORTAL_NAME_LENGTH`          | const    | id 或標題最多 100 字元                          |
| `MAX_PORTAL_PATH_LENGTH`          | const    | 路徑最多 200 字元                               |
| `MAX_PORTAL_BYTES`                | const    | `describe_portal` 的回答最多 8 KB               |
| `DEFAULT_PAGE_SNAPSHOT_MAX_CHARS` | const    | 擷取的頁面快照預設上限 6000 字元                |

```ts
import {
  aiChatSessionReadPermission,
  chatPaths,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';

// 'ai-chat.session.read'
const permission = aiChatSessionReadPermission.name;
// '/sessions/s1'
const path = chatPaths.session('s1');
```

## `@kwkevinchan/backstage-plugin-ai-chat-node`

寫 AI Chat 後端模組用的擴充點和工具函式。

| 匯出                                 | 類型      | 用途                                                                                           |
| ------------------------------------ | --------- | ---------------------------------------------------------------------------------------------- |
| `aiChatHarnessExtensionPoint`        | const     | 後端模組用的擴充點                                                                             |
| `aiChatRunItemsExtensionPoint`       | const     | 唯讀的擴充點：讀一個 Run 的 Session Item                                                       |
| `AiChatRunItemsReader`               | interface | `readRunItems({ runId, userRef })`：該 Run 的 Item，沒有就回 `undefined`                       |
| `AiChatRunItems`                     | interface | `readRunItems` 回傳的 session id、run id 和 Item                                               |
| `aiChatConversationsExtensionPoint`  | const     | 延遲繫結擴充點：列出、讀取、續聊使用者自己的對話                                               |
| `AiChatConversationsExtensionPoint`  | interface | `getConversations()`：回傳延遲繫結的 `AiChatConversations`，`ai-chat-backend` 啟動後可用       |
| `AiChatConversations`                | interface | `listSessions`、`getSession`、`getAgent`、`start`、`get`、`follow`、`followQueued`、`cancel`   |
| `AiChatCaller`                       | interface | 使用者已驗證的 Backstage 憑證                                                                  |
| `AiChatRunPolicy`                    | interface | Run 不能做的事：`readOnly`、`longTasks`、`personalMemory`                                      |
| `AiChatRunSnapshot`                  | interface | Run 目前的狀態，不含 reasoning、工具輸入與工具輸出                                             |
| `AiChatStartResult`                  | type      | `started` 附快照，或排在進行中的 Run 後面（`queued`）                                          |
| `AiChatSessionSummary`               | interface | 呼叫者的一個 Session                                                                           |
| `AiChatSessionTranscript`            | interface | Session 的訊息，一次一頁                                                                       |
| `AiChatAgentSummary`                 | interface | 一個 Agent（設定檔或模組註冊的）                                                               |
| `aiChatModelsExtensionPoint`         | const     | 延遲繫結擴充點，讓後端模組於執行期存取 `ai-chat-backend` 納管的 LLM 與 embedding               |
| `AiChatModelsExtensionPoint`         | interface | `getModelsHandle()`：取得在 `ai-chat-backend` 啟動後自動連線的延遲 `AiChatModelsHandle`        |
| `AiChatModelsHandle`                 | interface | 執行期呼叫介面：`generateText(...)` 與 `getEmbeddingClient(embeddingId?)`                      |
| `AiChatGenerateTextInput`            | interface | `AiChatModelsHandle.generateText` 的輸入（`modelId?`、`system?`、`prompt`、`signal?`）         |
| `AiChatGenerateTextResult`           | interface | `AiChatModelsHandle.generateText` 回傳的文字結果                                               |
| `aiChatMcpCredentialsExtensionPoint` | const     | 讓後端模組註冊個人化 MCP 憑證供應者的擴充點                                                    |
| `AiChatMcpCredentialsExtensionPoint` | interface | `setCredentialsProvider(provider, options?)`：註冊每位使用者的 MCP 憑證供應者                  |
| `McpCredentialsProvider`             | type      | 依 `McpCredentialsContext`（`serverId`、`userRef`、`idpToken?`）解析個人化 MCP 憑證            |
| `McpCredentialsContext`              | interface | 傳給 `McpCredentialsProvider` 的上下文（`serverId`、`userRef`、`idpToken?`、`signal?`）        |
| `McpCredentialExtras`                | interface | 注入單次 MCP 伺服器呼叫的個人化 `headers` 與 `env` 覆寫                                        |
| `McpCredentialsProviderOptions`      | interface | 選項（`personalServers?`），指定採嚴格 Fail-Closed 個人模式的 MCP 伺服器                       |
| `aiChatTokenExchangeExtensionPoint`  | const     | 延遲繫結擴充點，讓後端模組使用 `aiChat.tokenExchange` 執行 RFC 8693 OAuth 2.0 權杖交換         |
| `AiChatTokenExchangeExtensionPoint`  | interface | `getTokenExchangeHandle()`：取得由 `ai-chat-backend` 繫結的延遲 `AiChatTokenExchangeHandle`    |
| `AiChatTokenExchangeHandle`          | interface | `exchange(request)`：以使用者的 IdP subject token 換取指定受眾的下游存取權杖                   |
| `AiChatTokenExchangeRequest`         | interface | `AiChatTokenExchangeHandle.exchange` 的輸入（`subjectToken`、`audience`、選填覆寫與 `signal`） |
| `AiChatTokenExchangeResult`          | interface | `AiChatTokenExchangeHandle.exchange` 回傳結果（`accessToken`、`expiresIn?`、`scope?`）         |
| `AiChatBackendExtensionPoint`        | type      | 擴充點的型別：harness 註冊、模型／embedding 供應者、自訂 fetch、外部執行環境                   |
| `AiChatModelProviders`               | interface | `addModelProvider`：註冊有名稱的模型供應者                                                     |
| `ModelProviderFactory`               | type      | 為 Vercel AI SDK 的 `streamText` 建立模型                                                      |
| `ModelProviderSettings`              | type      | 傳給模型供應者的設定（含選填 `auth` 與 `fetch`）                                               |
| `DEFAULT_MODEL_PROVIDER`             | const     | 沒寫 `provider` 時用的內建供應者 id                                                            |
| `AiChatModelFetch`                   | interface | `setModelFetch`：註冊選填的自訂 `fetch`，套用於 LLM、embedding 與 OAuth 2.0 權杖請求           |
| `AiChatEmbeddingProviders`           | interface | `addEmbeddingProvider`：註冊有名稱的 embedding 供應者                                          |
| `AiChatEmbeddingClient`              | interface | `getEmbeddingClient` 或自訂工廠回傳的 embedding 客戶端（`dimensions`、`embed(texts)`）         |
| `EmbeddingProviderFactory`           | type      | 為 `aiChat.embedding`／`aiChat.embeddings` 建立 AI SDK `EmbeddingModel` 或 embedding 客戶端    |
| `EmbeddingProviderSettings`          | type      | 傳給 embedding 供應者的設定（含 `dimensions`、選填 `auth` 與 `fetch`）                         |
| `ProviderAuthConfig`                 | type      | 供應商動態認證設定（目前為 `OAuth2ClientCredentialsAuthConfig`）                               |
| `OAuth2ClientCredentialsAuthConfig`  | interface | OAuth 2.0 `client_credentials` 取得存取權杖的設定                                              |
| `OAuth2ClientCredentialsOptions`     | interface | `createOAuth2ClientCredentialsFetch` 的執行期選項（`fetchImpl`、`timeoutMs`、`now`）           |
| `createOAuth2ClientCredentialsFetch` | function  | 建立具備快取、single-flight、提前刷新與 401 重試一次的 OAuth 2.0 `client_credentials` fetch    |
| `readProviderAuthConfig`             | function  | 從 Backstage `Config` 讀取並驗證 `auth`，同時檢查與 `apiKey` 的互斥限制                        |
| `AiChatAgentRuntimes`                | interface | `addAgentRuntime`：註冊外部執行環境                                                            |
| `AgentRuntime`                       | interface | 外部的 Agent 或工作流程執行環境                                                                |
| `AgentRuntimeCapabilities`           | type      | 外部執行環境宣告的能力，例如圖片、插入訊息                                                     |
| `AgentRuntimeTurnInput`              | type      | 一輪使用者訊息傳給 `runTurn` 的輸入                                                            |
| `ExternalRuntimeEvent`               | type      | `runTurn` 產生的事件                                                                           |
| `ExternalRuntimeAsyncTaskStatus`     | type      | 外部執行環境交出的長任務狀態                                                                   |
| `DEFAULT_AGENT_RUNTIME`              | const     | 沒寫 `runtime` 時用的內建執行環境：本機的 harness 迴圈                                         |
| `assertSafeExternalUrl`              | function  | 檢查對外的 URL 安全，擋下內部網路                                                              |
| `safeExternalFetch`                  | function  | 每一次重新導向都檢查的 `fetch`                                                                 |
| `createSafeExternalFetch`            | function  | 包裝成每一次重新導向都檢查的 `fetch`                                                           |
| `SafeExternalUrlOptions`             | type      | URL 檢查的選項                                                                                 |
| `SafeExternalFetchOptions`           | type      | `safeExternalFetch` 的選項                                                                     |
| `DnsLookupFn`                        | type      | `assertSafeExternalUrl` 用的 DNS 查詢函式                                                      |
| `isDelegatedRequest`                 | function  | 已驗證的使用者請求是否帶委派憑證（委派憑證不能改變任何資料）                                   |
| `isBlockedIpAddress`                 | function  | IP 位址是否屬於 loopback、私有、link-local 或保留的範圍                                        |
| `urlForLog`                          | function  | 寫日誌前去掉 URL 的帳號密碼、查詢參數和片段                                                    |
| `sanitizeErrorForLog`                | function  | 寫日誌前遮蔽錯誤裡的密鑰和 Bearer 權杖                                                         |

`AiChatConversations.start` 啟動的 Run 一律視為委派（不論用什麼憑證）：它不能核准任何呼叫，需要核准的呼叫會等使用者在聊天頁面決定，使用者開了長任務自動核准的 Session 也一樣。只能碰呼叫者自己的 Session；別人分享的 Session 和不存在的 Session 看起來一樣。Session 有進行中的 Run 時，訊息會排進佇列（`onBusy: 'reject'` 則拒絕），排隊的 Run 保留它的政策。`personalMemory: 'deny'` 時，context provider 看得到 `StepContext.personalMemory`，`onRunEnd` hook 看得到 `RunSummary.personalMemory`，記憶模組會略過這個 Run。執行政策由 AI Chat 自己的迴圈執行，外部 agent runtime 不受它限制。

下列 25 個匯出從 `@kwkevinchan/ai-chat-harness` 轉出，用途見 harness 的表：`AgentDefinition`、`AiChatHarnessExtensionPoint`、`BeforeToolCallDecision`、`ContextProvider`、`HookName`、`Hooks`、`Item`、`ModelChunk`、`ModelClient`、`ModelFailureReason`、`ModelFinishReason`、`ModelImage`、`ModelImageData`、`ModelInput`、`ModelMessage`、`ModelStreamOptions`、`ModelToolCall`、`PlanningMode`、`RunSummary`、`Skill`、`SkillProvider`、`StepContext`、`ToolCall`、`ToolDescriptor`、`ToolResult`。

若需使用靜態 `apiKey` 與內建 OAuth 2.0 `client_credentials` 以外的驗證方式（例如 mTLS、AWS SigV4、雲端 Managed Identity 或企業客製換票），請透過 `setModelFetch` 注入自訂 `fetch`（或在自訂 `addModelProvider`／`addEmbeddingProvider` 工廠內包裝 `fetch`）：

```ts
import { createBackendModule } from '@backstage/backend-plugin-api';
import { aiChatHarnessExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';

export const customAuthModule = createBackendModule({
  pluginId: 'ai-chat',
  moduleId: 'custom-model-auth',
  register(env) {
    env.registerInit({
      deps: { aiChat: aiChatHarnessExtensionPoint },
      async init({ aiChat }) {
        aiChat.setModelFetch(async (input, init) => {
          const headers = new Headers(init?.headers);
          headers.set('x-corp-signature', await signRequest(input, init));
          return fetch(input, { ...init, headers });
        });
      },
    });
  },
});
```

```ts
import { createBackendModule } from '@backstage/backend-plugin-api';
import { aiChatHarnessExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';

export const teamContextModule = createBackendModule({
  pluginId: 'ai-chat',
  moduleId: 'team-context',
  register(env) {
    env.registerInit({
      deps: { aiChat: aiChatHarnessExtensionPoint },
      async init({ aiChat }) {
        aiChat.addContextProvider({
          id: 'team',
          provide: () => 'The platform team owns this Backstage.',
        });
      },
    });
  },
});
```

## `@kwkevinchan/backstage-plugin-ai-chat-react`

給別的前端外掛用的元件和 API：打開側邊面板、加結果元件、加引用來源。

| 匯出                           | 類型      | 用途                                                                          |
| ------------------------------ | --------- | ----------------------------------------------------------------------------- |
| `AiChatLauncher`               | function  | 打開側邊面板的按鈕                                                            |
| `AiChatLauncherProps`          | interface | `AiChatLauncher` 的 props                                                     |
| `AiChatLaunchRequest`          | interface | 打開面板時帶的內容：提示、實體、引用                                          |
| `AiChatPanelApi`               | interface | 側邊面板的 API：打開、關閉、訂閱開關狀態                                      |
| `aiChatPanelApiRef`            | const     | 側邊面板的 API ref                                                            |
| `useAiChatPanel`               | function  | 打開、關閉側邊面板，讀它是否打開                                              |
| `PageContextContribution`      | interface | 掛載中的外掛頁面元件提供的結構化頁面上下文                                    |
| `PageContextProvider`          | type      | 靜態 `PageContextContribution` 或在需要時才評估的延遲回呼                     |
| `AiChatPageContextApi`         | interface | 選用的頁面上下文註冊 API，依最內層優先順序解析掛載中的提供者                  |
| `aiChatPageContextApiRef`      | const     | 頁面上下文註冊 API 的 ref                                                     |
| `useAiChatPageContext`         | function  | 在元件掛載期間註冊靜態或延遲頁面上下文，卸載時自動清除                        |
| `AiChatToolResult`             | interface | 一個 action 的結果元件（可設 `pinResultOutsideSteps` 讓視覺結果不被步驟收合） |
| `AiChatToolResultProps`        | interface | 結果元件拿到的一次呼叫                                                        |
| `AiChatToolResultStatus`       | type      | 結果元件看到的呼叫狀態                                                        |
| `AiChatToolResultsApi`         | interface | 依 action id 查結果元件（`getComponent`）與完整註冊（`getResult`）            |
| `aiChatToolResultsApiRef`      | const     | 結果元件 API 的 ref                                                           |
| `AiChatReferenceSource`        | interface | 引用的來源，例如文件頁面                                                      |
| `AiChatReferenceSourceProps`   | interface | 引用來源的元件拿到的 props                                                    |
| `AiChatReferenceSourcesApi`    | interface | 各外掛的引用來源，依註冊順序                                                  |
| `aiChatReferenceSourcesApiRef` | const     | 引用來源 API 的 ref                                                           |
| `AiChatSafeLink`               | function  | action 輸出裡的網址用的連結                                                   |
| `AiChatSafeLinkProps`          | interface | `AiChatSafeLink` 的 props                                                     |
| `AsyncTaskResult`              | function  | 顯示一個長任務，更新到它結束                                                  |
| `asyncTaskToolResults`         | function  | `aiChat.asyncTasks` 派出 action 的結果元件                                    |
| `AsyncTaskActions`             | interface | `AsyncTaskResult` 可選的重新登入動作                                          |
| `AsyncTaskActionsContext`      | const     | 帶這些動作的 context。預設隱藏按鈕                                            |
| `AsyncTaskActionsProvider`     | function  | 把 `AsyncTaskActions` 提供給結果卡片                                          |
| `useAsyncTaskActions`          | function  | 讀目前的 `AsyncTaskActions`                                                   |

```tsx
import { useAiChatPanel } from '@kwkevinchan/backstage-plugin-ai-chat-react';

export function AskButton() {
  const panel = useAiChatPanel();
  return (
    <button onClick={() => panel.open({ prompt: 'Why did the build fail?' })}>
      Ask
    </button>
  );
}
```

## `@kwkevinchan/backstage-plugin-ai-chat-react/alpha`

新前端系統用的 blueprint。另外 5 個匯出和主入口相同。

| 匯出                             | 類型      | 用途                                                   |
| -------------------------------- | --------- | ------------------------------------------------------ |
| `AiChatToolResultBlueprint`      | const     | 為一個 action 加結果元件                               |
| `AiChatReferenceSourceBlueprint` | const     | 在「加入引用」選單加一個來源                           |
| `asyncTaskToolResultBlueprints`  | function  | 每個派出 action 一個 blueprint，顯示 `AsyncTaskResult` |
| `aiChatReactTranslationRef`      | const     | 這個套件的句子，用來改文字或加語言                     |
| `AiChatToolResult`               | interface | 同主入口                                               |
| `AiChatToolResultProps`          | interface | 同主入口                                               |
| `AiChatToolResultStatus`         | type      | 同主入口                                               |
| `AiChatReferenceSource`          | interface | 同主入口                                               |
| `AiChatReferenceSourceProps`     | interface | 同主入口                                               |

```tsx
import type { AiChatToolResultProps } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { AiChatToolResultBlueprint } from '@kwkevinchan/backstage-plugin-ai-chat-react/alpha';

function CreateIssueResult(props: AiChatToolResultProps) {
  return <span>{props.status}</span>;
}

export const createIssueResult = AiChatToolResultBlueprint.make({
  name: 'create-issue',
  params: { actionId: 'github:create-issue', component: CreateIssueResult },
});
```

## `@kwkevinchan/backstage-plugin-ai-chat`

前端外掛：聊天頁面、側邊面板、實體頁的分頁。

| 匯出                                 | 類型      | 用途                                                                            |
| ------------------------------------ | --------- | ------------------------------------------------------------------------------- |
| `aiChatPlugin`                       | const     | 舊前端系統的外掛                                                                |
| `AiChatPage`                         | const     | 聊天頁面：對話清單、目前的對話和輸入框                                          |
| `AiChatPanel`                        | function  | 側邊面板                                                                        |
| `EntityAiChatContent`                | const     | 實體頁的分頁：列出綁定這個實體的對話                                            |
| `AiChatApi`                          | interface | 後端的用戶端 API                                                                |
| `aiChatApiRef`                       | const     | 後端用戶端的 API ref                                                            |
| `aiChatIdpTokenApiRef`               | const     | 應用綁到自己的 OIDC API 的 ref。方法：`getAccessToken`                          |
| `AiChatIdpTokenApi`                  | interface | 身份提供者 token 的來源。可省略，聊天沒有它也能啟動                             |
| `createAiChatToolResultsApi`         | function  | 用各外掛的結果元件建立結果元件 API（舊前端系統）                                |
| `createAiChatReferenceSourcesApi`    | function  | 建立「加入引用」選單的來源 API（舊前端系統）                                    |
| `ChatMemory`                         | interface | `/api/ai-chat/memories` 回傳的個人記憶紀錄                                      |
| `ChatMemoryKind`                     | type      | 個人記憶保存類型（`'short_term' \| 'long_term'`）                               |
| `ChatMemorySource`                   | type      | 個人記憶來源（`'stated' \| 'inferred'`）                                        |
| `CreateChatMemoryRequest`            | interface | 新增個人記憶的請求內容                                                          |
| `UpdateChatMemoryRequest`            | interface | 更新個人記憶的請求內容                                                          |
| `McpOAuthServerStatus`               | type      | MCP 伺服器的個人 OAuth 連線狀態                                                 |
| `McpOAuthServer`                     | interface | `GET /mcp/servers` 回傳的 OAuth MCP 伺服器項目                                  |
| `StartMcpOAuthRequest`               | interface | `POST /mcp/servers/{serverId}/oauth/start` 的請求內容                           |
| `StartMcpOAuthResponse`              | interface | `POST /mcp/servers/{serverId}/oauth/start` 的回應內容                           |
| `A2AOAuthTargetStatus`               | type      | A2A 目標的個人 OAuth 連線狀態（`connected`、`disconnected`、`reauth_required`） |
| `A2AOAuthTarget`                     | interface | `GET /a2a/targets` 回傳的 OAuth A2A 目標項目                                    |
| `StartA2AOAuthRequest`               | interface | `POST /a2a/targets/{targetId}/oauth/start` 的請求本文                           |
| `StartA2AOAuthResponse`              | interface | `POST /a2a/targets/{targetId}/oauth/start` 的回應內容                           |
| `ChatMemoryListResponse`             | interface | `GET /api/ai-chat/memories` 回傳的記憶清單與選填用量／整理能力欄位              |
| `ChatMemoryOrganizeSource`           | interface | 記憶整理預覽項目中的來源記憶快照                                                |
| `ChatMemoryOrganizePreviewChange`    | type      | 記憶整理預覽回傳的單筆合併、改寫或刪除建議                                      |
| `ChatMemoryOrganizePreview`          | interface | `POST /api/ai-chat/memories/organize/preview` 的預覽結果                        |
| `ChatMemoryOrganizeApplySource`      | interface | 套用記憶整理時送出的來源 `{ id, revision }` 參照                                |
| `ChatMemoryOrganizeApplyChange`      | type      | 送給 `POST /api/ai-chat/memories/organize/apply` 的單筆核准變更                 |
| `ApplyChatMemoryOrganizationRequest` | interface | `POST /api/ai-chat/memories/organize/apply` 的請求內容                          |
| `ApplyChatMemoryOrganizationResult`  | type      | 套用後的最新清單與用量，或 409 衝突結果（含 `conflictIndices`）                 |

```tsx
import { Route } from 'react-router-dom';
import { AiChatPage } from '@kwkevinchan/backstage-plugin-ai-chat';

const routes = <Route path="/ai-chat" element={<AiChatPage />} />;
```

## `@kwkevinchan/backstage-plugin-ai-chat/alpha`

| 匯出                   | 類型                        | 用途                           |
| ---------------------- | --------------------------- | ------------------------------ |
| `default`              | `OverridableFrontendPlugin` | 新前端系統的外掛               |
| `aiChatTranslationRef` | const                       | 對話的句子，用來改文字或加語言 |

外掛提供的 extension：`api:ai-chat`、`api:ai-chat/panel`、`api:ai-chat/reference-sources`、`api:ai-chat/tool-results`、`app-root-element:ai-chat/panel`、`entity-content:ai-chat/entity-ai-chat`、`page:ai-chat`。

```ts
import aiChatPlugin from '@kwkevinchan/backstage-plugin-ai-chat/alpha';

export const features = [aiChatPlugin];
```

## `@kwkevinchan/backstage-plugin-ai-chat-backend`

後端外掛、兩個內建模組和權限政策用的條件。

| 匯出                                     | 類型           | 用途                                                                                         |
| ---------------------------------------- | -------------- | -------------------------------------------------------------------------------------------- |
| `default`                                | BackendFeature | 後端外掛 `ai-chat`                                                                           |
| `aiChatNotificationsModule`              | BackendFeature | Run 以 `expired` 結束時，送 Backstage 通知給擁有者                                           |
| `aiChatSignalsModule`                    | BackendFeature | 安裝了 Signals 後端時，在頻道 `ai-chat` 發布對話的變更                                       |
| `aiChatSessionConditions`                | const          | `ai-chat.session.read` 的條件：`isSessionOwner`、`isSharedWith`、`isSharedWithSignedInUsers` |
| `createAiChatConditionalDecision`        | const          | 把 `ai-chat.session.read` 的條件包成 CONDITIONAL 回答                                        |
| `aiChatToolsetConditions`                | const          | `ai-chat.toolset.use` 的條件 `isToolset`                                                     |
| `createAiChatToolsetConditionalDecision` | const          | 把 `ai-chat.toolset.use` 的條件包成 CONDITIONAL 回答                                         |
| `SessionAccess`                          | type           | 條件看到的對話：擁有者和分享                                                                 |
| `SessionAccessQuery`                     | type           | 條件轉成的查詢片段                                                                           |
| `ToolsetAccess`                          | type           | 條件看到的工具集                                                                             |
| `ToolsetAccessQuery`                     | type           | 工具集條件轉成的查詢片段                                                                     |

條件的用法和完整的權限政策範例見[權限參考](reference/permissions.md#權限政策範例)。

```ts
const backend = createBackend();
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
```

## `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`

註冊外部執行環境 `a2a`。設了 `aiChat.a2a.targets` 時，也註冊 action `a2a:send-message` 和 `a2a:get-task`。

| 匯出                          | 類型           | 用途                                                                                                          |
| ----------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------- |
| `default`                     | BackendFeature | 後端模組 `ai-chat` / `a2a`                                                                                    |
| `aiChatA2AModule`             | BackendFeature | 同 `default`                                                                                                  |
| `A2A_RUNTIME_ID`              | const          | 執行環境的 id：`a2a`                                                                                          |
| `createA2AAgentRuntime`       | function       | 建立 A2A 的 `AgentRuntime`                                                                                    |
| `A2AAgentRuntimeDeps`         | type           | `createA2AAgentRuntime` 的選用依賴                                                                            |
| `parseA2ARuntimeOptions`      | function       | 解析並檢查 A2A 的 `runtimeOptions`                                                                            |
| `A2ARuntimeOptions`           | type           | 解析後的 `runtimeOptions`                                                                                     |
| `A2AAuthOptions`              | type           | A2A 端點的認證設定（`bearer`、`apiKey`、`oauth2-client-credentials`、`oauth2-token-exchange`、`oauth2-user`） |
| `A2ATokenExchangeAuthOptions` | type           | A2A 目標的 RFC 8693 權杖交換認證設定                                                                          |
| `A2AOAuthUserAuthOptions`     | type           | A2A 目標的個人 OAuth 2.1 Authorization Code + PKCE 認證設定                                                   |
| `A2AOAuthGlobalConfig`        | type           | 全域個人 A2A OAuth 設定（`encryptionKey`、`redirectUri`、`frontendReturnBaseUrl`）                            |
| `A2AAuthRequiredError`        | class          | 當 `oauth2-user` A2A 目標需要使用者互動授權時拋出的錯誤                                                       |
| `readA2ATargetsFromConfig`    | function       | 讀 `aiChat.a2a.targets.<id>`                                                                                  |
| `A2AActionTarget`             | type           | 一個允許的 A2A 目標                                                                                           |
| `registerA2AActions`          | function       | 註冊 `a2a:send-message`（寫入）、`a2a:get-task`（唯讀）與 `a2a:cancel-task`（寫入）                           |
| `RegisterA2AActionsDeps`      | type           | `registerA2AActions` 的依賴                                                                                   |
| `assertSafeA2AUrl`            | function       | 檢查 A2A 的 URL 安全                                                                                          |
| `SafeUrlOptions`              | type           | URL 檢查的選項                                                                                                |
| `DnsLookupFn`                 | type           | 從 `ai-chat-node` 轉出                                                                                        |

```ts
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a'));
```

## `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`

註冊外部執行環境 `workflow-webhook`：先同步等待結果，逾時後改成長任務。

| 匯出                           | 類型           | 用途                                              |
| ------------------------------ | -------------- | ------------------------------------------------- |
| `default`                      | BackendFeature | 後端模組 `ai-chat` / `workflow`                   |
| `aiChatWorkflowModule`         | BackendFeature | 同 `default`                                      |
| `WORKFLOW_WEBHOOK_RUNTIME_ID`  | const          | 執行環境的 id：`workflow-webhook`                 |
| `createWorkflowWebhookRuntime` | function       | 建立 workflow webhook 的 `AgentRuntime`           |
| `WorkflowWebhookRuntimeDeps`   | type           | `createWorkflowWebhookRuntime` 的選用依賴         |
| `parseWorkflowRuntimeOptions`  | function       | 解析並檢查 `workflow-webhook` 的 `runtimeOptions` |
| `WorkflowRuntimeOptions`       | type           | 解析後的 `runtimeOptions`                         |
| `WorkflowAuthOptions`          | type           | webhook 端點的固定認證設定                        |
| `assertSafeWorkflowUrl`        | function       | 檢查 webhook 的 URL 安全                          |
| `SafeUrlOptions`               | type           | URL 檢查的選項                                    |
| `DnsLookupFn`                  | type           | 從 `ai-chat-node` 轉出                            |

```ts
backend.add(
  import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow'),
);
```

## `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`

註冊外部執行環境 `dify`，呼叫 Dify Chat App 的 `/v1/chat-messages`。

| 匯出                      | 類型           | 用途                                            |
| ------------------------- | -------------- | ----------------------------------------------- |
| `default`                 | BackendFeature | 後端模組 `ai-chat` / `dify`                     |
| `aiChatDifyModule`        | BackendFeature | 同 `default`                                    |
| `DIFY_RUNTIME_ID`         | const          | 執行環境的 id：`dify`                           |
| `createDifyAgentRuntime`  | function       | 建立 Dify 的 `AgentRuntime`                     |
| `DifyAgentRuntimeDeps`    | type           | `createDifyAgentRuntime` 的選用依賴             |
| `parseDifyRuntimeOptions` | function       | 解析並檢查 `dify` 的 `runtimeOptions`           |
| `DifyRuntimeOptions`      | type           | 解析後的 `runtimeOptions`                       |
| `DifyResponseMode`        | type           | 送給 Dify 的回應模式：`streaming` 或 `blocking` |
| `assertSafeDifyUrl`       | function       | 檢查 Dify API 的 URL 安全                       |
| `SafeUrlOptions`          | type           | URL 檢查的選項                                  |
| `DnsLookupFn`             | type           | 從 `ai-chat-node` 轉出                          |

```ts
backend.add(
  import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify'),
);
```

## `@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation`

透過 `@temporalio/client` 在 `aiChatDelegationExtensionPoint` 上註冊 Temporal 委派工作流用戶端。

| 匯出                              | 類型           | 用途                                                     |
| --------------------------------- | -------------- | -------------------------------------------------------- |
| `default`                         | BackendFeature | 後端模組 `ai-chat` / `temporal-delegation`               |
| `aiChatTemporalDelegationModule`  | BackendFeature | 同 `default`                                             |
| `TemporalDelegationClient`        | class          | 以 Temporal 實作的 `DelegationWorkflowClient`            |
| `TemporalDelegationClientOptions` | interface      | `TemporalDelegationClient` 的建構選項                    |
| `TemporalDelegationConfig`        | interface      | 解析後的 `aiChat.delegation.temporal` 設定               |
| `TemporalClientLike`              | interface      | 供測試與注入使用的最小 Temporal 用戶端介面               |
| `readTemporalDelegationConfig`    | function       | 從 Backstage 設定讀取並驗證 `aiChat.delegation.temporal` |

```ts
backend.add(
  import(
    '@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation'
  ),
);
```

## HTTP 路由

路徑相對於 `/api/ai-chat`。每條路由的請求、回應和錯誤見 [HTTP API 參考](reference/http-api.md)。`yarn check:docs` 檢查下表和 `plugins/ai-chat-backend/src/schema/openapi.yaml` 一致。

| 方法     | 路徑                                                     | 用途                                                           |
| -------- | -------------------------------------------------------- | -------------------------------------------------------------- |
| `GET`    | `/sessions`                                              | 列出自己的對話                                                 |
| `POST`   | `/sessions`                                              | 建立對話                                                       |
| `GET`    | `/sessions/{id}`                                         | 讀對話的紀錄和還沒結束的 Run                                   |
| `PATCH`  | `/sessions/{id}`                                         | 改標題、釘選、封存或工具集                                     |
| `DELETE` | `/sessions/{id}`                                         | 刪除對話                                                       |
| `GET`    | `/sessions/{id}/tools`                                   | 列出對話提供給模型的工具                                       |
| `GET`    | `/sessions/{id}/async-tasks/{taskId}`                    | 讀一個長任務                                                   |
| `POST`   | `/sessions/{id}/async-tasks`                             | 從直接啟動表單派出一個長任務                                   |
| `POST`   | `/sessions/{id}/async-tasks/{taskId}/reauth`             | 為等待授權的任務重新登入                                       |
| `GET`    | `/background-tasks`                                      | 列出呼叫者在所有對話的背景任務                                 |
| `GET`    | `/share-recipients`                                      | 搜尋可以把對話分享給哪些使用者和群組                           |
| `GET`    | `/sessions/{id}/shares`                                  | 列出分享                                                       |
| `POST`   | `/sessions/{id}/shares`                                  | 建立分享                                                       |
| `PATCH`  | `/sessions/{id}/shares/{shareId}`                        | 修改分享                                                       |
| `DELETE` | `/sessions/{id}/shares/{shareId}`                        | 取消分享                                                       |
| `POST`   | `/sessions/{id}/fork`                                    | 複製對話                                                       |
| `GET`    | `/expired-sessions`                                      | 列出自己的過期對話                                             |
| `GET`    | `/expired-sessions/{id}`                                 | 讀一個過期對話                                                 |
| `POST`   | `/expired-sessions/{id}/fork`                            | 複製過期對話                                                   |
| `GET`    | `/toolsets`                                              | 列出能用的工具集                                               |
| `GET`    | `/input-config`                                          | 讀訊息可以帶什麼                                               |
| `POST`   | `/sessions/{id}/attachments`                             | 上傳圖片                                                       |
| `GET`    | `/sessions/{id}/attachments/{attachmentId}`              | 讀圖片                                                         |
| `DELETE` | `/sessions/{id}/attachments/{attachmentId}`              | 刪除還沒用的圖片                                               |
| `POST`   | `/sessions/{id}/runs`                                    | 送訊息，開始 Run，回傳串流                                     |
| `POST`   | `/sessions/{id}/runs/{runId}/messages`                   | 在執行中的 Run 插入訊息                                        |
| `GET`    | `/sessions/{id}/runs/{runId}/model-inputs`               | 讀每個 Step 給模型的輸入                                       |
| `POST`   | `/sessions/{id}/runs/{runId}/cancel`                     | 要求 Run 停止                                                  |
| `POST`   | `/sessions/{id}/runs/{runId}/retry`                      | 重試最後一輪 Run（保留已收集的工具結果）                       |
| `POST`   | `/sessions/{id}/tool-calls/{callId}/decision`            | 核准或拒絕工具呼叫                                             |
| `POST`   | `/sessions/{id}/resume`                                  | 繼續每個呼叫都有決定的 Run                                     |
| `GET`    | `/sessions/{id}/queue`                                   | 讀佇列                                                         |
| `POST`   | `/sessions/{id}/queue`                                   | 排入佇列                                                       |
| `PUT`    | `/sessions/{id}/queue/order`                             | 設定佇列順序                                                   |
| `POST`   | `/sessions/{id}/queue/resume`                            | 立刻送出暫停佇列的第一則                                       |
| `PATCH`  | `/sessions/{id}/queue/{queuedId}`                        | 修改佇列訊息                                                   |
| `DELETE` | `/sessions/{id}/queue/{queuedId}`                        | 移除佇列訊息                                                   |
| `POST`   | `/sessions/{id}/queue/{queuedId}/send-now`               | 中斷進行中的 Run 並送出這則佇列訊息                            |
| `POST`   | `/sessions/{id}/queue/{queuedId}/insert`                 | 把佇列訊息插入執行中的 Run                                     |
| `GET`    | `/sessions/{id}/stream`                                  | 跟隨進行中的 Run                                               |
| `POST`   | `/sessions/{id}/delegations/draft`                       | 在隔離上下文中起草委派執行計畫                                 |
| `GET`    | `/sessions/{id}/delegations/drafts`                      | 列出對話等待確認的委派草稿                                     |
| `POST`   | `/sessions/{id}/delegations/drafts/{draftId}/authorize`  | 為委派草稿啟動 OAuth 2.0 Authorization Code + PKCE 離線授權    |
| `GET`    | `/delegations/oauth/callback`                            | 完成 OAuth 2.0 PKCE 回呼、密封 refresh token 並啟動委派工作流  |
| `POST`   | `/sessions/{id}/delegations/drafts/{draftId}/confirm`    | 確認委派草稿並啟動外部委派工作流                               |
| `POST`   | `/sessions/{id}/delegations/drafts/{draftId}/reject`     | 取消等待確認的委派草稿                                         |
| `GET`    | `/sessions/{id}/delegations`                             | 列出對話的外部委派工作流清單                                   |
| `POST`   | `/sessions/{id}/delegations/{delegationId}/approve-step` | 核准或拒絕外部委派工作流中等待核准的步驟                       |
| `POST`   | `/sessions/{id}/delegations/{delegationId}/messages`     | 向進行中的外部委派工作流追加擁有者補充指示                     |
| `POST`   | `/sessions/{id}/delegations/{delegationId}/stop`         | 停止進行中或排隊中的外部委派工作流                             |
| `GET`    | `/mcp/servers`                                           | 列出啟用 OAuth 的 MCP 伺服器與呼叫者目前的連線狀態             |
| `POST`   | `/mcp/servers/{serverId}/oauth/start`                    | 為指定 MCP 伺服器啟動 OAuth 2.1 Authorization Code + PKCE 流程 |
| `GET`    | `/mcp/oauth/callback`                                    | 完成 MCP OAuth 2.1 回呼、加密保存權杖並導回前端頁面            |
| `DELETE` | `/mcp/servers/{serverId}/oauth`                          | 中斷呼叫者對指定 MCP 伺服器的連線並盡力撤銷權杖                |

### 選裝模組的路由

安裝 `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory` 時，會在 `/api/ai-chat` 下掛載以下僅限使用者憑證的路由（不包含在核心 OpenAPI 規格內），並註冊 `memory.list`、`memory.save`、`memory.update`、`memory.delete` 四個 Backstage Actions：

- `GET /api/ai-chat/memories`：列出呼叫者自己的個人記憶與用量資訊（`limit`、`longTermCount`、`longTermInjectedCount`、`pinnedCount`、`coreUsedChars`、`coreMaxChars`、`organizeEnabled`；僅限使用者憑證；拒絕服務身分）。
- `POST /api/ai-chat/memories`：為呼叫者新增一筆主動建立的個人記憶（`content`、選填 `kind`、選填 `pinned`；回 `201`；內容或 `kind`/`pinned` 組合無效回 `400`；達 `maxMemoriesPerUser` 上限回 `409`）。
- `PATCH /api/ai-chat/memories/:id`：更新呼叫者自己某筆記憶的 `content`、`kind` 與／或 `pinned`（回 `200`；空更新或內容／`pinned` 組合無效回 `400`；不存在或屬他人回 `404`）。
- `DELETE /api/ai-chat/memories/:id`：刪除呼叫者自己的一筆個人記憶（回 `204`；不存在或屬他人回 `404`）。
- `POST /api/ai-chat/memories/organize/preview`：以模型為呼叫者的個人記憶產生合併、改寫與刪除的建議清單，不改動資料庫（回 `200`；未啟用或模型失敗／輸出無效回 `503`）。
- `POST /api/ai-chat/memories/organize/apply`：於單一交易內核對內容 `revision` 並一次套用使用者核准的整理項目（回 `200` 並附最新完整清單與用量；格式無效回 `400`；來源有變動或不存在回 `409` 並附 `conflictIndices`；未啟用回 `503`）。

安裝 `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a` 且設定 `aiChat.a2a.oauth.encryptionKey` 時，會在 `/api/ai-chat` 下掛載以下 A2A OAuth 2.1 路由（定義於 `plugins/ai-chat-backend-module-a2a/src/schema/openapi.yaml`，不包含在核心 OpenAPI 規格內）：

- `GET /api/ai-chat/a2a/targets`：列出採 `oauth2-user` 的 A2A 目標與呼叫者的個人連線狀態（`connected`、`disconnected`、`reauth_required`）。
- `POST /api/ai-chat/a2a/targets/:targetId/oauth/start`：為單一使用者與 A2A 目標啟動 OAuth 2.1 Authorization Code + PKCE 授權流程（選填 `redirectAfter`、`externalTaskId`）。
- `GET /api/ai-chat/a2a/oauth/callback`：免 Backstage token 的 OAuth 回呼路由，原子消耗 `state`、要求發起流程的使用者的使用者 cookie、驗證 RFC 9207 `iss`、靜態加密保存權杖，並以 `?a2aAuthConnected=` 或 `?a2aAuthError=` 導回前端。
- `DELETE /api/ai-chat/a2a/targets/:targetId/oauth`：對指定目標盡力執行 RFC 7009 撤銷並刪除呼叫者儲存的權杖（`204`）。

## 權限和設定鍵

- 3 個權限和每個權限擋的路由，見[權限參考](reference/permissions.md)。
- 每個 `aiChat` 設定鍵，見[設定參考](reference/configuration.md)。

## 讓這篇保持正確

- 改了公開的匯出後，跑 `yarn build:api-reports` 更新 API report，再更新本頁的表和匯出數。
- 改了 `openapi.yaml` 的路由後，更新本頁的 HTTP 路由表和 [HTTP API 參考](reference/http-api.md)。
- `yarn check:docs` 檢查匯出數和路由表。
