[English](README.md) | 繁體中文

# Backstage AI Chat

[![npm version](https://img.shields.io/npm/v/@kwkevinchan/backstage-plugin-ai-chat.svg)](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-ai-chat)
[![CI](https://github.com/kwkevinchan/backstage-plugin-ai-chat/actions/workflows/ci.yml/badge.svg)](https://github.com/kwkevinchan/backstage-plugin-ai-chat/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Backstage 1.56](https://img.shields.io/badge/Backstage-1.56-9BF0E1.svg)](https://backstage.io)

Backstage AI Chat 為 Backstage 提供具權限控管與稽核紀錄的 AI 對話工作區。套件支援完整對話頁、側邊浮動面板、實體頁分頁、MCP 與 Backstage 工具集、寫入工具核准、AsyncTask 輪詢，以及選用的外部 `AgentRuntime` 模組。

> **致謝：** 本專案在設計上借鑒自 [`drewswiredin/backstage-assistants`](https://github.com/drewswiredin/backstage-assistants)（Backstage 整合模式、浮動側邊面板、頁面上下文，以及 Vercel AI SDK 搭配 `assistant-ui` 的方向）、[`assistant-ui`](https://github.com/assistant-ui/assistant-ui)（無樣式對話 UI primitives 與外部 store adapter），以及 [`Vercel AI SDK`](https://github.com/vercel/ai)（UI 訊息串流協定）。感謝以上專案的作者與維護者，完整架構設計參考請見[致謝與設計參考](docs/zh-TW/architecture.md#致謝與設計參考)。

## 套件清單

標示為「必裝」的兩個套件一定要安裝。選用模組只在你使用對應的外部 runtime 時才安裝。共用套件會隨相依一起裝進來。

| 套件                                                                                                                                           | 端           | 安裝 | 角色                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ---- | ------------------------------------------------------------------------------- |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend`](plugins/ai-chat-backend/README.md)                                                           | 後端         | 必裝 | 核心後端外掛：OpenAPI 路由、Knex 儲存層與 MCP。                                 |
| [`@kwkevinchan/backstage-plugin-ai-chat`](plugins/ai-chat/README.md)                                                                           | 前端         | 必裝 | 前端介面：主對話頁、側邊面板與實體頁分頁。                                      |
| [`@kwkevinchan/backstage-plugin-ai-chat-common`](plugins/ai-chat-common/README.md)                                                             | 前後端       | 共用 | 共用 HTTP 型別與 Backstage 權限定義。                                           |
| [`@kwkevinchan/backstage-plugin-ai-chat-node`](plugins/ai-chat-node/README.md)                                                                 | 後端         | 共用 | 後端擴充點、`AgentRuntime` 與 SSRF 防護工具。                                   |
| [`@kwkevinchan/backstage-plugin-ai-chat-react`](plugins/ai-chat-react/README.md)                                                               | 前端         | 共用 | 前端 API 用戶端、React Hooks 與 SSE 串流工具。                                  |
| [`@kwkevinchan/ai-chat-harness`](packages/ai-chat-harness/README.md)                                                                           | 後端         | 共用 | 純 TypeScript Run 迴圈、策略引擎與 `ItemLog`。                                  |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`](plugins/ai-chat-backend-module-a2a/README.md)                                     | 後端         | 選用 | 選用 `a2a` 外部 `AgentRuntime` 模組（`@a2a-js/sdk`）。                          |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`](plugins/ai-chat-backend-module-workflow/README.md)                           | 後端         | 選用 | 選用 `workflow-webhook` 外部 `AgentRuntime` 模組。                              |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`](plugins/ai-chat-backend-module-dify/README.md)                                   | 後端         | 選用 | 選用 `dify` 外部 `AgentRuntime` 模組。                                          |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge`](plugins/ai-chat-backend-module-knowledge/README.md)                         | 後端         | 選用 | 選用 TechDocs 與 Catalog 全文知識檢索模組（需 PostgreSQL）。                    |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory`](plugins/ai-chat-backend-module-memory/README.md)                               | 後端         | 選用 | 選用個人記憶儲存、生命週期與背景抽取模組（需 PostgreSQL）。                     |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation`](plugins/ai-chat-backend-module-temporal-delegation/README.md)     | 後端         | 選用 | 選用的 Temporal 用戶端，用來啟動與更新委派工作流。後端本體不直接依賴 Temporal。 |
| [`@kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider`](plugins/auth-backend-module-keycloak-bearer-provider/README.md) | 後端（auth） | 選用 | 選用 Keycloak Bearer JWT proxy auth provider（換 Backstage 使用者權杖）。       |
| [`@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway`](plugins/backend-module-action-scope-gateway/README.md)                   | 後端（root） | 選用 | Root HTTP router scope 閘道（依 action 屬性把關 Actions Invoke v1/v2 與 MCP）。 |

## 裝進自己的 Backstage

1. 安裝後端外掛，並在 `packages/backend/src/index.ts` 註冊：

   ```bash
   yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend
   ```

   ```ts
   backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
   ```

2. 在 `packages/app` 安裝前端外掛：

   ```bash
   yarn --cwd packages/app add @kwkevinchan/backstage-plugin-ai-chat
   ```

3. 在 `app-config.yaml` 設定 `aiChat.llm` 和 `backend.actions.pluginSources`。

完整步驟（含兩種前端系統的接法）見 [01 — 安裝前後端與連接模型](docs/zh-TW/user-guide/01-install-and-connect.md)。

## 在這個 repo 裡試跑

搭配模擬模型伺服器跑範例 app，不需要 API key，也不需要外部網路。步驟見 [00 — 本機試跑](docs/zh-TW/user-guide/00-try-locally.md)。

## 文件導覽

- [文件總索引](docs/zh-TW/README.md)：依讀者整理，附建議閱讀順序。
- [使用手冊](docs/zh-TW/user-guide/README.md)
- [參考文件](docs/zh-TW/reference/README.md)
- [術語表](docs/zh-TW/glossary.md)
- [公開介面契約](docs/zh-TW/public-interfaces.md)
- [行為規格](docs/zh-TW/spec.md)
- [架構說明](docs/zh-TW/architecture.md)
- [可觀測性](docs/zh-TW/observability.md)
- [程式碼導覽](docs/zh-TW/code-tour/README.md)

## 授權條款

Apache-2.0，詳見 [LICENSE](LICENSE)。
