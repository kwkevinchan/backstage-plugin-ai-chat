[English](../README.md) | 繁體中文

# 文件總索引

本索引依讀者目標整理 Backstage AI Chat 的全部公開文件。

## 從這裡開始

- [本機端到端導覽](walkthrough.md) — 搭配模擬 LLM 伺服器於本機完整體驗外掛。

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
- [04 — 使用主頁、側邊面板與實體頁分頁](user-guide/04-use-chat-panel-and-entity-tab.md)
- [10 — 把長任務交給 Temporal 或 A2A](user-guide/10-async-tasks.md)
- [11 — 連接外部 AgentRuntime](user-guide/11-external-runtimes.md)
- [12 — 資料庫、保存期限與多個 replica](user-guide/12-storage-retention-and-replicas.md)
- [13 — 通知被中斷的回覆](user-guide/13-notifications.md)
- [14 — 排查常見問題](user-guide/14-troubleshoot.md)
- [15 — 使用對話畫面](user-guide/15-use-chat.md)
- [16 — 分享與複製對話](user-guide/16-share-and-fork.md)

## 擴充開發

- [擴充開發索引](extend/README.md)
- [寫一個外部 AgentRuntime 模組](extend/agent-runtime.md)
- [接上不是內建的模型供應者](extend/model-provider.md)
- [為工具結果畫一張自訂卡片](extend/tool-result-views.md)
- [讓使用者在訊息裡引用你的資料](extend/reference-sources.md)
- [從你的外掛打開側邊面板並帶入提示](extend/launch-from-your-plugin.md)
- [讓外部 worker 驗證授權並回報進度](extend/async-task-worker.md)

## 參考與契約文件

- [參考文件索引](reference/README.md)
- [設定參考](reference/configuration.md)
- [權限參考](reference/permissions.md)
- [安全參考](reference/security.md)
- [公開介面契約](public-interfaces.md)

## 架構、可觀測性與程式碼導覽

- [架構說明](architecture.md)
- [可觀測性](observability.md)
- [程式碼導覽索引](code-tour/README.md)
