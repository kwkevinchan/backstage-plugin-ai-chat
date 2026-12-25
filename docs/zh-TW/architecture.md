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

- [公開介面契約](public-interfaces.md)
- [程式碼導覽](code-tour/README.md)
