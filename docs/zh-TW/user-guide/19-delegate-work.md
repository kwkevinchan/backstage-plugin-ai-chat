[English](../../user-guide/19-delegate-work.md) | 繁體中文

# 19 — 把工作委派給程式代理

## 你要做的事

讓使用者確認一份執行計畫後，AI Chat 向能發行離線 refresh token 的 OIDC 提供者換一次票，把封存的票與一份 HMAC grant 交給 Temporal 上的 `delegationWorkflow`。這篇以 Keycloak 為提供者，並把子工作流程接到 `temporal-code-agent`。

沒有這種 OIDC 提供者的部署，不能從 AI Chat 使用 `temporal-code-agent`。本頁只說明 Keycloak。

**什麼時候用**

- 工作要在對話的 Run 結束之後繼續跑，而且由 `temporal-code-agent` 執行。
- 程式代理要以使用者的離線權杖呼叫 Backstage action，並由 action scope 閘道檢查 scope。

**什麼時候不要用**

- 你要直接派給其他 Temporal workflow 或 A2A。那仍走 [10 — 把長任務交給 Temporal 或 A2A](10-async-tasks.md)。頁 10 的權杖交換（`aiChat.tokenExchange`）也不是這條離線授權碼流程。
- 身分提供者不能發行 `offline_access` 的 refresh token。
- 你開啟了 Backstage 的 DCR 或 CIMD OIDC 端點，而且無法設定 `auth.omitIdentityTokenOwnershipClaim: false`。委派會保持未啟用。

DCR 或 CIMD（例如讓 IDE 登入 MCP Actions）可以和委派在同一個 Backstage 並用。在 `app-config.yaml` 設定 `auth.omitIdentityTokenOwnershipClaim: false`，再重新啟動後端。這樣互動登入的權杖會帶 `ent` claim，DCR／CIMD 權杖不會帶。AI Chat 把沒有 `ent` 的權杖視為委派權杖：可以讀取，不能變更資料或核准動作。代價是每個登入權杖都會列出使用者的群組，群組多的使用者權杖會變大。請檢查代理伺服器的標頭大小上限。

## 前提

- 你完成了 [01 — 安裝前後端與連接模型](01-install-and-connect.md)。
- Temporal 上已有 `temporal-code-agent` `v0.2.0` 以上版本，它註冊了 `delegationWorkflow`，並監聽與 AI Chat 相同的 task queue。更舊的版本沒有這個 workflow。
- 工作流程的 catalog 實體有寫 `spec.contract` 時，`@kwkevinchan/backstage-plugin-temporal-backend` 要是 `0.5.0` 以上版本。更舊的版本會拒絕這個實體。
- Keycloak 有一個機密用戶端，允許授權碼與 PKCE、`offline_access`，以及下面的 Backstage action scope。重新導向 URI 必須登記為 AI Chat 的 callback。AI Chat 和程式代理用同一個用戶端，因為 Keycloak 只讓發出 refresh token 的用戶端換新它。
- 這個用戶端有一個 **Audience** protocol mapper，**Included Client Audience** 填它自己的用戶端 ID。沒有這個 mapper 時，access token 的 `aud` 對不上，Keycloak bearer 提供者會拒絕它。
- realm 的 **Revoke Refresh Token** 是關閉的。父 workflow 與子 workflow 共用同一個離線 refresh token。
- 下列開關保持關閉：`auth.experimentalDynamicClientRegistration.enabled`、`auth.clientIdMetadataDocuments.enabled`、`auth.experimentalClientIdMetadataDocuments.enabled`。其中任一個為 true 時，後端會記錄委派將保持未啟用。

## 步驟

一次委派從確認計畫走到子工作流程：

![委派執行從 AI Chat 確認，經 Keycloak 離線授權、封存票券與 grant，進入 Temporal 的 delegationWorkflow，再走到子工作流程或 agent 步驟。](../images/user-guide-19-delegation.excalidraw.svg)

