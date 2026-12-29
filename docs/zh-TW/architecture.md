[English](../architecture.md) | 繁體中文

# 架構說明

Backstage AI Chat 有十四個公開套件。裡面有實質規則的套件，都用同樣幾層：`domain`、`application`、`adapters`，啟動時用普通函式接起來。依賴只往內走。軟體做什麼，請看[行為規格](spec.md)。

## 套件

![公開套件與依賴關係](images/package-map.excalidraw.svg)

- 前端和後端只共用型別、路徑和權限（`ai-chat-common`），彼此用 HTTP 和 SSE 溝通。
- 後端模組依賴 `ai-chat-node`，不依賴後端外掛或 harness。
- `ai-chat-harness` 不依賴任何 Backstage 套件。
- 其他前端外掛依賴 `ai-chat-react`，不依賴 `ai-chat`。
- `yarn constraints` 會檢查這些方向。

## 分層

![分層與依賴方向](images/architecture-layers.excalidraw.svg)

| 層            | 放什麼                                                          | 可以依賴                |
| ------------- | --------------------------------------------------------------- | ----------------------- |
| `domain`      | 型別和純規則，沒有 I/O                                          | `domain`                |
| `application` | use case、它需要的 port，以及前端的 hook                        | `domain`、`application` |
| `adapters`    | HTTP、資料庫、Backstage 服務、模型、MCP、物件儲存、assistant-ui | `application`、`domain` |
| 組裝          | 讀設定、建立 adapter，再交給 use case                           | 同一個套件的每一層      |

和 web MVC 對照：`adapters/http` 是 controller 層，`application` 是 service 層，`adapters/persistence` 是 model 層。差別是 use case 只認得 port，不認得 Knex 和 Express。

有分層的套件都照這些規則：

- 一個檔案一個職責。共用同一份狀態的狀態機留在同一個檔案，長一點也不拆。
- 一條規則或一個常數只放一個地方，其他檔案從那裡 import。
- 新的 interface 要有真正的邊界：通往外部的 port，或由別的套件實作的契約。不用 DI 容器、command bus，也不加一層 mapper。
- 公開匯出都經過套件的 `index.ts`（和 `alpha.tsx`）。後面的檔案可以搬動。

ESLint（`import/no-restricted-paths`）檢查 `domain` 和 `application` 的方向。harness 和後端的這兩個資料夾都禁止 import 框架（`@backstage/*`、`express`、`knex`）與使用 `fetch`。至於 Node.js 內建模組，後端在 `domain` 和 `application` 一律禁止所有內建模組；harness 在 `domain` 禁止所有內建模組，在 `application` 則禁止執行、檔案系統與網路相關模組（`fs`、`child_process`、`vm`、`worker_threads`、`cluster`、`module`、`net`、`http`、`https`、`dgram`）。

## 主要流程

![從送出訊息到回覆完成，包含核准](images/architecture-message-flow.excalidraw.svg)

1. 路由認出使用者，把請求交給 use case。
2. use case 檢查擁有者、保留執行位置、準備內容、建立 Run，並存下訊息。
3. supervisor 在背景執行 harness 的迴圈。HTTP 回應只是事件的其中一個讀者。
4. 每一輪都讀紀錄，再決定下一步：呼叫模型、執行工具、等核准，或結束。
5. 遇到需要核准的呼叫，這一輪就停。Run 放掉租約和執行位置。擁有者決定之後，任何一台後端都能重新開始迴圈。
6. Run 結束後，後端處理佇列、通知讀者，並在對話沒有標題時取名。

每一步的細節在[一則訊息怎麼跑完](how-it-works.md)。

## 各套件的資料夾

### `packages/ai-chat-harness`

Agent 的迴圈，不碰 Backstage，也沒有 I/O。

| 資料夾                         | 職責                                                               |
| ------------------------------ | ------------------------------------------------------------------ |
| `src/domain/`                  | 紀錄、下一步、工具策略、計畫、錯誤                                 |
| `src/domain/modelInput/`       | 把紀錄變成模型訊息：分段、頁面文字、工具結果、引用、裁切、固定文字 |
| `src/application/`             | `AdvanceRun`、事件、內建工具的 id                                  |
| `src/application/ports/`       | 迴圈需要外部提供的東西：紀錄、模型、工具、時鐘、擴充               |
| `src/application/steps/`       | 一個 Step：提供哪些工具、讀模型串流、分類工具呼叫、執行單一呼叫    |
| `src/application/toolLoading/` | `load_tools`、工具目錄、已啟用的工具                               |
| `src/testing/`                 | 公開的測試替身，以及紀錄的契約測試                                 |

