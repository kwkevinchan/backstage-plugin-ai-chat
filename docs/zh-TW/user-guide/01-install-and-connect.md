[English](../../user-guide/01-install-and-connect.md) | 繁體中文

# 01 — 安裝前後端與連接模型

## 你要做的事

在你自己的 Backstage app 安裝 AI Chat 的後端外掛和前端外掛，接上一個模型伺服器，送出第一則訊息。

**什麼時候用**

- 要在自己的 Backstage 讓使用者聊天、讓模型用 Backstage 的 action。
- 你的模型伺服器使用 OpenAI、Anthropic、Azure OpenAI、Google Gemini，或任何 OpenAI 相容的 Chat Completions API。

**什麼時候不要用**

- 只想看看 AI Chat 長什麼樣子：改讀 [00 — 本機試跑](00-try-locally.md)，不用改任何東西。
- 模型伺服器不在內建的五種 provider（`openai-compatible`、`openai`、`anthropic`、`azure`、`google`）之內。要接其他 provider（例如 Amazon Bedrock 或企業自訂閘道），請由後端模組用 `addModelProvider` 註冊（見[接上不是內建的模型供應者](../extend/model-provider.md)）。
- 要讓外部平台處理整個 Run（A2A、Dify 等）：先完成本篇，再讀 [11 — 連接外部 AgentRuntime](11-external-runtimes.md)。

## 前提

- Backstage 1.56。這個 repo 的範例 app 是 Backstage 1.56.2（`backstage.json`）。
- Node.js 22 或 24。
- 後端已安裝 auth（使用者要能登入）和 catalog 後端外掛。AI Chat 用使用者的身分呼叫 action，也用 catalog 讀實體。
- 模型伺服器位址（視 provider 需要）、模型名稱，和（需要時）API key。
- 設定項目的完整清單見[設定參考](../reference/configuration.md)。名詞見[名詞表](../glossary.md)。

## 步驟

1. 在後端套件安裝後端外掛：

   ```sh
   yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend
   ```

2. 在 `packages/backend/src/index.ts` 註冊後端外掛：

   ```ts
   backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
   ```

   外掛的 id 是 `ai-chat`，所以 HTTP 路由在 `/api/ai-chat`。

3. 在 `app-config.yaml` 設定模型：

   ```yaml
   aiChat:
     llm:
       baseUrl: https://api.openai.com/v1
       model: gpt-4o-mini
       apiKey: ${AI_CHAT_API_KEY}
   ```

   - `provider` 不寫時預設為 `openai-compatible`（需填 `baseUrl`，結尾不含 `/chat/completions`）。
   - 原生內建 provider 不需另寫後端模組即可開箱使用：將 `provider` 設為 `openai`、`anthropic`、`google` 或 `azure`（`azure` 需填 `/openai` 資源端點作為 `baseUrl`，`model` 填 Azure deployment name）。
   - 不要把 API key 直接寫進設定檔。用環境變數取代，或省略 `apiKey` 以改用各 SDK 預設環境變數（`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`、`AZURE_API_KEY`、`GOOGLE_GENERATIVE_AI_API_KEY`）。
   - 要用 OAuth 2.0 client credentials 取代固定的 key 時，不要設 `apiKey`，改設 `auth`。兩者不能同時設定。`auth.refreshSkewSeconds` 預設 60。`aiChat.models.<id>` 與託管 embedding 也有同樣的 `auth` 區塊。

   ```yaml
   aiChat:
     llm:
       baseUrl: https://api.openai.com/v1
       model: gpt-4o-mini
       auth:
         type: oauth2-client-credentials
         tokenUrl: https://idp.example.com/oauth/token
         clientId: ai-chat
         clientSecret: ${AI_CHAT_CLIENT_SECRET}
   ```

   - 模型接受 `low`、`medium`、`high` 的推理強度時，設 `reasoning: true`。預設是 false。對話頁會顯示 **Reasoning effort**，後端也接受這個模型的 `reasoningEffort`。
   - `contextWindow` 是模型的 context 大小，單位是 token。對話頁用它計算這個模型的 context 用量。不設時，用量計用 `aiChat.context.tokenBudget`。

   ```yaml
   aiChat:
     llm:
       baseUrl: https://api.openai.com/v1
       model: gpt-4o-mini
       apiKey: ${AI_CHAT_API_KEY}
       reasoning: true
       contextWindow: 128000
   ```

4. 讓聊天看得到 action。在 `app-config.yaml` 列出提供 action 的後端外掛：

   ```yaml
   backend:
     actions:
       pluginSources:
         - catalog
   ```

   沒有設定 `backend.actions.pluginSources` 時，Backstage 的 actions 服務不列出任何 action，模型就沒有工具可用。要加入更多 action 來源，見 [03 — 把 Backstage action 做成工具集](03-add-backstage-actions.md)。

5. 在前端套件安裝前端外掛：

   ```sh
   yarn --cwd packages/app add @kwkevinchan/backstage-plugin-ai-chat
   ```

