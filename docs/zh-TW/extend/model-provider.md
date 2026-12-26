[English](../../extend/model-provider.md) | 繁體中文

# 接上不是內建的模型供應者

- **主要介面**：`AiChatModelProviders`、`ModelProviderFactory`（`@kwkevinchan/backstage-plugin-ai-chat-node`）
- **程式位置**：`plugins/ai-chat-node/src/modelProvider.ts#ModelProviderFactory`、`plugins/ai-chat-backend/src/adapters/backstage/AiChatHarnessRegistry.ts#addModelProvider`、`plugins/ai-chat-backend/src/wiring/models.ts#asLanguageModel`

AI Chat 後端內建五個模型供應者：`openai-compatible`（預設）、`openai`、`anthropic`、`azure` 與 `google`。這一篇寫一個後端模組，註冊其他模型供應者（例如 Amazon Bedrock 或企業自訂閘道）。設定裡的模型用 `provider` 指定它。

## 什麼時候用，什麼時候不要用

**什麼時候用**

- 模型伺服器不在內建的五種供應者（`openai-compatible`、`openai`、`anthropic`、`azure`、`google`）之內，而且 Vercel AI SDK 有它的供應者套件。範例 A 用 `@ai-sdk/amazon-bedrock`。
- 模型伺服器是 OpenAI 相容的 API，但每個請求要多帶一個固定的標頭，或要其他 `openai-compatible` 沒有的設定。範例 B 用 `@ai-sdk/openai-compatible` 加上一個標頭。

**什麼時候不要用**

- 模型伺服器是 OpenAI、Anthropic、Azure OpenAI、Google Gemini，或只要 `baseUrl` 和 `apiKey` 的 OpenAI 相容伺服器：直接在 `app-config.yaml` 使用內建供應者即可，見 [01 — 安裝前後端與連接模型](../user-guide/01-install-and-connect.md)。
- 對方是一個完整的 Agent，自己有工具和對話：用外部 runtime，見[寫一個外部 AgentRuntime 模組](agent-runtime.md)。
- 模型沒有 AI SDK 的供應者套件：在模組裡用 `addModelClient` 註冊一個 `ModelClient`。`plugins/ai-chat-backend-module-example/src/module.ts#aiChatExampleModule` 有一個例子。

## 完整範例

### 範例 A：Amazon Bedrock

套件的 `dependencies`：`@backstage/backend-plugin-api`、`@kwkevinchan/backstage-plugin-ai-chat-node`、`@ai-sdk/amazon-bedrock`（4.x）。

`src/module.ts`：

```ts
import { createBackendModule } from '@backstage/backend-plugin-api';
import { createAmazonBedrock } from '@ai-sdk/amazon-bedrock';
import { aiChatHarnessExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';

/** Registers the model provider `amazon-bedrock`. */
export const aiChatBedrockModule = createBackendModule({
  pluginId: 'ai-chat',
  moduleId: 'amazon-bedrock',
  register(env) {
    env.registerInit({
      deps: { harness: aiChatHarnessExtensionPoint },
      async init({ harness }) {
        harness.addModelProvider('amazon-bedrock', settings =>
          createAmazonBedrock({
            ...(settings.apiKey !== undefined && { apiKey: settings.apiKey }),
            ...(settings.baseUrl !== undefined && {
              baseURL: settings.baseUrl,
            }),
          }).languageModel(settings.model),
        );
      },
    });
  },
});
```

設定：

```yaml
aiChat:
  llm:
    provider: amazon-bedrock
    model: anthropic.claude-sonnet-4-5-20250929-v1:0
    apiKey: ${AWS_BEARER_TOKEN_BEDROCK}
```

`model` 的值是範例。用供應者文件列出的模型名稱。

### 範例 B：要多帶一個標頭的閘道

套件的 `dependencies`：`@backstage/backend-plugin-api`、`@kwkevinchan/backstage-plugin-ai-chat-node`、`@ai-sdk/openai-compatible`。

`src/module.ts`：