1. 安裝 Temporal 委派模組、Keycloak bearer 提供者，以及 action scope 閘道：

   ```ts
   backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
   backend.add(
     import(
       '@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation'
     ),
   );
   backend.add(import('@backstage/plugin-auth-backend'));
   backend.add(
     import(
       '@kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider'
     ),
   );
   backend.add(
     import(
       '@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway'
     ),
   );
   ```

   沒有 `DelegationWorkflowClient` 模組時，即使 `aiChat.delegation.enabled` 為 true，後端也只記錄委派將保持未啟用。

2. 開啟委派與離線授權。`offlineAuth.enabled` 必須是 true。`baseUrl` 加 `realm`，或改填 `authorizationUrl` 加 `tokenUrl`，兩者不要混用。`clientId`、`clientSecret` 與 `encryptionKey` 必填。不填 `redirectUri` 時，callback 是 `<backend.baseUrl>/api/ai-chat/delegations/oauth/callback`，所以要有 `backend.baseUrl`。

   `encryptionKey` 是 base64 或 base64url，解碼後必須是 32 bytes，而且必須與程式代理的 `TOKEN_EXCHANGE_KEY` 相同。AI Chat 用它把 `{ refreshToken }` 封成 compact direct JWE（A256GCM）。

3. 設定 `aiChat.delegation.grant.secret`。要讓協調器能核對擁有者，這一步不能省。沒有寫 `grant` 區塊時，後端仍可啟動，但啟動工作流程時不附上 grant。secret 對應協調器的 `ASYNC_TASK_GRANT_SECRET`。協調器用這組共用的 HMAC 核對擁有者。兩邊設成同一個值。

   若寫了 `grant` 區塊卻沒有 secret，或 secret 是空的、UTF-8 少於 32 bytes，後端在啟動時拋出錯誤並停止。

   ```yaml
   backend:
     baseUrl: https://backstage.example.com
   app:
     baseUrl: https://backstage.example.com
   aiChat:
     delegation:
       enabled: true
       offlineAuth:
         enabled: true
         baseUrl: https://keycloak.example.com
         realm: backstage
         clientId: ${DELEGATION_CLIENT_ID}
         clientSecret: ${DELEGATION_CLIENT_SECRET}
         encryptionKey: ${DELEGATION_ENCRYPTION_KEY}
       grant:
         secret: ${DELEGATION_GRANT_SECRET}
         audience: code-agent-worker
         action: temporal:start-workflow
       temporal:
         address: temporal.example.com:7233
         namespace: default
         taskQueue: code-agent
         workflowType: delegationWorkflow
         tls: false
   ```

4. 兩邊必須相同的值：

   | AI Chat                                       | 必須與這一側相同                                |
   | --------------------------------------------- | ----------------------------------------------- |
   | `aiChat.delegation.offlineAuth.encryptionKey` | 程式代理的 `TOKEN_EXCHANGE_KEY`                 |
   | `aiChat.delegation.offlineAuth.clientId`      | 程式代理的 `TOKEN_EXCHANGE_CLIENT_ID`           |
   | `aiChat.delegation.offlineAuth.clientSecret`  | 程式代理的 `TOKEN_EXCHANGE_CLIENT_SECRET`       |
   | `aiChat.delegation.grant.secret`              | 程式代理的 `ASYNC_TASK_GRANT_SECRET`            |
   | `aiChat.delegation.temporal.address`          | 程式代理使用的 Temporal frontend                |
   | `aiChat.delegation.temporal.namespace`        | 程式代理使用的 namespace                        |
   | `aiChat.delegation.temporal.taskQueue`        | 程式代理監聽的佇列                              |
   | `aiChat.delegation.temporal.workflowType`     | 程式代理註冊的 workflow 類型                    |
   | `aiChat.delegation.temporal.tls`              | 該 Temporal frontend 是否使用 TLS               |
   | `aiChat.delegation.temporal.apiKey`           | 該叢集要求 API key 時，程式代理使用的同一把 key |
   | `aiChat.delegation.grant.audience`            | grant 裡的 audience。程式代理要接受這一個宣告   |
   | `aiChat.delegation.grant.action`              | grant 裡的 action。程式代理要接受這一個宣告     |

   `readScopes` 與 `writeScopes` 必須是 Keycloak 願意發行、而且 action scope 閘道願意接受的 scope。