6. 在 `packages/app/src/App.tsx` 加入前端。依你的 app 用的前端系統，擇一：

   **新前端系統**：把外掛加進 `features`。頁面在 `/ai-chat`，外掛會在側邊欄加入連結，並在 app 根部掛上側邊面板。

   ```ts
   import { createApp } from '@backstage/frontend-defaults';
   import aiChatPlugin from '@kwkevinchan/backstage-plugin-ai-chat/alpha';

   export default createApp({
     features: [aiChatPlugin],
   });
   ```

   **舊前端系統**：註冊外掛、加上 `/ai-chat` 路由，並把 `AiChatPanel` 放在路由之外。對話面板因此在換頁時仍保持開啟。

   ```tsx
   import { Route } from 'react-router-dom';
   import { createApp } from '@backstage/app-defaults';
   import { AppRouter, FlatRoutes } from '@backstage/core-app-api';
   import {
     AiChatPage,
     AiChatPanel,
     aiChatPlugin,
   } from '@kwkevinchan/backstage-plugin-ai-chat';
   import { Root } from './components/Root';

   const app = createApp({
     plugins: [aiChatPlugin],
   });

   const routes = (
     <FlatRoutes>
       <Route path="/ai-chat" element={<AiChatPage />} />
     </FlatRoutes>
   );

   export default app.createRoot(
     <AppRouter>
       <AiChatPanel />
       <Root>{routes}</Root>
     </AppRouter>,
   );
   ```

   `Root` 是你 app 自己的側邊欄元件。在裡面加一個連到 `ai-chat` 的 `SidebarItem`。

7. 重新啟動後端和前端。後端記錄會出現這一行，內容是你設定的模型：

   ```text
   AI chat uses the model gpt-4o-mini (openai-compatible) at https://api.openai.com/v1
   ```

8. （選用）加入第二個模型。`aiChat.models` 的鍵是模型 id，欄位和 `llm` 一樣。`default` 這個 id 已被 `llm` 使用，不能再用：

   ```yaml
   aiChat:
     models:
       small:
         baseUrl: https://api.openai.com/v1
         model: gpt-4o-mini
         apiKey: ${AI_CHAT_API_KEY}
   ```

   Agent 用 `model: small` 選用它。見 [02 — 設定 Agent](02-configure-agents.md)。

9. 登入 Backstage，開啟 `/ai-chat`，在訊息框輸入問題，按 Enter。

## 結果

- 後端在 `/api/ai-chat` 提供對話、Run、核准和串流的路由。第一次啟動時，後端自動建立資料表。
- 前端有 `/ai-chat` 頁面。每個對話有自己的網址 `/ai-chat/<對話 id>`。
- 模型的回覆以串流方式逐字出現。
- 工具集預設只有 `default`，包含所有 action。唯讀的 action 直接執行，其他 action 要使用者按 **Allow**。
- Backstage Signals 為選配：未安裝 `@backstage/plugin-signals` 與 `@backstage/plugin-signals-backend` 時，對話頁與側邊面板仍可正常啟動，並自動退回輪詢更新對話活動狀態。僅在需要即時推送時，才一起安裝 Signals 外掛與 `aiChatSignalsModule`。
- 單次呼叫等模型回答的上限是 `llm.timeoutSeconds`，預設 120 秒。
- `llm.requestsPerMinute` 不設時，沒有每分鐘上限。

這一篇用到的 `aiChat.llm` 鍵：

| 鍵                            | 預設值              | 說明                                                                                |
| ----------------------------- | ------------------- | ----------------------------------------------------------------------------------- |
| `llm.baseUrl`                 | 無                  | `openai-compatible` 與 `azure` 必填；`openai`、`anthropic`、`google` 選填           |
| `llm.model`                   | 無，必填            | 每次請求送出的模型名稱（`azure` 為 deployment name）                                |
| `llm.apiKey`                  | 無                  | API key（原生內建供應商未填時改讀 SDK 環境變數）。屬於機密值                        |
| `llm.provider`                | `openai-compatible` | 內建：`openai-compatible`、`openai`、`anthropic`、`azure`、`google`；其餘由模組註冊 |
| `llm.timeoutSeconds`          | 120                 | 等模型完成一次回答的秒數                                                            |
| `llm.requestsPerMinute`       | 無上限              | 所有共用資料庫的後端，每分鐘對這個模型最多呼叫幾次                                  |
| `llm.auth.type`               | 無                  | `oauth2-client-credentials`。不能與 `apiKey` 同時設定                               |
| `llm.auth.refreshSkewSeconds` | 60                  | 存取權杖到期前幾秒先更新                                                            |
| `llm.reasoning`               | `false`             | 顯示推理強度選項，並接受這個模型的 `reasoningEffort`                                |
| `llm.contextWindow`           | 無                  | 有設時，context 用量計用這個 token 數                                               |

其他鍵（`images`、`parallelToolCalls`、`reportUsage`）見[設定參考](../reference/configuration.md)。

