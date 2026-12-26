[English](../../code-tour/11-tests-and-ci.md) | 繁體中文

# 11 — 測試和 CI

- **涵蓋路徑**：
  - `packages/ai-chat-harness/src/testing/`
  - `plugins/ai-chat-backend/src/__testUtils__/index.ts`
  - `plugins/ai-chat-backend/src/integration/`
  - `e2e-tests/`
  - `playwright.config.ts`
  - `scripts/fake-llm.mjs`
  - `.github/workflows/ci.yml`
- **對照 commit**：`0cd9dd1`
- **讀法等級**：核心流程

## 問題

改了一段程式，哪一層的測試會抓到問題？每個 PR 在 CI 上跑哪些檢查，各自在檢查什麼？

## 結論

測試分四層。核心的純規則用單元測試；核心的迴圈用 `@kwkevinchan/ai-chat-harness/testing` 的假模型、假工具和記憶體裡的紀錄測。後端的 adapter 在 SQLite 上測，CI 另外在 PostgreSQL 16 上跑一次。後端的整合測試用真的 `createHost()` 和假的外部服務，從路由一路測到資料庫。Smoke 用 Playwright 開真的開發用 app 和後端，模型換成照劇本回答的伺服器。CI 先判斷改了哪些檔案，只改文件的 PR 會略過建置、測試、PostgreSQL 和 Smoke。

## 敘述

用 web MVC 對照：核心和 `domain/` 的測試像 model 的單元測試，整合測試像接上測試資料庫的 request spec，Smoke 像瀏覽器的端對端測試。安全規則（擁有者、核准、錯誤不外洩）主要放在整合測試，因為它們跨好幾層。

Smoke 只用開發用後端裝的東西：後端外掛、範例模組和 `dev-actions`。三個外部 runtime 模組沒有裝在開發用後端，所以 Smoke 不測外部 runtime。

## 流程圖

![測試和 CI](../images/code-tour-11-tests-and-ci.excalidraw.svg)

## 逐步解釋

1. **核心的測試工具。**
   - **做什麼**：`ScriptedModel` 照劇本回答，`FakeToolGateway` 提供假工具，`InMemoryItemLog` 把紀錄放在記憶體，`FakeClock` 和 `FakeRunControl` 控制時間和租約。
   - **為什麼**：迴圈的每條規則都能在幾毫秒內測完，不需要資料庫或網路。這些工具也公開給寫模組的人用。
   - **在哪裡**：
     - `packages/ai-chat-harness/src/testing/ScriptedModel.ts#ScriptedModel`
     - `packages/ai-chat-harness/src/testing/InMemoryItemLog.ts#InMemoryItemLog`
     - `packages/ai-chat-harness/src/testing/fakes.ts#FakeRunControl`
2. **同一份契約測兩種實作。**
   - **做什麼**：`itemLogContract` 是一組測試。`InMemoryItemLog` 和 `KnexItemLog` 都跑它。
   - **為什麼**：核心的測試用記憶體版本。契約保證資料庫版本的行為一樣，核心的測試結果才算數。
   - **在哪裡**：`packages/ai-chat-harness/src/testing/itemLogContract.ts#itemLogContract`
3. **資料庫：SQLite 或 PostgreSQL。**
   - **做什麼**：`createDb` 預設用 SQLite。設了 `BACKSTAGE_TEST_DATABASE_POSTGRES16_CONNECTION_STRING` 時改用 PostgreSQL 16。`createMigratedDb` 跑完所有 migration。
   - **為什麼**：本機不用開資料庫就能測。鎖、`LISTEN` / `NOTIFY` 和同時寫入的行為只有 PostgreSQL 才準，所以 CI 另外跑一次。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/__testUtils__/index.ts#createDb`
     - `plugins/ai-chat-backend/src/__testUtils__/index.ts#createMigratedDb`
4. **後端的整合測試。**
   - **做什麼**：`createWorld` 用 `createHost()` 組出一個完整的後端，外部服務換成假的。`http.test.ts`、`streamRoutes.test.ts`、`sessionRoutes.test.ts`、`approvalRoutes.test.ts` 走過每個路由，用 AI SDK 的 parser 讀回串流。`twoBackends.test.ts` 讓兩個後端共用一個資料庫。
   - **為什麼**：一個規則常常跨好幾層。例如「錯誤原文不出現在回應裡」要從模型 adapter 一路測到 SSE。
   - **在哪裡**：`plugins/ai-chat-backend/src/integration/__testUtils__/index.ts#createWorld`