5. 註冊 Keycloak bearer 提供者。使用內建的 sign-in resolver。內建 resolver 會在 Backstage 使用者權杖上寫入 `delegated: true`，並複製 Keycloak JWT 的 `scope`。自訂 resolver 不會自動加上這兩個宣告。`audience` 和 `authorizedParties` 唯一的一項，都填 `offlineAuth.clientId` 那個用戶端 ID。這裡的 `audience` 是 Keycloak 的用戶端 ID，不是 `grant.audience`。

   ```yaml
   auth:
     providers:
       keycloak-bearer:
         issuer: https://keycloak.example.com/realms/backstage
         audience: ${DELEGATION_CLIENT_ID}
         authorizedParties:
           - ${DELEGATION_CLIENT_ID}
         signIn:
           resolvers:
             - resolver: preferredUsernameMatchingUserEntityName
   ```

   `issuer`、`audience`、`authorizedParties` 必填。`jwksUri` 不設時是 `${issuer}/protocol/openid-connect/certs`。

6. 安裝 action scope 閘道。預設 scope 與離線授權要求的 scope 一致。互動登入、權杖上沒有 `delegated: true` 的請求會直接通過。`enforceDelegatedScope` 設為 true 時，帶有 `delegated: true` 卻沒有 `scope` 的權杖會得到 HTTP 403。預設是 false：只記錄警告並放行。

   ```yaml
   actionScopeGateway:
     enabled: true
     enforceDelegatedScope: true
     scopes:
       read: backstage-actions:read
       write: backstage-actions:write
       destructive: backstage-actions:destructive
   ```

   預設的 `readScopes` 是 `openid`、`offline_access`、`backstage-actions:read`、`backstage-actions:deliver`。計畫含有寫入步驟時，才會再加上預設的 `writeScopes`：`backstage-actions:write`。MCP 的 `tools/call` 預設拒絕 `ai-chat:deliver-delegation-result`。

7. 若要讓起草時看得到某個 `TemporalWorkflow` 的標題、說明與 `execute` 的 input schema，把它的實體參照放進 `aiChat.delegation.workflows`。後端以使用者的身分讀取，並在給模型看之前拿掉 schema 裡的 `delegation` 屬性。使用者讀不到或被 `denyEntities` 擋下的實體不會出現。這份清單不限制計畫可以啟動哪些 workflow。要禁止某個實體，用 `denyEntities`。

8. 重新啟動後端。`aiChat.delegation.enabled` 與 `offlineAuth.enabled` 都是 true、DCR/CIMD 關閉（或 `auth.omitIdentityTokenOwnershipClaim` 為 `false`）、而且 Temporal 模組已註冊時，啟動記錄不應出現「delegation will remain inactive」。`draftTimeoutSeconds`（預設 20）要小於 `toolTimeoutSeconds`，否則後端會警告：慢的計畫起草會先被工具逾時停下。那則警告不是「保持未啟用」。

9. 在對話裡請模型把工作放到背景。模型呼叫 `propose_delegation`。使用者在確認卡上按 **Authorize & start**。這時會以彈出視窗開啟 Keycloak 一次。簽入完成後視窗關閉，對話原地更新。瀏覽器擋下彈出視窗時，改為整頁導向 Keycloak，完成後回到對話。擁有者的核對使用權杖的 `sub` 或 `preferred_username`，必須與委派的擁有者相同。若離線授權失敗（例如使用者拒絕授權或提供者回傳錯誤），callback 會帶上 `?delegationAuthError=<error>`（最多截斷為 64 字元）導回原頁，前端讀取 `delegationAuthError` 後會顯示 `Delegation authorization failed: <error>`。

