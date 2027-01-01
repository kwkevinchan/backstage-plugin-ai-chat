[English](../../user-guide/21-continue-from-a-local-ai.md) | 繁體中文

# 21 — 在本機 AI 接續對話

MCP 用戶端（例如你電腦上的程式助理）可以列出你的聊天 session、讀取其中一個並接著聊。它不能開新 session、不能核准呼叫、不能啟動長任務或委派。

## 啟用

後端安裝 `@backstage/plugin-mcp-actions-backend`，然後：

```yaml
app:
  baseUrl: https://backstage.example.com
aiChat:
  conversations:
    mcpActions:
      enabled: true
backend:
  actions:
    pluginSources:
      - ai-chat
```

用戶端用 Backstage 自己的 OAuth 登入：設 `auth.experimentalDynamicClientRegistration.enabled: true`（或 `auth.clientIdMetadataDocuments.enabled`），同時要設 `auth.omitIdentityTokenOwnershipClaim: false`。把 `ai-chat` 加進你自己的 `pluginSources`，有用 `backend.actions.filter` 的話也要加。用戶端指向後端的 `/api/mcp-actions/v1`。

`omitIdentityTokenOwnershipClaim: false` 要保留：有它 AI Chat 才分得出用戶端的 token 和瀏覽器登入。代價是群組多的使用者，登入 token 會變大。

## 用戶端拿到的工具

| 工具                    | 用途                                              |
| ----------------------- | ------------------------------------------------- |
| `ai-chat.list-sessions` | 你的 session，最新的在前；`query` 依標題過濾。    |
| `ai-chat.get-session`   | 一個 session 的對話文字，不含推理過程和工具資料。 |
| `ai-chat.ask-session`   | 送一則訊息給某個 session，並等一段時間。          |
| `ai-chat.get-run`       | 查一個 run 目前的狀態，等到狀態改變。             |
| `ai-chat.cancel-run`    | 停止一個 run。                                    |

Session 沿用自己的工具和你的個人記憶。送給忙碌中的 session 的訊息會排隊。

## 等待與核准

`waitSeconds` 決定呼叫等多久，`0` 代表立刻回傳。沒給時伺服器等 `defaultWaitSeconds`（20），最長不超過 `maxWaitSeconds`（50）。這個值要小於 proxy 的請求逾時。

會變更資料的呼叫會讓 run 停在 `waiting_approval`，並附上 `approvalUrl`。打開它，在聊天頁面允許或拒絕，再叫用戶端重新讀取 run。

## 委派沙盒與 subagent

裝了 [action scope gateway](19-delegate-work.md) 時，delegated 和帶 scope 的 token 預設不能呼叫這五個工具。要讓 subagent 讀取並接續你的 session，把清單縮短：

```yaml
actionScopeGateway:
  delegatedMcpDeniedActions:
    - 'ai-chat:cancel-run'
```

空清單代表五個都開放。scope 仍然有效：`ask-session` 和 `cancel-run` 需要 `backstage-actions:write`。沒裝 gateway 就沒有任何東西擋這類 token，所以有用委派的環境要先裝好再啟用這些 action。

## 參考

所有設定見[設定參考](../reference/configuration.md)。
