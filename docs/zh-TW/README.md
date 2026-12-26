[English](../README.md) | 繁體中文

# 文件總索引

本索引依讀者身分與閱讀時機，整理 Backstage AI Chat 的全部公開文件。

## 誰讀哪一篇

| 讀者                           | 什麼時候讀                                                                           | 從這裡開始                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 安裝外掛的平台工程師           | 想先看 AI Chat 跑起來，再裝進自己的 Backstage 並維運                                 | [00 — 本機試跑](user-guide/00-try-locally.md)、[01 — 安裝前後端與連接模型](user-guide/01-install-and-connect.md)、[06 — 設定工具政策與核准](user-guide/06-tool-policy-and-approvals.md)、[07 — 用權限政策控制](user-guide/07-configure-permissions.md)                                                                                                                                                                                                                  |
| 撰寫 Agent、工具或 Skill 的人  | 要決定模型能做什麼、能呼叫哪些工具、哪些工具要人核准                                 | [02 — 設定 Agent](user-guide/02-configure-agents.md)、[03 — 把 Backstage action 做成工具集](user-guide/03-add-backstage-actions.md)、[04 — 連接 MCP server](user-guide/04-connect-mcp-servers.md)、[05 — 加入 Skill](user-guide/05-add-skills.md)、[11 — 連接外部 AgentRuntime](user-guide/11-external-runtimes.md)                                                                                                                                                     |
| 在正式環境維運 AI Chat 的人    | 要調整上限、管理資料庫、處理被中斷的回覆、檢索知識、記住使用者、委派工作，或排查問題 | [08 — 設定 Run 的上限](user-guide/08-set-limits.md)、[12 — 資料庫、保存期限與 replica](user-guide/12-storage-retention-and-replicas.md)、[13 — 通知被中斷的回覆](user-guide/13-notifications.md)、[17 — 檢索目錄裡的知識](user-guide/17-search-knowledge.md)、[18 — 記住使用者與儲存庫](user-guide/18-remember-users.md)、[19 — 把工作委派給程式代理](user-guide/19-delegate-work.md)、[14 — 排查常見問題](user-guide/14-troubleshoot.md)、[可觀測性](observability.md) |
| 使用對話的一般使用者           | 要用對話頁、浮動面板或實體頁分頁                                                     | [15 — 使用對話畫面](user-guide/15-use-chat.md)、[16 — 分享與複製對話](user-guide/16-share-and-fork.md)                                                                                                                                                                                                                                                                                                                                                                  |
| 讀程式碼或在外掛上開發的開發者 | 要查契約、設計，或某個功能的程式路徑                                                 | [擴充開發索引](extend/README.md)、[公開介面契約](public-interfaces.md)、[架構說明](architecture.md)、[程式碼導覽索引](code-tour/README.md)、[參考文件索引](reference/README.md)                                                                                                                                                                                                                                                                                         |

## 建議閱讀順序

1. [AI Chat 入門](primer.md) — 用一個例子介紹核心名詞。
2. [00 — 本機試跑](user-guide/00-try-locally.md) — 搭配模擬模型伺服器跑完整的對話。
3. [01 — 安裝前後端與連接模型](user-guide/01-install-and-connect.md) — 把 AI Chat 裝進自己的 Backstage。
4. [02 — 設定 Agent](user-guide/02-configure-agents.md)，再讀需要的功能對應的其他編號手冊。
5. 需要確切的設定鍵或規則時，查[設定參考](reference/configuration.md)和[權限參考](reference/permissions.md)。
6. 要改程式碼時，讀[架構說明](architecture.md)和[程式碼導覽索引](code-tour/README.md)；要在外掛上擴充時，讀[擴充開發索引](extend/README.md)。

## 概念

- [AI Chat 入門](primer.md) — 用一個例子介紹 Agent、模型、工具、工具政策、權限、對話、Run 和 Step。
- [一則訊息怎麼跑完](how-it-works.md) — 從送出訊息到收到回覆，每一步在哪段程式碼。
- [概念對照表](concepts-to-plugin.md) — 每個概念對到的設定鍵、HTTP 路由、權限和前端元件。
- [名詞表](glossary.md) — 每個名詞的意思和用法，以及容易混淆的詞。

## 任務導向使用手冊

- [使用手冊索引](user-guide/README.md)
- [00 — 本機試跑](user-guide/00-try-locally.md)
- [01 — 安裝前後端與連接模型](user-guide/01-install-and-connect.md)
- [02 — 設定 Agent](user-guide/02-configure-agents.md)
- [03 — 把 Backstage action 做成工具集](user-guide/03-add-backstage-actions.md)
- [04 — 連接 MCP server](user-guide/04-connect-mcp-servers.md)
- [05 — 加入 Skill](user-guide/05-add-skills.md)
- [06 — 設定工具政策、核准與寫入次數上限](user-guide/06-tool-policy-and-approvals.md)
- [07 — 用權限政策控制讀取、停止與工具集](user-guide/07-configure-permissions.md)
- [08 — 設定 Run 的上限](user-guide/08-set-limits.md)
- [09 — 設定圖片附件與訊息輸入的上限](user-guide/09-attachments-and-input.md)
- [10 — 把長任務交給 Temporal 或 A2A](user-guide/10-async-tasks.md)
- [11 — 連接外部 AgentRuntime](user-guide/11-external-runtimes.md)
- [12 — 資料庫、保存期限與多個 replica](user-guide/12-storage-retention-and-replicas.md)
- [13 — 通知被中斷的回覆](user-guide/13-notifications.md)
- [14 — 排查常見問題](user-guide/14-troubleshoot.md)
- [15 — 使用對話畫面](user-guide/15-use-chat.md)
- [16 — 分享與複製對話](user-guide/16-share-and-fork.md)
- [17 — 檢索目錄裡的知識](user-guide/17-search-knowledge.md)
- [18 — 記住使用者與儲存庫](user-guide/18-remember-users.md)
- [19 — 把工作委派給程式代理](user-guide/19-delegate-work.md)

## 擴充開發

- [擴充開發索引](extend/README.md)
- [寫一個外部 AgentRuntime 模組](extend/agent-runtime.md)
- [接上不是內建的模型供應者](extend/model-provider.md)
- [為工具結果畫一張自訂卡片](extend/tool-result-views.md)
- [讓使用者在訊息裡引用你的資料](extend/reference-sources.md)
- [從你的外掛打開側邊面板並帶入提示](extend/launch-from-your-plugin.md)
- [從你的外掛提供頁面上下文](extend/page-context.md)
- [讓外部 worker 驗證授權並回報進度](extend/async-task-worker.md)

## 參考與契約文件

- [參考文件索引](reference/README.md)
- [設定參考](reference/configuration.md)
- [權限參考](reference/permissions.md)
- [HTTP API 參考](reference/http-api.md)
- [安全參考](reference/security.md)
- [公開介面契約](public-interfaces.md)

## 架構、可觀測性與程式碼導覽

- [行為規格](spec.md)
- [架構說明](architecture.md)
- [可觀測性](observability.md)
- [程式碼導覽索引](code-tour/README.md)