10. 要讓委派卡片連到 Backstage 的 Temporal 頁面，把 `aiChat.delegation.workflowUiBaseUrl` 設成範本。連結文字會是 **View workflow**。沒有 run id 時，`/runs/{runId}` 這一段會省略。

    ```yaml
    aiChat:
      delegation:
        workflowUiBaseUrl: /temporal/namespaces/{namespace}/workflows/{workflowId}/runs/{runId}
    ```

11. 要追蹤委派而不逐一開啟對話時，按 **Background tasks**（見 [15 — 使用對話](15-use-chat.md)）。它列出等待 **Authorize & start** 的計畫、進行中的委派和等待核准的步驟，可以直接在那裡操作。

## 結果

- 委派預設關閉。它要同時滿足：`enabled` 為 true、`offlineAuth.enabled` 為 true、DCR/CIMD 關閉（或 `auth.omitIdentityTokenOwnershipClaim` 為 `false`）、已註冊 Temporal 委派模組。少一項時，後端啟動並記錄委派將保持未啟用，不會啟動委派 workflow。
- 確認卡顯示目標、工作區、步驟、`entityRef`、完成定義、允許的工具、寫入警告、`denyEntities`、預算與到期時間。agent 步驟顯示 `instructions`、`role`、`repo`、`baseBranch`、`verifyCommands`、`verifyCwd`、`publishPr`、`prTitle`。有 `publishPr` 的步驟會用自己的變更開 pull request 或 merge request。workflow 步驟顯示 `input` 的欄位，包含 `repo`、`baseBranch` 與 `spec`。超過 200 個字元的欄位收在 **Show full text** 裡。
- 起草預設只看使用者最新的一則訊息。工具輸出、推理、附件、頁面快照、參考資料，以及複製對話時帶過來的訊息，都不會進入起草。模型把 `includeConversation` 設為 true 時，起草才會看到較早的使用者與助理文字，由新到舊，最多 8000 個字元，放進 payload 時改為由舊到新。被截斷時會標 `conversationTruncated`。這種計畫的來源不是單一回合，一定要確認。委派執行本身看不到對話，只看 brief 與 `taskInstructions`。
- 新的計畫可以沿用同一位使用者先前委派留下的工作區。起草最多拿到 20 個，本對話的排在前面，附儲存庫和基底分支。帶對話的起草另外附目標和狀態。只看最新一則訊息的起草可以自動核准，所以不附這兩項，讓先前執行的文字不會進到起草。閒置超過 7 天、第一次使用超過 30 天，或最新一次委派以 `workspace_expired`、`workspace_destroyed`、`workspace_not_found` 結束的工作區不會列出。起草寫出的 `workspaceId` 只有在其中時才保留；其他值一律丟掉，執行改用本對話的工作區。聊天的模型可以用唯讀工具 `list_delegation_workspaces` 列出它們，讓使用者挑一個，在對話裡寫出選定的 `workspaceId`，再以 `includeConversation` 呼叫 `propose_delegation`。
- workflow 的輸入不合法時，可以再修正一次。兩次呼叫共用 `draftTimeoutSeconds`。仍然不合法，或模型回 `{missing:[...]}` 時，不會產生計畫。
- **agent 步驟的 sandbox 沒有 Git 憑證，agent 自己不推分支，也不開 pull request。** 帶 `publishPr: true` 的 `coder` 步驟（需要 `repo` 與 `baseBranch`），在步驟的驗證通過後由委派 workflow 開 pull request 或 merge request。`kind: workflow` 的步驟也能交付，由該 Catalog workflow 自己去開。agent 步驟的欄位有指示、角色（`researcher` 或 `coder`）、儲存庫、基底分支、驗證指令與其目錄、`publishPr`、`prTitle`。程式代理把帶 `publishPr` 的步驟當成子 `codeAgentWorkflow` 執行：它會跑 `verifyCommands` 並修正失敗的部分，可以暫停提問或等待寫入核准，用掉的 token、工具呼叫和時間不計入鏈的上限。起草時，開新的 pull request 用 `publishPr` 或清單裡合適的 `workflow`；修改既有分支或 pull request 用 `workflow`。所有 agent 步驟共用一個工作目錄，所以下列計畫會被拒絕（`DELEGATION_DRAFT_FORMAT_INVALID`）：agent 步驟的 `repo` 不只一個、帶 `publishPr` 的步驟前面有沒寫 `repo` 的 agent 步驟、超過一個步驟帶 `publishPr`、有 `repo` 的 agent 步驟寫了不同的 `baseBranch`、或其中第一個沒寫 `baseBranch`。
- 知識模組起草的文件不能透過委派開成 pull request。`knowledge.draft_org_doc` 的結果不會進入計畫起草，也沒有步驟會把那段文字變成委派的 pull request。見 [17 — 檢索目錄裡的知識](17-search-knowledge.md)。
- 委派面板顯示的是父 workflow 的 `delegationStatus`。父快照帶有 `waitingForApproval` 時，面板顯示步驟標題、實體、完成定義、到期時間，以及 **Approve step** / **Reject step**。workflow 步驟還會顯示送給 workflow 的 `input`（秘密已遮蔽）。agent 步驟會顯示步驟有設定的 `repo`、`baseBranch`、`publishPr`、`prTitle`，委派 worker 要有回報這些欄位才會顯示。agent 在你確認計畫之後才加的步驟（例如帶 `publishPr` 的步驟）會另外標示。核准與拒絕都是對父 workflow 的 Update。父 workflow 在執行中、自己沒有在等核准時，Temporal 委派模組最多查看五個尚未結束的子 workflow。其中有子 workflow 的 search attribute `ApprovalPending` 是 `true` 時，委派顯示 **Waiting for approval**，並顯示 workflow type 和通往子 workflow 的 **Review & approve** 連結；沒有設定 `aiChat.delegation.workflowUiBaseUrl` 時顯示子 workflow id。面板不提供這次等待的核准與拒絕按鈕，請到子 workflow 回覆。等待期間面板每五秒更新一次，回覆之後就會看到委派繼續。
- agent 在執行中自己加的 `workflow` 步驟或帶 `publishPr: true` 的步驟會等待核准。核准前先看標題、實體、完成定義，以及核准區塊裡的 `input` 或目標儲存庫。
- 兩個 agent 步驟相隔超過 24 小時時，程式代理可能已經清掉工作目錄。後面的步驟找不到前面步驟的檔案。
- 委派沒有再次登入。簽入一次只發生在確認時的離線授權碼重新導向。再次登入是長任務的 reauth，見 [10 — 把長任務交給 Temporal 或 A2A](10-async-tasks.md)。
- AI Chat 只在 refresh token 是離線權杖（JWT `typ: "Offline"`）時向身分提供者撤銷。`typ: "Refresh"` 的權杖永遠不撤銷，因為撤銷它可能讓使用者的瀏覽器登出。身分提供者發的是 opaque 離線權杖時，設定 `offlineAuth.revokeOpaqueTokens`，並在程式代理設定 `TOKEN_EXCHANGE_REVOKE_OPAQUE`。登入拿不到可確認的離線權杖時，後端記一筆警告、累加 `ai_chat.delegation.offline_auth_degraded`，委派照常啟動。要改成拒絕，設定 `offlineAuth.requireOfflineToken`：聊天畫面會顯示 `DELEGATION_OFFLINE_TOKEN_REQUIRED`，由管理員檢查身分提供者的 `offline_access` scope 與角色。
- 鏈的上限。`temporal-code-agent` 對每個值都有自己的上限，預設值和下表相同，兩邊以較小的為準。要調高，AI Chat 和程式代理都要改：

  | 上限                                               | 預設     | 說明                                                       |
  | -------------------------------------------------- | -------- | ---------------------------------------------------------- |
  | `upperBound.budget.maxTotalTokens`                 | `500000` | agent 步驟合計的 token                                     |
  | `upperBound.budget.maxToolCalls`                   | `40`     | agent 步驟合計的工具呼叫次數                               |
  | `upperBound.budget.maxWallClockSeconds`            | `7200`   | agent 步驟累計的執行時間，送出時為 `limits.maxExecutionMs` |
  | `defaults.approvalTimeoutSeconds`                  | `86400`  | 步驟等待核准的時間，送出時為 `limits.approvalTimeoutMs`    |
  | `upperBound.budget.maxSteps` 與 `maxStepsPerChain` | `10`     | 兩個都要調。步驟數超過程式代理的上限時，計畫會被拒絕       |

  token、工具呼叫與時間上限只套在 agent 步驟。workflow 步驟和帶 `publishPr` 的步驟用它自己的上限，每一步最長 23 小時。自動核准更嚴：四個預算都必須嚴格小於自動核准門檻（預設 token `30000`、工具呼叫 `15`、步驟 `5`、執行時間 `1800` 秒），計畫存活時間不能超過自動核准的存活時間（預設 `3600` 秒）。含有 workflow 步驟或 `publishPr` 步驟的計畫，以及帶進較早對話的計畫，都必須人工確認。`merge`、`deploy`、`permission` 與未標類別的寫入工具不能放進自動核准範本。

  前三項和兩個步驟上限也可以設成 `unlimited`（沒有上限）：

  ```yaml
  aiChat:
    delegation:
      maxStepsPerChain: unlimited
      upperBound:
        budget:
          maxTotalTokens: unlimited
          maxToolCalls: unlimited
          maxSteps: unlimited
          maxWallClockSeconds: unlimited
  ```

  程式代理也要用 `DELEGATION_MAX_TOKENS`、`DELEGATION_MAX_TOOL_CALLS`、`DELEGATION_MAX_STEPS`、`DELEGATION_MAX_EXECUTION_SECONDS` 設成一樣。請先升級程式代理：舊版不接受 `unlimited`。它的 MCP 閘道對每次執行另有上限，而且一個 agent 步驟最長 30 分鐘。設成 `unlimited` 時，請在模型供應商那邊設定花費上限。

  起草計畫的模型看得到每個工具的一句說明。Backstage action 用標題加說明的第一句，最多 200 個字元。第一句看不出用途時，可以自己寫。遠端 MCP 伺服器的文字不會使用，因為組織外的人可以改。這類工具只有你寫了才有說明：

  ```yaml
  aiChat:
    delegation:
      toolSummaries:
        'catalog:query-catalog-entities': '查服務或流程的 entityRef 和負責人'
  ```

  起草的計畫會用 `upperBound.budget` 的上限，除非使用者要求更小的數字。這些數字高於自動核准的預設門檻，所以這樣的計畫不會自動核准。要允許，就把 `autoApprove.maxBudget` 的值調到高於計畫的上限，或調低 `upperBound.budget`。`maxSteps` 的數字不能超過 `maxStepsPerChain`，所以這個值要用 `unlimited`，或把 `upperBound.budget.maxSteps` 設得比 `autoApprove.maxBudget.maxSteps` 小。`autoApprove.maxBudget` 的值設成 `unlimited`，就不檢查那一項。計畫的上限是 `unlimited` 時，要這樣設才會自動核准。

