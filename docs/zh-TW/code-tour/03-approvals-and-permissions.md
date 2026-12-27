[English](../../code-tour/03-approvals-and-permissions.md) | 繁體中文

# 03 — 核准和權限

- **涵蓋路徑**：
  - `packages/ai-chat-harness/src/domain/policy.ts`
  - `packages/ai-chat-harness/src/application/steps/callModel.ts`
  - `packages/ai-chat-harness/src/application/steps/classifyToolCall.ts`
  - `packages/ai-chat-harness/src/application/steps/executeTools.ts`
  - `plugins/ai-chat-backend/src/application/run/DecideApproval.ts`
  - `plugins/ai-chat-backend/src/application/run/resumeIfDecided.ts`
  - `plugins/ai-chat-backend/src/adapters/tools/toolGuard.ts`
  - `plugins/ai-chat-backend/src/application/AuditedToolGateway.ts`
  - `plugins/ai-chat-backend/src/adapters/backstage/PermissionAccessControl.ts`
  - `plugins/ai-chat-backend/src/application/ToolsetScope.ts`
- **對照 commit**：`0cd9dd1`
- **讀法等級**：核心流程

## 問題

模型要求呼叫一個會改東西的工具時，誰決定要不要問使用者？使用者按下允許之後，誰確認他可以這樣做？Backstage 的權限在哪一層檢查？

## 結論

三件事分在三個地方。工具政策是核心 `domain/` 的純函式 `decidePolicy`，模型提出呼叫時就算好，存在呼叫的紀錄上。核准是後端 `application/` 的 use case `DecideApproval`，只有擁有者能決定，決定寫成一筆 `approval` 紀錄。權限是 Backstage 權限框架的答案，後端透過 `AccessControl` 這個 port 問，實作在 `adapters/backstage/`。工具真正執行前，後端用當下的設定再檢查一次。

## 敘述

用 web MVC 對照：工具政策像 model 上的驗證規則，核准像一個需要擁有者身分的 controller 動作，權限像 Backstage 提供的授權 middleware。三者互不取代：權限決定使用者能用哪些工具集、能讀哪些對話、能不能停止 Run；權限不決定一個工具呼叫要不要核准。

等核准時，Run 的狀態是 `waiting_approval`，沒有任何後端持有它的租約，也沒有計時器。使用者在任何一台後端按下決定，那一台後端拿到租約就接著跑。

## 流程圖

![核准和權限](../images/code-tour-03-approvals-and-permissions.excalidraw.svg)

## 逐步解釋

1. **只把能用的工具給模型。**
   - **做什麼**：每個 Step 都重新算一次工具集：對話開著、Agent 列出、而且使用者有 `ai-chat.toolset.use`。政策是 `deny` 的工具不給模型。
   - **為什麼**：管理者改了權限政策，下一個 Step 就生效，不用等新的 Run。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/ToolsetScope.ts#ToolsetScope`
     - `plugins/ai-chat-backend/src/adapters/tools/toolGuard.ts#listWithToolsets`
2. **算出這個呼叫的工具政策。**
   - **做什麼**：`decidePolicy` 依序判斷：設定寫 `deny` 就是 `deny`；工具不是唯讀，或在 `egress` 工具集裡，就是 `ask`；其他工具照設定，沒設定就是 `allow`。結果存進 `tool_call` 紀錄的 `policy`。
   - **為什麼**：設定寫 `allow` 也不能讓一個會改東西的工具跳過核准。政策存在紀錄上，接手的後端不用重算。
   - **在哪裡**：
     - `packages/ai-chat-harness/src/domain/policy.ts#decidePolicy`
     - `packages/ai-chat-harness/src/application/steps/callModel.ts#callModel`
3. **不能執行的呼叫當場關掉。**
   - **做什麼**：工具不存在、輸入不符合 schema，結果是 `invalid`。政策是 `deny`，或超過工具呼叫上限，結果是 `denied`。這些結果和呼叫寫在同一次 append。
   - **為什麼**：這種呼叫不需要問使用者。一次寫入讓紀錄裡沒有「有呼叫但永遠不會有結果」的中間狀態。
   - **在哪裡**：`packages/ai-chat-harness/src/application/steps/classifyToolCall.ts#classifyToolCall`
4. **停下來等核准。**
   - **做什麼**：`needsApproval` 對 `policy` 是 `ask`、或不是唯讀的呼叫回傳 true。`decideNextAction` 找到沒有決定的這種呼叫，就回傳 `wait_approval`。`RunSupervisor` 把 Run 寫成 `waiting_approval`，清掉租約，釋放名額。
   - **為什麼**：同一個 Step 的呼叫要等全部有決定才執行，避免只跑了一半的寫入。
   - **在哪裡**：
     - `packages/ai-chat-harness/src/domain/policy.ts#needsApproval`
     - `packages/ai-chat-harness/src/domain/nextAction.ts#decideNextAction`
