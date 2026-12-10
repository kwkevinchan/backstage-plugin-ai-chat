[English](../../code-tour/01-map.md) | 繁體中文

# 01 — 程式地圖

- **涵蓋路徑**：
  - `packages/ai-chat-harness/src/`
  - `plugins/ai-chat-backend/src/`
  - `plugins/ai-chat/src/`
  - `plugins/ai-chat-node/src/`、`plugins/ai-chat-common/src/`、`plugins/ai-chat-react/src/`
  - `yarn.config.cjs`、`scripts/workspace-deps.cjs`
- **對照 commit**：`0cd9dd1`
- **讀法等級**：核心流程

## 問題

這個 repo 有哪些套件？每個套件裡面怎麼分層？依賴可以往哪個方向走？

## 結論

這個 repo 發佈 9 個套件。核心（`ai-chat-harness`）是 Agent 迴圈，不依賴任何 `@backstage/*` 套件。後端外掛把核心接上 Backstage、資料庫和 HTTP。前端外掛只透過 HTTP 和後端溝通，兩邊共用的型別放在 `ai-chat-common`。後端和核心用 clean architecture 分層：`domain/` 在最內圈，`application/` 在中間，`adapters/` 在最外圈。依賴只能往內走，`yarn constraints` 和 lint 規則會擋住反方向的 import。

## 敘述

用 web MVC 對照：`adapters/http/` 的路由和 controller 是 controller 層，`application/usecases/` 是 service 層，`adapters/persistence/` 的 `Knex*` 類別是 model 層。差別在於 service 層不直接用 Knex，它只認得 `application/ports/` 裡的介面。`createHost()` 在啟動時把實作接到這些介面上。

核心的迴圈不知道 Backstage 存在。它透過 port 讀寫紀錄、呼叫模型、執行工具。所以後端模組可以加 Agent 和 AgentRuntime，而不碰後端外掛本身。後端模組只依賴 `ai-chat-node`，`ai-chat-node` 再依賴核心。

前端也分成四層，但沒有 lint 規則守著，只靠慣例：`domain/` 是純函式，`application/` 是 React hook，`adapters/` 包住 HTTP 和 assistant-ui，`ui/` 是元件。其他前端外掛只依賴 `ai-chat-react`，用它打開對話面板。

## 流程圖

![套件和依賴方向](../images/code-tour-01-map.excalidraw.svg)

## 逐步解釋

1. **9 個發佈的套件。**
   - **做什麼**：核心 `@kwkevinchan/ai-chat-harness`；共用型別 `-common`；擴充點 `-node`；前端 `ai-chat`；給其他前端外掛用的 `-react`；後端 `-backend`；三個外部 AgentRuntime 模組 `-backend-module-a2a`、`-workflow`、`-dify`。
   - **為什麼**：Backstage 不讓前端外掛 import 後端外掛。兩邊都要的東西（API 型別、路由路徑、權限）只能放在第三個套件。
   - **在哪裡**：
     - `plugins/ai-chat-common/src/paths.ts#chatPaths`
     - `plugins/ai-chat-common/src/permissions.ts#aiChatSessionReadPermission`
     - `scripts/check-docs.mjs#PUBLIC_PACKAGES`
2. **核心的兩圈：`domain/` 和 `application/`。**
   - **做什麼**：`domain/` 放紀錄的型別和純規則，例如下一步怎麼決定、工具政策怎麼算。`application/` 放迴圈本身和它需要的 port。
   - **為什麼**：純規則可以不靠資料庫就測。迴圈只透過 port 碰外界，任何後端都能接著跑同一個 Run。
   - **在哪裡**：
     - `packages/ai-chat-harness/src/domain/nextAction.ts#decideNextAction`
     - `packages/ai-chat-harness/src/domain/policy.ts#decidePolicy`
     - `packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun`
     - `packages/ai-chat-harness/src/application/ports/ItemLog.ts#ItemLog`
3. **後端的三圈。**
   - **做什麼**：`domain/` 放對話、Run、分享的純規則。`application/` 放 use case、`RunSupervisor` 和後端自己的 port。`adapters/` 放 HTTP、Knex、Backstage 服務、MCP、S3 和模型的實作。
   - **為什麼**：use case 不 import `express`、`knex` 或任何 `@backstage/*` 套件，換掉資料庫或框架時只改 `adapters/`。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/usecases/SendMessage.ts#SendMessage`
     - `plugins/ai-chat-backend/src/application/ports/RunRepository.ts#RunRepository`
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#KnexRunRepository`
4. **組裝的地方。**
   - **做什麼**：`createHost()` 收下所有 port 的實作，建出迴圈、`RunSupervisor` 和每個 use case。`aiChatPlugin` 在 Backstage 啟動時讀設定、建 adapter，再呼叫 `createHost()`。
   - **為什麼**：只有這兩個地方知道全部的實作。整合測試用同一個 `createHost()`，換上假的 adapter。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/host.ts#createHost`
     - `plugins/ai-chat-backend/src/plugin.ts#aiChatPlugin`
