[English](../../reference/security.md) | 繁體中文

# 安全參考

Backstage AI Chat 在後端邊界實施多層縱深防禦。

## 威脅模型與防禦機制

| 威脅                     | 防禦機制                                                                                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 未經授權執行寫入工具     | 所有寫入工具（`readOnly: false`）一律將 `Run` 暫停於 `waiting_approval`。必須取得精準 `callId` 的 `allow` 決定才可執行。                                         |
| 多台 replica 腦裂寫入    | 每個 `Run` 均持有資料庫租約（`Fence`）。寫入 `ItemLog` 時會拒絕過期 fence 權杖。                                                                                 |
| 跨使用者對話外洩         | Session 嚴格綁定 `ownerRef`。分享檢視強制套用 `upToSeq`、遮蔽未分享的 `tool_result` 輸出，且永不外洩 `reasoning` 項目。                                          |
| AsyncTask 憑證外洩       | `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.ts#redactCredentials` 以 fail-closed 策略遮蔽 JWT、Bearer 權杖、循環與過深物件。                     |
| 伺服器端請求偽造（SSRF） | `plugins/ai-chat-node/src/safeExternalUrl.ts#isBlockedIpAddress` 在 DNS 解析與重導向階段封鎖本機、RFC 1918、Link-local、Metadata 與私網 IPv6／IPv4-mapped 位址。 |
| 內部錯誤原文外洩（O-01） | 後端在回傳 HTTP 與 SSE 錯誤前會剝除供應商、資料庫與上游錯誤原文。紀錄檔透過 `plugins/ai-chat-node/src/safeExternalUrl.ts#urlForLog` 遮蔽網址憑證。               |
| 自訂規則 ReDoS           | `safePattern` 在執行前檢查使用者提供的正規表示式，拒絕具回溯風險的巢狀量詞。                                                                                     |
| 工具輸出含 PII 或密鑰    | `aiChat.toolOutput` 與 `aiChat.maxToolOutputChars` 在寫入 `tool_result` 前執行遮蔽與長度截斷。                                                                   |

## 必要維運守則

- 正式環境不得設定 `allowPrivateAddresses: true`。開放私網位址會使內部服務暴露於 SSRF 風險。
- 不得將具備寫入能力的工具集 `ai-chat.toolset.use` 權限授予不受信任的主體。
- 必須透過 Backstage Auditor 持續稽核 `tool-call-approve`、`tool-call-invoke`、`session-share` 與 `mcp-tool-change` 事件。
