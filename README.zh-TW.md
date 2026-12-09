[English](README.md) | 繁體中文

# Backstage AI Chat

Backstage AI Chat 為 Backstage 提供具權限控管與稽核紀錄的 AI 對話工作區。套件支援完整對話頁、側邊浮動面板、實體頁分頁、MCP 與 Backstage 工具集、寫入工具核准、AsyncTask 輪詢，以及選用的外部 `AgentRuntime` 模組。

## 套件清單

| 套件                                                                                                                 | 角色                                                   |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| [`@kwkevinchan/ai-chat-harness`](packages/ai-chat-harness/README.md)                                                 | 純 TypeScript Run 迴圈、策略引擎與 `ItemLog`。         |
| [`@kwkevinchan/backstage-plugin-ai-chat-common`](plugins/ai-chat-common/README.md)                                   | 共用 HTTP 型別與 Backstage 權限定義。                  |
| [`@kwkevinchan/backstage-plugin-ai-chat-node`](plugins/ai-chat-node/README.md)                                       | 後端擴充點、`AgentRuntime` 與 SSRF 防護工具。          |
| [`@kwkevinchan/backstage-plugin-ai-chat-react`](plugins/ai-chat-react/README.md)                                     | 前端 API 用戶端、React Hooks 與 SSE 串流工具。         |
| [`@kwkevinchan/backstage-plugin-ai-chat`](plugins/ai-chat/README.md)                                                 | 前端介面：主對話頁、側邊面板與實體頁分頁。             |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend`](plugins/ai-chat-backend/README.md)                                 | 核心後端外掛：OpenAPI 路由、Knex 儲存層與 MCP。        |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`](plugins/ai-chat-backend-module-a2a/README.md)           | 選用 `a2a` 外部 `AgentRuntime` 模組（`@a2a-js/sdk`）。 |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`](plugins/ai-chat-backend-module-workflow/README.md) | 選用 `workflow-webhook` 外部 `AgentRuntime` 模組。     |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`](plugins/ai-chat-backend-module-dify/README.md)         | 選用 `dify` 外部 `AgentRuntime` 模組。                 |

## 快速開始

1. 使用 Node 22 與 Yarn 4 安裝相依套件：

   ```bash
   corepack yarn install
   ```

2. 在第一個終端機啟動本機模擬 LLM 伺服器：

   ```bash
   corepack yarn start:fake-llm
   ```

3. 在第二個終端機啟動範例 Backstage 前後端：

   ```bash
   corepack yarn start
   ```

4. 在瀏覽器開啟 `http://localhost:3000/ai-chat`。

## 文件導覽

- [文件總索引](docs/zh-TW/README.md)
- [本機端到端導覽](docs/zh-TW/walkthrough.md)
- [術語表](docs/zh-TW/glossary.md)
- [使用手冊](docs/zh-TW/user-guide/README.md)
- [參考文件](docs/zh-TW/reference/README.md)
- [公開介面契約](docs/zh-TW/public-interfaces.md)
- [架構說明](docs/zh-TW/architecture.md)
- [可觀測性](docs/zh-TW/observability.md)
- [程式碼導覽](docs/zh-TW/code-tour/README.md)

## 授權條款

Apache-2.0，詳見 [LICENSE](LICENSE)。