```ts
import {
  coreServices,
  createBackendModule,
} from '@backstage/backend-plugin-api';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { aiChatHarnessExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';

/**
 * Registers the model provider `team-gateway`: an OpenAI-compatible gateway
 * that also needs the header `x-team`.
 */
export const aiChatTeamGatewayModule = createBackendModule({
  pluginId: 'ai-chat',
  moduleId: 'team-gateway',
  register(env) {
    env.registerInit({
      deps: {
        harness: aiChatHarnessExtensionPoint,
        config: coreServices.rootConfig,
      },
      async init({ harness, config }) {
        const team = config.getString('teamGateway.team');
        harness.addModelProvider('team-gateway', settings => {
          if (!settings.baseUrl) {
            throw new Error('team-gateway needs baseUrl');
          }
          return createOpenAICompatible({
            name: 'team-gateway',
            baseURL: settings.baseUrl,
            ...(settings.apiKey !== undefined && { apiKey: settings.apiKey }),
            headers: { 'x-team': team },
            includeUsage: settings.reportUsage !== false,
          }).chatModel(settings.model);
        });
      },
    });
  },
});
```

設定：

<!-- check-docs: skip-config -->

```yaml
teamGateway:
  team: platform
aiChat:
  llm:
    provider: team-gateway
    baseUrl: https://llm-gateway.example.com/v1
    model: team-model
    apiKey: ${LLM_GATEWAY_KEY}
```

`teamGateway.team` 是範例模組自己的設定鍵，不在 AI Chat 的設定 schema 裡。你的模組要在自己套件的 `config.d.ts` 宣告它。

兩個範例都要在 `packages/backend/src/index.ts` 加在 AI Chat 後端之後，方法和[寫一個外部 AgentRuntime 模組](agent-runtime.md)相同。

## 逐段說明

### 註冊

`addModelProvider(name, factory)` 在後端啟動時檢查。下面任一情況，後端停止啟動：

- `name` 不符合 `^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$`（不分大小寫）。
- `name` 是內建的供應者名稱之一（`openai-compatible`、`openai`、`anthropic`、`azure`、`google`）。
- 另一個模組已經註冊同一個 `name`。
- `factory` 不是函式。

### 工廠什麼時候被呼叫

- 後端啟動時，對每個設定的模型呼叫一次工廠：`aiChat.llm` 一次，`aiChat.models` 的每個模型各一次。每個 Run 不會再呼叫。
- 設定的模型用了一個沒有註冊的 `provider` 時，後端停止啟動。訊息是 `model <id>: unknown provider <name>`。
- 工廠丟出的錯誤也讓後端停止啟動。範例 B 在沒有 `baseUrl` 時丟出錯誤，所以設定錯誤在啟動時就出現。
- `baseUrl` 在設定解析階段對 `openai-compatible` 必填，並由內建的 `azure` 工廠檢查必填。其他供應者的 `baseUrl` 可以不設，由工廠決定怎麼用。

### 工廠收到什麼

`settings` 是 `ModelProviderSettings`：

| 欄位                | 來源                                        |
| ------------------- | ------------------------------------------- |
| `model`             | 模型設定的 `model`                          |
| `apiKey`            | 模型設定的 `apiKey`。沒有設時是 `undefined` |
| `baseUrl`           | 模型設定的 `baseUrl`，結尾的 `/` 已經去掉   |
| `reportUsage`       | 模型設定的 `reportUsage`                    |
| `parallelToolCalls` | 模型設定的 `parallelToolCalls`              |

`timeoutSeconds`、`images`、`requestsPerMinute` 不傳給工廠。後端自己處理這三個欄位，和供應者無關。

### 工廠回傳什麼

- 工廠要回傳一個 AI SDK 的 language model，例如 `createAmazonBedrock(...).languageModel(...)` 或 `createOpenAICompatible(...).chatModel(...)` 的回傳值。
- 後端檢查回傳值有 `doStream` 函式。沒有時，後端停止啟動。訊息是 `model provider <name> must return an AI SDK language model`。
- 供應者套件的版本要和後端的 `ai` 套件相容。後端用 `ai` 7 和 `@ai-sdk/openai-compatible` 3，它們實作 language model 規格 `v4`。範例 A 的 `@ai-sdk/amazon-bedrock` 4.x 也實作 `v4`。