5. **規則寫成測試。**
   - **做什麼**：`lintRules.test.ts` 用 lint 設定檢查範例檔案。`packageBoundary.test.ts` 和 `assistantUiImports.test.ts` 檢查前端套件的依賴。`*.property.test.ts` 用隨機產生的輸入測遮蔽、SSRF 和可見範圍。
   - **為什麼**：lint 設定被改鬆時，測試會失敗。隨機輸入能找到手寫案例想不到的邊界。
   - **在哪裡**：
     - `packages/ai-chat-harness/src/lintRules.test.ts`
     - `plugins/ai-chat-backend/src/lintRules.test.ts`
     - `plugins/ai-chat/src/assistantUiImports.test.ts`
6. **Smoke。**
   - **做什麼**：`playwright.config.ts` 先啟動 `scripts/fake-llm.mjs`、開發用後端和 app，再跑 `e2e-tests/`。`scriptedReply` 依使用者訊息的開頭決定回覆，例如 `list` 呼叫唯讀工具，`restart` 呼叫要核准的工具。`SMOKE_APP` 選 `app` 或 `app-next`。
   - **為什麼**：不需要 API key，每次結果都一樣。兩個 app 分別是舊的和新的前端系統。
   - **在哪裡**：
     - `scripts/fake-llm.mjs#scriptedReply`
     - `e2e-tests/support.ts#snapshot`
7. **CI：判斷改了什麼。**
   - **做什麼**：`Detect changes` 比對 PR 的檔案。只改 `docs/`、README、`.changeset/`、`.claude/` 時，`docs_only` 是 true。只改前端、e2e、腳本或三個外部模組時，略過 PostgreSQL。只改單元測試、腳本（`scripts/fake-llm.mjs` 除外）或三個外部模組時，略過 Smoke。推到 `main` 一律全跑。
   - **為什麼**：文件的 PR 不需要等建置和瀏覽器測試。外部模組沒裝在開發用後端，Smoke 也測不到它們。
   - **在哪裡**：`.github/workflows/ci.yml`
8. **CI：各項檢查。**
   - **做什麼**：`Boundaries and secrets` 跑掃描器的自我測試，掃描追蹤的檔案、這個 PR 的提交和差異，再跑 gitleaks。`Verify (Backstage 1.56)` 依序跑 constraints、依賴方向、Backstage 版本、套件資料、changeset、設定 schema、Prettier、文件檢查、OpenAPI、型別、API report、lint、測試、建置，最後確認工作目錄沒有變動。`Backend tests (PostgreSQL 16)` 在 PostgreSQL 上跑後端外掛的測試。`Smoke` 對兩個 app 各分兩片跑。
   - **為什麼**：`docs_only` 是 true 時，`Verify` 只跑安裝、Prettier 和文件檢查三步，其他步驟略過。邊界掃描不看 `docs_only`，每個 PR 都跑。
   - **在哪裡**：
     - `scripts/check-boundaries.mjs`
     - `scripts/check-docs.mjs#checkDocs`

## 規則表

| 規則                                                         | 守住它的測試或檢查                                                                                                                                                                                                                                        |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 每個路由的狀態碼、串流內容、錯誤不外洩、使用者只讀自己的對話 | `plugins/ai-chat-backend/src/integration/http.test.ts`、`plugins/ai-chat-backend/src/integration/streamRoutes.test.ts`、`plugins/ai-chat-backend/src/integration/sessionRoutes.test.ts`、`plugins/ai-chat-backend/src/integration/approvalRoutes.test.ts` |
| 核准執行存下的輸入，只執行一次，只有擁有者能決定             | `plugins/ai-chat-backend/src/integration/hostFlows.test.ts`                                                                                                                                                                                               |
| 兩個後端共用一個資料庫                                       | `plugins/ai-chat-backend/src/integration/twoBackends.test.ts`                                                                                                                                                                                             |
| PostgreSQL 的同時寫入                                        | `plugins/ai-chat-backend/src/integration/postgresConcurrency.test.ts`                                                                                                                                                                                     |
| 讀取、核准、拒絕、重新載入、停止的畫面流程                   | `e2e-tests/chat.test.ts`                                                                                                                                                                                                                                  |
| 文件的雙語對應、連結、`路徑#符號` 和設定範例                 | `scripts/check-docs.test.mjs`、`yarn check:docs`                                                                                                                                                                                                          |
| 提交和檔案裡沒有本機路徑、私鑰和權杖                         | `scripts/check-boundaries.test.mjs`、`node scripts/check-boundaries.mjs --tracked`                                                                                                                                                                        |

## 延伸

- [貢獻指南](../../../CONTRIBUTING.md)
- [01 — 程式地圖](01-map.md)
- [02 — 一個 Run 的迴圈](02-run-loop.md)
- [07 — 外部 runtime 模組](07-modules.md)
