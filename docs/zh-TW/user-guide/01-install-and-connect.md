[English](../../user-guide/01-install-and-connect.md) | 繁體中文

# 01 — 安裝前後端與設定 LLM

## 你要做的事

在 Backstage 應用中安裝前後端外掛並連接 LLM 供應商。

## 前提

- 使用 Node.js 22 執行的 Backstage 應用。
- OpenAI 相容或 Anthropic 的 LLM 端點與 API 金鑰。

## 步驟

1. 在 `packages/backend` 安裝後端外掛：

   ```bash
   yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend
   ```

2. 在 `packages/backend/src/index.ts` 註冊後端外掛：

   ```ts
   backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
   ```

3. 在 `packages/app` 安裝前端外掛：

   ```bash
   yarn --cwd packages/app add @kwkevinchan/backstage-plugin-ai-chat
   ```

4. 在 `app-config.yaml` 設定 `aiChat.llm`：

   ```yaml
   aiChat:
     llm:
       provider: openai
       apiKey: ${OPENAI_API_KEY}
       model: gpt-4o-mini
   ```

5. 重新啟動 Backstage 並開啟 `/ai-chat`。

## 結果

後端會掛載 `/api/ai-chat` 路由，前端會顯示 AI Chat 對話頁。

## 出問題時

- 若啟動時設定結構驗證失敗，請執行 `yarn backstage-cli config:check --lax` 並檢查 `aiChat.llm` 下的錯誤鍵名。
- 若呼叫 `/api/ai-chat` 回傳 HTTP 401，請確認 Backstage 認證供應商已正確核發使用者權杖。

---

上一篇：[00 — 本機試跑](00-try-locally.md) ｜ 下一篇：[02 — 設定 Agent、Toolset、MCP 與 Skills](02-configure-agents-toolsets-and-skills.md) ｜ 回到[使用手冊索引](README.md)
