[English](../architecture.md) | 繁體中文

# 架構說明

Backstage AI Chat 將純領域邏輯、Backstage 後端整合、前端狀態與選用外部 `AgentRuntime` 模組拆分為十四個公開套件。

## 套件分層圖

![套件分層圖](images/package-map.excalidraw.svg)

## 各層職責

- **純領域引擎（`packages/ai-chat-harness`）**：執行確定性步驟迴圈（`packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun`）、檢查工具核准規則並依預算組裝模型輸入，不依賴 Backstage 執行時期。
- **共用契約層（`plugins/ai-chat-common`、`plugins/ai-chat-node`）**：定義 HTTP DTO、Backstage 權限、`plugins/ai-chat-node/src/extensionPoint.ts#aiChatHarnessExtensionPoint`、`AgentRuntime` 介面與共用 SSRF 防護（`plugins/ai-chat-node/src/safeExternalUrl.ts#isBlockedIpAddress`）。
- **核心後端（`plugins/ai-chat-backend`）**：提供與共用 DTO 及 OpenAPI 1:1 繫結的 Express 路由（`plugins/ai-chat-backend/src/adapters/http/requestSchemas.ts#REQUEST_BODY_CONTRACTS`）、帶 fence 租約的 Knex／PostgreSQL 儲存層（`plugins/ai-chat-backend/src/application/RunSupervisor.ts#RunSupervisor`）、收斂後的領域服務（`plugins/ai-chat-backend/src/application/usecases/ShareService.ts#ShareService`、`plugins/ai-chat-backend/src/application/usecases/QueueService.ts#QueueService`）、SSE 續接（`plugins/ai-chat-backend/src/application/usecases/FollowSession.ts#FollowSession`）、MCP 用戶端與 `AsyncTask` 輪詢。
- **前端層（`plugins/ai-chat-react`、`plugins/ai-chat`）**：將對話狀態拆解為單一職責的內部 Hooks（`plugins/ai-chat/src/application/useStreamReconnect.ts#useStreamReconnect`、`plugins/ai-chat/src/application/useCrossTabSync.ts#useCrossTabSync`、`plugins/ai-chat/src/application/useQueueActions.ts#useQueueActions`），渲染核准與 AsyncTask 卡片，並提供 `AiChatPage`、`AiChatFloatingPanel` 與 `EntityAiChatContent`。
- **選用外部執行時期模組（`module-a2a`、`module-workflow`、`module-dify`）**：僅依賴 `ai-chat-node`，透過 `aiChatHarnessExtensionPoint` 註冊外部執行時期。
- **選用的知識、記憶、委派與閘道模組**：`module-knowledge` 與 `module-memory` 提供檢索和個人記憶。`module-temporal-delegation` 把委派計畫接到 Temporal。`auth-backend-module-keycloak-bearer-provider` 把 Keycloak access token 換成 Backstage 使用者 token。`backend-module-action-scope-gateway` 檢查 Backstage actions 與 MCP actions 上的 OAuth scope。

## 延伸閱讀

- [公開介面契約](public-interfaces.md)
- [程式碼導覽](code-tour/README.md)