### 安全

- 模型的 `baseUrl` 不做私有網段檢查。由管理者負責設定可信的端點。
- `apiKey` 是密鑰欄位，不送到瀏覽器。用環境變數帶入。
- 範例 B 的標頭值從設定讀取。不要把憑證寫在程式碼裡。

### 串流的結束

內建客戶端（`openai-compatible`、`openai`、`azure`、`google`、`anthropic`）讀取供應者的結束原因，並送出一個 `finish` 片段：`stop`、`length`、`content_filter`、`tool_calls` 或 `other`。伺服器有送 `x-request-id` 時，片段上的 `requestId` 就是那個標頭。

串流在供應者回報結束之前就關上時，Run 失敗。存下來的結束原因是 `model_interrupted`。這包含內建的 OpenAI、Azure、Google、Anthropic 客戶端，以及 `openai-compatible`。自訂的 `ModelClient` 若從不送 `finish` 片段，行為和以前一樣：少了 finish 不是失敗，也不是被截斷的回答。

供應者用 `length` 或 `content-filter` 截斷、而且有文字時，文字會留下。Run 以 `output_limit` 或 `content_filter` 完成。那一次回答裡的工具呼叫會寫進紀錄，並以無效結果結束。它們不會執行。

自訂 `ModelClient` 的呼叫失敗時，丟出錯誤。要記錄原因，就在錯誤的 `reason` 屬性放一個 `ModelFailureReason` 的值，例如 `rate_limited`。Run 會存下 `model_rate_limited`，頁面顯示那個原因的固定句子。其他錯誤存下的結束原因是 `error`。錯誤的訊息不會送到瀏覽器。

## 怎麼測

用 `@backstage/backend-test-utils` 的 `startTestBackend`，把 AI Chat 後端和你的模組一起放進 `features`。設定 `aiChat.llm.provider` 為你的供應者名稱，`baseUrl` 指向測試用的 HTTP 伺服器。然後：

1. 用 `POST /api/ai-chat/sessions` 建立對話。
2. 用 `POST /api/ai-chat/sessions/<對話 id>/runs` 送出一則訊息。
3. 檢查測試伺服器收到的請求。範例 B 要檢查：標頭 `x-team` 是 `platform`，`authorization` 是 `Bearer <apiKey>`，本文的 `model` 是設定的 `model`。
4. 檢查回應串流裡有測試伺服器回答的文字。

也要測失敗的情況：設定一個沒有註冊的 `provider`，確認 `startTestBackend` 失敗，訊息有 `unknown provider`。

## 常見錯誤

| 情況                                                                             | 原因與處理方式                                                                                          |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 後端啟動失敗，訊息是 `model default: unknown provider amazon-bedrock`            | 模組沒有加進 `packages/backend/src/index.ts`，或 `provider` 的值和註冊的名稱不同                        |
| 後端啟動失敗，訊息是 `... must return an AI SDK language model`                  | 工廠回傳了供應者物件，不是 model。呼叫 `.languageModel(settings.model)` 或 `.chatModel(settings.model)` |
| 後端啟動失敗，訊息是 `model provider <name> is a built-in provider` 或 `default` | 換一個不在五種內建供應者（`openai-compatible`、`openai`、`anthropic`、`azure`、`google`）中的名稱       |
| 型別檢查失敗，或第一次呼叫模型就失敗                                             | 供應者套件的版本和後端的 `ai` 不相容。選實作規格 `v4` 的版本                                            |
| 回答裡沒有 token 用量                                                            | 供應者沒有回報用量，或工廠沒有照 `reportUsage` 設定。範例 B 用 `includeUsage` 傳入                      |
| 憑證出現在設定檔裡                                                               | 用 `${AWS_BEARER_TOKEN_BEDROCK}` 這類環境變數帶入                                                       |

## 相關

- [01 — 安裝前後端與連接模型](../user-guide/01-install-and-connect.md)
- [設定參考：模型](../reference/configuration.md#模型)
- [公開介面](../public-interfaces.md)
- [名詞表](../glossary.md)