### `plugins/ai-chat-backend`

| 資料夾或檔案                       | 職責                                                                                                                   |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `src/plugin.ts`                    | 登記外掛和擴充點，依序呼叫接線函式                                                                                     |
| `src/host.ts`                      | `createHost()`：把 port、迴圈和 use case 接起來。測試用假的 adapter 呼叫它                                             |
| `src/wiring/`                      | 普通函式，建立模型、工具、委派、排程和 use case                                                                        |
| `src/config/`                      | 讀取並檢查 `aiChat.*`，一段設定一個檔案                                                                                |
| `src/domain/`                      | 對話、Run、佇列、分享、工具集、頁面的純規則。`delegation/` 和 `errors/` 各是一個資料夾                                 |
| `src/application/ports/`           | 通往資料庫、Backstage 和其他服務的介面                                                                                 |
| `src/application/run/`             | supervisor、開始與接續 Run、跟隨 Run、核准                                                                             |
| `src/application/delegation/`      | 委派的起草、授權、啟動、同步與操作                                                                                     |
| `src/application/externalRuntime/` | 外部 `AgentRuntime` 的 Run                                                                                             |
| `src/application/asyncTasks/`      | 長任務的啟動、讀取與重新登入                                                                                           |
| `src/application/<功能>/`          | `session`、`queue`、`share`、`attachments`、`page`、`models`                                                           |
| `src/adapters/http/`               | `routes/`、`schemas/`、`controllers/`、`presenters/`、SSE 輸出、錯誤對映                                               |
| `src/adapters/persistence/`        | Knex 實作，以及交易共用的步驟。migration 在套件的 `migrations/`                                                        |
| `src/adapters/<服務>/`             | `backstage`、`model`、`mcp`、`tools`、`skills`、`asyncTasks`、`tokenExchange`、`delegation`、`objectStorage`、`system` |
| `src/schema/openapi.yaml`          | HTTP 契約                                                                                                              |

`adapters/http` 和 `adapters/persistence` 互不 import。`adapters/` 可以從 `config/` import 設定型別與輔助函式（例如 `isMcpToolOffered`）；`config/` 不得反向 import `adapters/`。

### `plugins/ai-chat`

| 資料夾或檔案                     | 職責                                                                        |
| -------------------------------- | --------------------------------------------------------------------------- |
| `src/plugin.ts`、`src/alpha.tsx` | 舊前端系統和新前端系統的進入點                                              |
| `src/api/`                       | 外掛公開的 API 契約，也就是前端的 port                                      |
| `src/ui/`                        | 元件。只接 hook 和畫畫面，不放規則                                          |
| `src/application/`               | hook 和 store：一個對話的聊天、佇列、委派、分享、設定、草稿、記憶、頁面情境 |
| `src/domain/`                    | 純函式：紀錄轉訊息、對話狀態、工具呼叫的文字                                |
| `src/adapters/`                  | HTTP client、串流 transport、從 DOM 擷取頁面、圖表排版                      |
| `src/adapters/assistantUi/`      | 接上 assistant-ui。只有這個資料夾和 `ui/` 會 import 它                      |

前端的 `application` 可以 import `src/api/` 和 `src/routes.ts`，`domain` 和 `application` 都可以 import `src/translation.ts`。方向只有一個例外：聊天的 hook 自己建立串流 transport。

### 契約套件

| 套件                     | 職責                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------ |
| `plugins/ai-chat-common` | 依主題分檔的 HTTP 與串流型別（`src/types/`）、路徑、權限、頁面比對、長任務快照與授權 |
| `plugins/ai-chat-node`   | 擴充點、`AgentRuntime` 與 provider 契約、provider 驗證、外部網址檢查                 |
| `plugins/ai-chat-react`  | 面板 API、頁面 hook、結果元件與引用來源的型別、長任務卡片                            |

### 選用模組