5. **使用者送出決定。**
   - **做什麼**：`POST /sessions/:id/tool-calls/:callId/decision` 進到 `DecideApproval`。它先確認呼叫者是擁有者，而且 `ai-chat.session.read` 允許；再確認這個呼叫要核准、沒有結果、Run 在 `waiting_approval`；最後寫稽核事件和一筆 `approval` 紀錄。
   - **為什麼**：被分享的人能讀對話，但不能核准。兩個請求同時決定同一個呼叫時，紀錄的唯一索引讓先寫入的決定成立。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/run/DecideApproval.ts#DecideApproval`
     - `plugins/ai-chat-backend/src/application/session/sessionRead.ts#assertOwnerCanRead`
6. **全部有決定之後接著跑。**
   - **做什麼**：`resumeIfDecided` 確認這個 Step 沒有還在等的呼叫，保留名額，再呼叫 `acquireLease`。拿到租約的請求啟動迴圈，它的回應就是 Run 的串流。
   - **為什麼**：任何後端都可能收到最後一個決定。`acquireLease` 是一個帶條件的 UPDATE，由資料庫決定誰拿到。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/run/resumeIfDecided.ts#resumeIfDecided`
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#acquireLease`
7. **執行前再檢查一次。**
   - **做什麼**：`executeTools` 對被拒絕的呼叫寫 `denied` 結果。不是唯讀的呼叫，先問一次 `heartbeat`，再寫 `tool_started`。`runGuardedExecute` 用當下的設定確認：工具還在、還是唯讀、輸入還符合 schema、政策沒變；接著扣寫入次數。
   - **為什麼**：從提出呼叫到核准，中間可能隔了很久。設定改了，舊的核准不能讓呼叫照舊執行。
   - **在哪裡**：
     - `packages/ai-chat-harness/src/application/steps/executeTools.ts#executeTools`
     - `plugins/ai-chat-backend/src/adapters/tools/toolGuard.ts#runGuardedExecute`
8. **記錄每次寫入。**
   - **做什麼**：`AuditedToolGateway` 在不是唯讀的工具執行前開一筆 `tool-call-invoke` 稽核事件，結束時記下成功或失敗。
   - **為什麼**：核准由 `DecideApproval` 記錄，執行由這裡記錄。兩筆事件合起來才知道誰允許、什麼時候跑了。
   - **在哪裡**：`plugins/ai-chat-backend/src/application/AuditedToolGateway.ts#AuditedToolGateway`
9. **權限的三個問題。**
   - **做什麼**：`AccessControl` 只有三個方法：能不能讀對話、能不能停止 Run、能用哪些工具集。`PermissionAccessControl` 用 Backstage 權限框架回答。DENY 連擁有者也拒絕；ALLOW 退回「擁有者或被分享的人」。
   - **為什麼**：管理者不該因為權限政策回 ALLOW 就讀到別人的對話。權限框架沒開時，答案和 `OwnerOrShareAccessControl` 一樣。
   - **在哪裡**：
     - `plugins/ai-chat-backend/src/application/ports/AccessControl.ts#AccessControl`
     - `plugins/ai-chat-backend/src/adapters/backstage/PermissionAccessControl.ts#PermissionAccessControl`
     - `plugins/ai-chat-backend/src/integration/__testUtils__/OwnerOrShareAccessControl.ts#OwnerOrShareAccessControl`

## 規則表

| 規則                                                      | 守住它的測試                                                                                                                                            |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deny` 永遠優先；不是唯讀或 `egress` 的工具一律 `ask`     | `packages/ai-chat-harness/src/domain/policy.test.ts`                                                                                                    |
| 同一個 Step 要等全部有決定才執行；被拒絕的呼叫不執行      | `packages/ai-chat-harness/src/application/approvalGate.model.test.ts`                                                                                   |
| 核准執行存下來的輸入，只執行一次，只有擁有者能決定        | `plugins/ai-chat-backend/src/integration/hostFlows.test.ts`                                                                                             |
| 兩個後端同時收到同一個決定，工具只執行一次                | `plugins/ai-chat-backend/src/integration/twoBackends.test.ts`                                                                                           |
| 執行前的再檢查：工具消失、不再唯讀、schema 改了、政策改了 | `plugins/ai-chat-backend/src/adapters/tools/toolGuard.test.ts`                                                                                          |
| 權限政策的 DENY、ALLOW、CONDITIONAL                       | `plugins/ai-chat-backend/src/adapters/backstage/PermissionAccessControl.test.ts`、`plugins/ai-chat-backend/src/integration/ownerReadPermission.test.ts` |
| 工具集權限每個 Step 都重新詢問                            | `plugins/ai-chat-backend/src/integration/toolsetAccess.test.ts`                                                                                         |
| 寫入次數上限跨後端計算                                    | `plugins/ai-chat-backend/src/integration/writeQuota.test.ts`                                                                                            |

## 延伸

- [權限參考](../reference/permissions.md)
- [安全參考](../reference/security.md)
- [02 — 一個 Run 的迴圈](02-run-loop.md)
- [06 — 長任務](06-async-tasks.md)
