[English](../architecture.md) | 繁體中文

# 架構說明

Backstage AI Chat 將純領域邏輯、Backstage 後端整合、前端狀態與選用外部 `AgentRuntime` 模組拆分為九個公開套件。

## 套件分層圖

![套件分層圖](images/package-map.excalidraw.svg)

## 各層職責

### 純領域引擎（`packages/ai-chat-harness`）

- 執行確定性步驟迴圈，不依賴 Backstage 執行時期：
  `packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun`
- 在執行任何寫入工具前強制檢查核准規則。
- 依 token 預算從 `ItemLog` 組裝模型輸入。

### 共用契約層（`plugins/ai-chat-common`、`plugins/ai-chat-node`）

- 定義 HTTP DTO 與 Backstage 權限（`plugins/ai-chat-common`）。
- 提供後端擴充點與 `AgentRuntime` 介面：
  `plugins/ai-chat-node/src/extensionPoint.ts#aiChatHarnessExtensionPoint`
- 提供共用 SSRF 防護與紀錄遮蔽工具：
  `plugins/ai-chat-node/src/safeExternalUrl.ts#isBlockedIpAddress`

### 核心後端（`plugins/ai-chat-backend`）

- 提供與共用 DTO 及 OpenAPI 1:1 繫結的 Express 路由：
  `plugins/ai-chat-backend/src/adapters/http/requestSchemas.ts#REQUEST_BODY_CONTRACTS`
- 管理 Knex／PostgreSQL 儲存層與帶 fence 租約的執行排程：
  `plugins/ai-chat-backend/src/application/RunSupervisor.ts#RunSupervisor`
- 將對話分享與訊息佇列收斂為獨立領域服務：
  - `plugins/ai-chat-backend/src/application/usecases/ShareService.ts#ShareService`
  - `plugins/ai-chat-backend/src/application/usecases/QueueService.ts#QueueService`
- 負責 SSE 重播與跨 replica 串流續接：
  `plugins/ai-chat-backend/src/application/usecases/FollowSession.ts#FollowSession`
- 連接遠端 MCP 工具伺服器並輪詢長時執行的 `AsyncTask`。

### 前端層（`plugins/ai-chat-react`、`plugins/ai-chat`）

- 將對話狀態拆解為單一職責的內部 Hooks：
  - `plugins/ai-chat/src/application/useStreamReconnect.ts#useStreamReconnect`
  - `plugins/ai-chat/src/application/useCrossTabSync.ts#useCrossTabSync`
  - `plugins/ai-chat/src/application/useQueueActions.ts#useQueueActions`
- 渲染即時串流回覆、寫入工具核准卡片與 `AsyncTask` 狀態卡片。
- 提供三個 UI 入口：`AiChatPage`、`AiChatFloatingPanel` 與 `EntityAiChatContent`。

### 選用外部執行時期模組（`module-a2a`、`module-workflow`、`module-dify`）

- 僅依賴 `plugins/ai-chat-node`，不直接依賴 `plugins/ai-chat-backend` 或 `packages/ai-chat-harness`。
- 透過 `aiChatHarnessExtensionPoint` 註冊外部 `AgentRuntime`（`a2a`、`workflow-webhook`、`dify`）。

## 延伸閱讀

- [公開介面契約](public-interfaces.md)
- [程式碼導覽](code-tour/README.md)