| 套件                                                   | 結構                                                                                                                 |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `plugins/ai-chat-backend-module-memory`                | 有分層。`domain`：保存期限、信任邊界、整理。`application`：抽取、預覽、注入。`adapters`：資料庫、模型、HTTP、actions |
| `plugins/ai-chat-backend-module-knowledge`             | 有分層。`domain`：切塊、排序、草稿。`application`：同步。`adapters`：資料庫、embedding、actions                      |
| `plugins/ai-chat-backend-module-a2a`                   | 平放的檔案：runtime、actions，以及共用的 client                                                                      |
| `plugins/ai-chat-backend-module-dify`、`-workflow`     | 平放的檔案：一個 runtime 和它的設定                                                                                  |
| `plugins/ai-chat-backend-module-temporal-delegation`   | 平放的檔案：委派用的 Temporal client                                                                                 |
| `plugins/auth-backend-module-keycloak-bearer-provider` | 把 Keycloak access token 換成 Backstage 使用者 token                                                                 |
| `plugins/backend-module-action-scope-gateway`          | 檢查 Backstage actions 與 MCP actions 的 OAuth scope                                                                 |

小套件維持平放。有值得脫離外部單獨測試的規則時，才分層。

## 改東西從哪裡下手

| 要改的                           | 從這裡開始                                             |
| -------------------------------- | ------------------------------------------------------ |
| 不需要 I/O 的規則                | 該套件的 `domain`                                      |
| 使用者的新操作                   | `application` 的 use case，再加 `adapters/http` 的路由 |
| 換資料庫或服務                   | 在 `adapters` 寫一個 class，實作現有的 port            |
| 新的設定鍵                       | `src/config/`、`config.d.ts`、設定參考                 |
| 新的模型 provider 或外部執行環境 | 用 `ai-chat-node` 寫後端模組，不改後端外掛             |
| 新的畫面狀態                     | 計算放 `domain`，hook 放 `application`，畫面放 `ui`    |

## 致謝與設計參考

Backstage AI Chat 為獨立實作，在架構與設計方向上借鑒自以下開源專案與 SDK，感謝各專案的作者與維護者：

| 專案                      | 專案連結                                                                                                                                   | 借鑒的設計概念                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `backstage-assistants`    | [drewswiredin/backstage-assistants](https://github.com/drewswiredin/backstage-assistants)                                                  | Backstage 外掛整合模式、浮動側邊面板、頁面上下文，以及 Vercel AI SDK 搭配 `assistant-ui` 的方向                                    |
| `assistant-ui`            | [assistant-ui/assistant-ui](https://github.com/assistant-ui/assistant-ui)                                                                  | 無樣式對話 UI primitives、`useExternalStoreRuntime`、佇列／列表／附件 adapter 介面，以及 `MarkdownTextPrimitive` 搭配 `remark-gfm` |
| `Vercel AI SDK`           | [vercel/ai](https://github.com/vercel/ai)                                                                                                  | UI 訊息串流協定                                                                                                                    |
| `Codex`                   | [openai/codex](https://github.com/openai/codex)                                                                                            | 三層資料模型（對話、Run、紀錄項目）以及將核准視為與訊息同等級的輸入                                                                |
| `opencode`                | [anomalyco/opencode](https://github.com/anomalyco/opencode)                                                                                | 序號與重播、串流逐字片段不寫入資料庫、每一步從紀錄重建歷史，以及非唯讀工具執行前先寫入啟動紀錄                                     |
| `Goose`                   | [aaif-goose/goose](https://github.com/aaif-goose/goose)                                                                                    | 每一步從持久化狀態決定下一步的狀態機設計                                                                                           |
| `Pi`                      | [earendil-works/pi](https://github.com/earendil-works/pi)                                                                                  | 維持核心迴圈精簡，透過可插拔的 provider 掛載上下文                                                                                 |
| `OpenHands`               | [OpenHands/software-agent-sdk](https://github.com/OpenHands/software-agent-sdk)                                                            | 核准後掃描尚未有結果的已核准工具呼叫以恢復執行，並以 Run 租約保護                                                                  |
| `LangGraph`／`deepagents` | [langchain-ai/langgraph](https://github.com/langchain-ai/langgraph)、[langchain-ai/deepagents](https://github.com/langchain-ai/deepagents) | 將 Run 視為資料庫中的一等資源                                                                                                      |
| `LibreChat`／`agents`     | [danny-avila/LibreChat](https://github.com/danny-avila/LibreChat)、[LibreChat-AI/agents](https://github.com/LibreChat-AI/agents)           | 宿主應用與核心迴圈分離，生成作業不綁定用戶端連線、斷線後繼續執行                                                                   |
| `Claude Agent SDK`        | [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview)                                                                     | 權限判定順序（hooks、策略規則、核准）與唯讀工具平行執行                                                                            |

## 延伸閱讀

- [行為規格](spec.md)
- [公開介面契約](public-interfaces.md)
- [程式碼導覽](code-tour/README.md)