5. **擴充點。**
   - **做什麼**：`aiChatHarnessExtensionPoint` 讓後端模組加 Agent、Skill、hook、context provider、模型供應者和 AgentRuntime。
   - **為什麼**：模組不 import 後端外掛，所以後端外掛改內部結構時，模組不用跟著改。
   - **在哪裡**：
     - `plugins/ai-chat-node/src/extensionPoint.ts#aiChatHarnessExtensionPoint`
     - `plugins/ai-chat-backend/src/adapters/backstage/AiChatHarnessRegistry.ts#AiChatHarnessRegistry`
6. **前端的四層。**
   - **做什麼**：`ui/` 的元件用 `application/` 的 hook。hook 用 `adapters/` 的 HTTP 用戶端和 transport。`domain/` 把紀錄轉成畫面要的訊息，不 import 其他層。
   - **為什麼**：assistant-ui 只出現在 `adapters/assistantUi/` 和 `ui/`，換掉它時影響範圍有限。
   - **在哪裡**：
     - `plugins/ai-chat/src/domain/itemsToMessages.ts#itemsToMessages`
     - `plugins/ai-chat/src/application/useSessionChat.ts#useSessionChat`
     - `plugins/ai-chat/src/adapters/AiChatTransport.ts#AiChatTransport`
     - `plugins/ai-chat/src/adapters/AiChatClient.ts#AiChatClient`
7. **其他外掛打開對話的入口。**
   - **做什麼**：`ai-chat-react` 提供 `aiChatPanelApiRef` 和 `AiChatLauncher`。別的前端外掛只依賴這個套件。
   - **為什麼**：別的外掛不必依賴整個前端外掛和 assistant-ui，就能從自己的頁面打開對話。
   - **在哪裡**：
     - `plugins/ai-chat-react/src/api.ts#aiChatPanelApiRef`
     - `plugins/ai-chat-react/src/ui/AiChatLauncher.tsx#AiChatLauncher`
8. **誰檢查依賴方向。**
   - **做什麼**：`yarn constraints` 讀 `yarn.config.cjs`，檢查套件之間的依賴。兩份 `.eslintrc.js` 檢查 `domain/` 和 `application/` 的 import。
   - **為什麼**：方向一旦反過來，核心就會被 Backstage 綁住。規則寫成檢查，就不靠審查的人記得。
   - **在哪裡**：
     - `scripts/workspace-deps.cjs#workspaceDependencyError`
     - `packages/ai-chat-harness/.eslintrc.js`
     - `plugins/ai-chat-backend/.eslintrc.js`

## 規則表

| 規則                                                                         | 守住它的測試                                                                                     |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 前端套件不依賴後端套件或只能在 Node 跑的套件，反過來也一樣                   | `scripts/workspace-deps.test.mjs`                                                                |
| 核心的 `domain/` 不 import `application/`，兩圈都不碰檔案系統、網路和 `eval` | `packages/ai-chat-harness/src/lintRules.test.ts`                                                 |
| 後端的 `domain/`、`application/` 不 import `@backstage/*`、`express`、`knex` | `plugins/ai-chat-backend/src/lintRules.test.ts`                                                  |
| 後端模組不 import 後端外掛或核心                                             | `plugins/ai-chat-backend-module-example/src/imports.test.ts`                                     |
| `ai-chat-react` 只依賴 `ai-chat-common`，不依賴 assistant-ui                 | `plugins/ai-chat-react/src/packageBoundary.test.ts`                                              |
| assistant-ui 只在 `adapters/assistantUi/` 和 `ui/` 出現                      | `plugins/ai-chat/src/assistantUiImports.test.ts`                                                 |
| OpenAPI 規格和路由一一對應                                                   | `plugins/ai-chat-backend/src/schema/openapi.test.ts`                                             |

## 延伸

- [名詞表](../glossary.md)
- [套件分層圖](../architecture.md)
- [一則訊息怎麼跑](../how-it-works.md)
- [02 — 一個 Run 的迴圈](02-run-loop.md)
- [07 — 外部 runtime 模組](07-modules.md)
- [11 — 測試和 CI](11-tests-and-ci.md)
