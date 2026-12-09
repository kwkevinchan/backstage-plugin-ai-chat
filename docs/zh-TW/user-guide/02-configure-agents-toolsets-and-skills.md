[English](../../user-guide/02-configure-agents-toolsets-and-skills.md) | 繁體中文

# 02 — 設定 Agent、Toolset、MCP 與 Skills

## 你要做的事

定義具名 Agent、啟用內建或 MCP 工具集，並載入 Markdown 技能檔案。

## 前提

- 已完成 [01 — 安裝前後端與設定 LLM](01-install-and-connect.md)。

## 步驟

1. 在 `app-config.yaml` 的 `aiChat.agents` 定義 Agent：

   ```yaml
   aiChat:
     agents:
       default:
         title: Platform Assistant
         systemPrompt: Answer platform engineering questions concisely.
         toolsets:
           - catalog
   ```

2. 若需掛載遠端 MCP 工具，在 `aiChat.mcpServers` 新增伺服器設定：

   ```yaml
   aiChat:
     mcpServers:
       docs:
         transport: streamable-http
         url: https://mcp.example.com/sse
   ```

3. 若團隊維護可重用指引，在 `aiChat.skills.paths` 指定技能目錄。
4. 重新啟動後端並檢查 `GET /api/ai-chat/toolsets`。

## 結果

前端輸入區會顯示已設定的 Agent 與工具集。Run 執行時會按需載入對應的 Skill。

## 出問題時

- 若 MCP 伺服器未出現在 `/toolsets`，請查看後端紀錄是否有連線失敗或 SSRF 拒絕訊息。
- 若特定使用者看不到工具集，請依 [權限參考](../reference/permissions.md) 檢查 `ai-chat.toolset.use`。

---

上一篇：[01 — 安裝前後端與設定 LLM](01-install-and-connect.md) ｜ 下一篇：[03 — 設定權限、寫入核准與配額](03-configure-permissions-and-approvals.md) ｜ 回到[使用手冊索引](README.md)