- 每位使用者同時進行的委派預設最多 `maxChainsPerUser`（`2`）條。
- Temporal 已把委派 workflow 關閉，而狀態查詢仍顯示排隊、執行中或等待核准，且結果沒有定稿時，對話把這次執行記成失敗。原因（`endReason`）是 `workflow_ended_without_result`，或在查詢本身已是完成卻沒有定稿時，記成 `workflow_closed_without_result`。報告仍逐步驟列出狀態，所以某一個步驟可以是完成，整次執行卻是失敗。步驟若已經在這個儲存庫之外做完工作，聊天室仍可能把整次執行報成失敗。工作區在某步驟不可用時，報告寫 `workspace worktree was unavailable at step ...`。

這一篇用到的鍵：

| 鍵                                                        | 預設值                                    | 說明                                                          |
| --------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------- |
| `aiChat.delegation.enabled`                               | `false`                                   | 委派的總開關。還要離線授權與 Temporal 模組才會真的啟動        |
| `aiChat.delegation.offlineAuth.enabled`                   | `false`                                   | 必須為 true，否則委派保持未啟用                               |
| `aiChat.delegation.offlineAuth.encryptionKey`             | 無                                        | 32-byte 金鑰，等於程式代理的 `TOKEN_EXCHANGE_KEY`             |
| `aiChat.delegation.offlineAuth.revokeOpaqueTokens`        | `false`                                   | 沒有可讀 `typ` 的權杖也撤銷                                   |
| `aiChat.delegation.offlineAuth.requireOfflineToken`       | `false`                                   | 拿不到可確認的離線權杖就拒絕                                  |
| `aiChat.delegation.grant.secret`                          | 不送 grant                                | 等於程式代理的 `ASYNC_TASK_GRANT_SECRET`。寫了 `grant` 就必填 |
| `aiChat.delegation.grant.audience`                        | `code-agent-worker`                       | 寫進 grant 的 audience                                        |
| `aiChat.delegation.grant.action`                          | `temporal:start-workflow`                 | 寫進 grant 的 action                                          |
| `aiChat.delegation.grant.ttlSeconds`                      | `300`                                     | grant 的存活秒數                                              |
| `aiChat.delegation.temporal.address`                      | `localhost:7233`                          | Temporal frontend                                             |
| `aiChat.delegation.temporal.namespace`                    | `default`                                 | Temporal namespace                                            |
| `aiChat.delegation.temporal.taskQueue`                    | `code-agent`                              | 程式代理的佇列                                                |
| `aiChat.delegation.temporal.workflowType`                 | `delegationWorkflow`                      | 程式代理的 workflow 類型                                      |
| `aiChat.delegation.temporal.tls`                          | `false`                                   | Temporal gRPC 是否使用 TLS                                    |
| `aiChat.delegation.maxChainsPerUser`                      | `2`                                       | 每位使用者同時進行的委派數                                    |
| `aiChat.delegation.maxStepsPerChain`                      | `10`                                      | 一條鏈的步驟數，或 `unlimited`                                |
| `aiChat.delegation.draftTimeoutSeconds`                   | `20`                                      | 起草一次模型呼叫的秒數                                        |
| `aiChat.delegation.defaults.approvalTimeoutSeconds`       | `86400`                                   | 步驟等待核准的秒數                                            |
| `aiChat.delegation.upperBound.budget.maxTotalTokens`      | `500000`                                  | 一條鏈的 token 上限，程式代理另有上限                         |
| `aiChat.delegation.upperBound.budget.maxToolCalls`        | `40`                                      | 一條鏈的工具呼叫上限，程式代理另有上限                        |
| `aiChat.delegation.upperBound.budget.maxWallClockSeconds` | `7200`                                    | 一條鏈的累計執行秒數，程式代理另有上限                        |
| `actionScopeGateway.enabled`                              | 安裝後為 `true`                           | 是否檢查委派權杖的 scope                                      |
| `actionScopeGateway.enforceDelegatedScope`                | `false`                                   | true 時，沒有 scope 的委派權杖回 403                          |
| `auth.providers.keycloak-bearer.jwksUri`                  | `${issuer}/protocol/openid-connect/certs` | JWKS 位址                                                     |