## 用繁體中文顯示對話（選用）

外掛內建英文和繁體中文（`zh-TW`）的句子，不用另外註冊。說明、空狀態、訊息和確認問句會翻譯。按鈕、表頭、狀態和其他短標籤維持英文。

app 沒有提供其他語言時，畫面是英文。依你的前端系統設定 app 的語言：

**新前端系統**，寫在 `app-config.yaml`：

```yaml
app:
  extensions:
    - api:app/app-language:
        config:
          availableLanguages: [en, zh-TW]
          defaultLanguage: zh-TW
```

**舊前端系統**，寫在 `packages/app/src/App.tsx`：

```ts
const app = createApp({
  __experimentalTranslations: {
    availableLanguages: ['en', 'zh-TW'],
    defaultLanguage: 'zh-TW',
  },
  // ...
});
```

`defaultLanguage` 是使用者還沒選過語言時用的語言。使用者在 Backstage 的 Settings 頁選語言。

要改文字或加語言時，為這兩個 ref 註冊訊息：`@kwkevinchan/backstage-plugin-ai-chat/alpha` 的 `aiChatTranslationRef`，和 `@kwkevinchan/backstage-plugin-ai-chat-react/alpha` 的 `aiChatReactTranslationRef`。你為 `zh-TW` 註冊的訊息會整份取代內建的，不會合併：漏掉的句子顯示英文。

## 調整訊息排版（選用）

對話訊息讀取以下 CSS 自訂屬性。其他 `@backstage/ui` 元件不讀這些屬性。

| 屬性                                       | 預設值                   | 套用位置                                    |
| ------------------------------------------ | ------------------------ | ------------------------------------------- |
| `--ai-chat-message-font-size`              | `var(--bui-font-size-3)` | 訊息字級                                    |
| `--ai-chat-message-line-height`            | `1.75`                   | 訊息行高；自己送出的訊息在未設定時用 `1.55` |
| `--ai-chat-message-letter-spacing`         | `normal`                 | 訊息字距                                    |
| `--ai-chat-markdown-paragraph-gap`         | `0.8em`                  | 段落、清單、引文與程式碼區塊的上下間距      |
| `--ai-chat-markdown-inline-code-font-size` | `0.88em`                 | 行內程式碼字級；程式碼區塊不使用            |

把覆寫值寫在 app 的樣式表，放在 `:root` 或包住對話畫面的元素上：

```css
:root {
  --ai-chat-message-line-height: 1.9;
  --ai-chat-message-letter-spacing: 0.02em;
}
```

## 出問題時

| 情況                                                                                | 原因與處理方式                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 後端啟動失敗，訊息是 `Missing required config value at 'aiChat'`                    | 設定檔沒有 `aiChat` 區塊。加上步驟 3 的設定                                                                                                                                                                                |
| 後端啟動失敗，訊息是 `Missing required config value at 'aiChat.llm.baseUrl'`        | `openai-compatible` 一定要有 `baseUrl`。補上這個鍵                                                                                                                                                                         |
| 後端啟動失敗，訊息是 `azure models need aiChat.llm.baseUrl`                         | `azure` 一定要有指向 Azure OpenAI `/openai` 端點的 `baseUrl`                                                                                                                                                               |
| 後端啟動失敗，訊息是 `model default: unknown provider amazon-bedrock`               | 內建只提供 `openai-compatible`、`openai`、`anthropic`、`azure`、`google`；其他名稱需改由後端模組註冊                                                                                                                       |
| 後端啟動失敗，訊息是 `aiChat.models.default: the model default is aiChat.llm`       | `aiChat.models` 不能用 `default` 當 id。改用別的 id                                                                                                                                                                        |
| 模型可以回答，但沒有任何工具可用                                                    | 檢查步驟 4 的 `backend.actions.pluginSources` 是否列出提供 action 的外掛                                                                                                                                                   |
| 送出訊息後 Run 失敗，後端記錄出現 `A run failed` 和 `errorName="ModelRequestError"` | 後端連不到模型伺服器，或伺服器回了錯誤。記錄中的 `errorStatus` 是伺服器回的 HTTP 狀態碼。檢查 `baseUrl` 和 `apiKey`                                                                                                        |
| 呼叫 `/api/ai-chat` 回 HTTP 401                                                     | 請求沒有帶 Backstage 使用者的權杖。確認使用者已登入，且 auth 外掛已安裝                                                                                                                                                    |
| 新前端系統啟動時出現 `apiRef{plugin.signal.service}` 的錯誤                         | `@backstage/plugin-app-module-user-settings`（由 `app.packages: all` 自動載入）的 `core.storage` 依賴 `plugin.signal.service`。請同時安裝 `@backstage/plugin-signals` 與 `@backstage/plugin-signals-backend`，或移除該模組 |

---

上一篇：[00 — 本機試跑](00-try-locally.md) ｜ 下一篇：[02 — 設定 Agent](02-configure-agents.md) ｜ 回到[使用手冊索引](README.md)