完整的鍵見[設定參考](../reference/configuration.md#委派執行aichatdelegation預設關閉)、[Keycloak Bearer 提供者](../reference/configuration.md#keycloak-bearer-提供者authproviderskeycloak-bearer)與 [Action scope 閘道](../reference/configuration.md#action-scope-閘道actionscopegateway)。

## 出問題時

| 情況                                                                              | 原因與處理方式                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 記錄寫 `delegation will remain inactive`，而且提到 offlineAuth                    | `offlineAuth.enabled` 不是 true。設為 true，並補上端點、用戶端與 `encryptionKey`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 記錄寫 `delegation will remain inactive`，而且提到 DCR/CIMD                       | 設定 `auth.omitIdentityTokenOwnershipClaim: false`，或關掉 `auth.experimentalDynamicClientRegistration.enabled`、`auth.clientIdMetadataDocuments.enabled` 與 `auth.experimentalClientIdMetadataDocuments.enabled`                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 記錄寫 `delegation will remain inactive`，而且提到沒有 DelegationWorkflowClient   | 註冊 temporal-delegation 模組                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 啟動失敗，訊息寫 `grant.secret must be a non-empty string` 或 `at least 32 bytes` | `grant` 區塊存在，但 secret 空了或太短。設成與 `ASYNC_TASK_GRANT_SECRET` 相同、至少 32 bytes 的值。拿掉整個 `grant` 區塊時後端可以啟動，但不會送 grant，協調器無法核對擁有者                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 啟動失敗，訊息寫 `encryptionKey` 必須是 32 bytes                                  | 金鑰不是 32-byte 的 base64。改成與 `TOKEN_EXCHANGE_KEY` 相同的值                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 程式代理拒絕啟動                                                                  | 比對上表。缺 grant、佇列不同、workflow 類型不同，或 audience 與 action 不一致，都會對不上                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 確認卡沒有出現儲存庫或規格                                                        | 該步驟沒有這些欄位。有 `repo`、`baseBranch` 或 workflow `input.spec` 時，卡會顯示；超過 200 字元時在 **Show full text**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 子 workflow 在等核准，面板沒有顯示                                                | 子 workflow 沒有把 search attribute `ApprovalPending` 設為 `true`、不在前五個尚未結束的子 workflow 之內，或查詢它失敗                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 委派執行中想再登入一次                                                            | 委派沒有這條路徑。權杖在確認時取得一次                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 起草的組織文件沒有變成 pull request                                               | 委派不會接上 `codeAgentSpec`。pull request 只能來自帶 `publishPr` 的 agent 步驟，或會開 pull request 的 workflow 步驟                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 已經有步驟完成，整次執行卻是失敗                                                  | 父 workflow 關閉時沒有定稿。報告仍列出各步驟。見上面的結果說明                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 記錄寫 draftTimeoutSeconds is not less than toolTimeoutSeconds                    | 起草逾時不小於工具逾時。調低 `draftTimeoutSeconds` 或調高 `toolTimeoutSeconds`。委派仍可啟用                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 模型說有確認卡，但畫面沒有                                                        | 展開收合的工具列查看 `propose_delegation`（或看回覆下方的釘選提示）。`Failed` 表示起草失敗，請查後端 `warn` 記錄（`Delegation plan drafting failed`）確認是逾時、回傳格式不對、沒有有效步驟或 workflow 輸入驗證失敗；若為逾時，請調高 `aiChat.delegation.draftTimeoutSeconds`，並確保 `aiChat.toolTimeoutSeconds` 嚴格大於它（模型自身的 `timeoutSeconds` 也不得較短）。`More info needed`（`mode: "information_missing"`）表示起草需要更多資訊（例如儲存庫或分支），尚未建立計畫。若結果已是 `awaiting_confirm` 卻沒有卡，代表載入 `/delegations/drafts` 或 `/input-config` 失敗，請按委派區塊的 **Retry** 按鈕或查看瀏覽器 Network 頁籤 |

---

上一篇：[18 — 記住使用者與儲存庫](18-remember-users.md) ｜ 下一篇：[20 — 接很多工具與 Skill 綁定工具](20-manage-many-tools.md) ｜ 回到[使用手冊索引](README.md)
