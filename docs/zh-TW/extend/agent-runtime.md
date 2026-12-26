[English](../../extend/agent-runtime.md) | 繁體中文

# 寫一個外部 AgentRuntime 模組

- **主要介面**：`aiChatHarnessExtensionPoint`、`AgentRuntime`（`@kwkevinchan/backstage-plugin-ai-chat-node`）
- **程式位置**：`plugins/ai-chat-node/src/agentRuntime.ts#AgentRuntime`、`plugins/ai-chat-backend/src/application/externalRuntime/ExternalRuntimeRunner.ts#ExternalRuntimeRunner`
- **參考模組**：`plugins/ai-chat-backend-module-example/src/module.ts#aiChatExampleModule`

這一篇寫一個後端模組，註冊一個新的 AgentRuntime。範例的 runtime 叫 `helpdesk`：它把每則使用者訊息送到一個客服系統的 HTTP API，再把答案放回對話。

## 什麼時候用，什麼時候不要用

**什麼時候用**

- 你的組織有一個 Agent 或服務，它自己有模型和工具。內建的 `a2a`、`workflow-webhook`、`dify` 三個 runtime 都不符合它的 API。
- 你要讓對話留在 Backstage：對話、Run、紀錄、權限、分享和保存期限，都由 AI Chat 後端管理。

**什麼時候不要用**

- 對方實作 A2A 協定、收 HTTP POST 的 webhook，或是 Dify App：用現成的模組，見 [11 — 連接外部 AgentRuntime](../user-guide/11-external-runtimes.md)。
- 你只要換模型：用模型供應者，見[接上不是內建的模型供應者](model-provider.md)。
- 你要用 Backstage action、MCP 工具、工具政策或核准：外部 runtime 的 Agent 不能設 `toolsets`、`skills`、`model`、`planning`。用內建迴圈。
- 你只要把一件長工作交出去：用長任務，見[讓外部 worker 驗證授權並回報進度](async-task-worker.md)。

## 完整範例

範例有兩個檔案，放在一個新的後端模組套件裡。套件的 `dependencies` 只需要 `@backstage/backend-plugin-api` 和 `@kwkevinchan/backstage-plugin-ai-chat-node`。要建立套件，在 repo 根目錄執行 `yarn new`，選 `backend-plugin-module`，plugin id 填 `ai-chat`。

`src/helpdeskRuntime.ts`：

```ts
import {
  safeExternalFetch,
  type AgentRuntime,
  type DnsLookupFn,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';

/** The id that `aiChat.agents.<id>.runtime` names. */
export const HELPDESK_RUNTIME_ID = 'helpdesk';

type HelpdeskOptions = {
  baseUrl: string;
  apiKey: string;
  allowHttp: boolean;
  allowPrivateNetwork: boolean;
};

function readOptions(
  raw: Readonly<Record<string, unknown>> | undefined,
): HelpdeskOptions {
  const baseUrl = raw?.baseUrl;
  const apiKey = raw?.apiKey;
  if (typeof baseUrl !== 'string' || baseUrl.trim() === '') {
    throw new Error('helpdesk runtimeOptions.baseUrl must be a URL');
  }
  if (typeof apiKey !== 'string' || apiKey === '') {
    throw new Error('helpdesk runtimeOptions.apiKey must be set');
  }
  return {
    baseUrl: baseUrl.replace(/\/+$/, ''),
    apiKey,
    allowHttp: raw?.allowHttp === true,
    allowPrivateNetwork: raw?.allowPrivateNetwork === true,
  };
}

/**
 * Sends each user message to a helpdesk service and gives its answer back.
 * The helpdesk keeps the conversation; the chat stores only its id.
 */
export function createHelpdeskRuntime(
  deps: { fetch?: typeof fetch; dnsLookup?: DnsLookupFn } = {},
): AgentRuntime {
  const baseFetch = deps.fetch ?? fetch;
  return {
    id: HELPDESK_RUNTIME_ID,
    capabilities: { images: false, insertMessage: false },
    async *runTurn(input) {
      const options = readOptions(input.options);
      const response = await safeExternalFetch(
        baseFetch,
        `${options.baseUrl}/v1/answers`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            conversationId: input.thread?.externalConversationId,
            user: input.context.userEntityRef,
            question: input.message.text,
            ...(input.isFirstTurn &&
              input.context.entitySummary !== undefined && {
                about: input.context.entitySummary,
              }),
          }),
          signal: input.signal,
        },
        {
          label: 'Helpdesk endpoint',
          authHeaders: { authorization: `Bearer ${options.apiKey}` },
          allowHttp: options.allowHttp,
          allowPrivateNetwork: options.allowPrivateNetwork,
          dnsLookup: deps.dnsLookup,
        },
      );
      if (!response.ok) {
        throw new Error(`Helpdesk endpoint answered ${response.status}`);
      }
      const body = (await response.json()) as {
        conversationId?: unknown;
        answer?: unknown;
      };
      if (typeof body.answer !== 'string') {
        throw new Error('Helpdesk endpoint sent no answer');
      }
      if (typeof body.conversationId === 'string') {
        yield {
          type: 'thread.state',
          externalConversationId: body.conversationId,
        };
      }
      yield { type: 'text.delta', text: body.answer };
    },
  };
}
```

`src/module.ts`：

```ts
import { createBackendModule } from '@backstage/backend-plugin-api';
import { aiChatHarnessExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { createHelpdeskRuntime } from './helpdeskRuntime';

/** Registers the external runtime `helpdesk`. */
export const aiChatHelpdeskModule = createBackendModule({
  pluginId: 'ai-chat',
  moduleId: 'helpdesk',
  register(env) {
    env.registerInit({
      deps: { harness: aiChatHarnessExtensionPoint },
      async init({ harness }) {
        harness.addAgentRuntime(createHelpdeskRuntime());
      },
    });
  },
});
```

在 `src/index.ts` 用 `export { aiChatHelpdeskModule as default } from './module';` 匯出模組。在 `packages/backend/src/index.ts` 把模組加在 AI Chat 後端之後：

```ts
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
backend.add(import('backstage-plugin-ai-chat-backend-module-helpdesk'));
```

套件名稱 `backstage-plugin-ai-chat-backend-module-helpdesk` 是範例。用 `yarn new` 產生的名稱。

在 `app-config.yaml` 讓一個 Agent 用這個 runtime：

```yaml
aiChat:
  agents:
    default:
      runtime: helpdesk
      runtimeOptions:
        baseUrl: https://helpdesk.example.com
        apiKey: ${HELPDESK_API_KEY}
```

## 逐段說明

### 註冊

- `aiChatHarnessExtensionPoint` 只給 `pluginId: 'ai-chat'` 的模組用。模組的 `deps` 宣告它，`init` 就收到註冊用的物件。
- `addAgentRuntime` 在後端啟動時檢查 runtime。下面任一情況，後端停止啟動：
  - `id` 不符合 `^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$`（不分大小寫）。
  - `id` 是 `harness`。這個名稱是內建迴圈。
  - 另一個模組已經註冊同一個 `id`。
  - `runTurn` 不是函式，或 `cancel` 有設但不是函式。
- 設定裡的 Agent 用 `runtime` 指定 runtime 的 `id`。沒有模組註冊這個 `id` 時，後端停止啟動。
- 有 `runtime` 的 Agent 不能設 `toolsets`、`skills`、`model`、`planning`。設了的話，後端停止啟動。

### `runTurn` 收到什麼

後端在每個 Run 呼叫一次 `runTurn`。`input` 的欄位：

| 欄位                                                          | 內容                                                                              |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `sessionId`、`runId`、`agentId`                               | 對話、Run 和 Agent 的 id                                                          |
| `message.text`                                                | 使用者這次送出的訊息                                                              |
| `message.attachments`                                         | 圖片附件。`capabilities.images` 不是 `true` 時，後端在 Run 開始前拒絕帶圖片的訊息 |
| `isFirstTurn`                                                 | 之前沒有回答，也沒有存下的外部對話時是 `true`                                     |
| `context.userEntityRef`                                       | 送出訊息的使用者                                                                  |
| `context.page`、`context.entitySummary`、`context.references` | 頁面、實體摘要和引用。後端已經用使用者的身分檢查過權限                            |
| `thread`                                                      | 上一個 Run 用 `thread.state` 存下的內容                                           |
| `options`                                                     | Agent 的 `runtimeOptions`，原樣傳入                                               |
| `signal`                                                      | 使用者停止 Run 時中止。把它傳給 `fetch`                                           |

`options` 是 `Readonly<Record<string, unknown>>`。後端不認識它的欄位，所以 runtime 必須自己檢查。範例在 `readOptions` 檢查。欄位不對時，`runTurn` 丟出錯誤，那個 Run 失敗。後端照常啟動。

### `runTurn` 送回什麼

`runTurn` 是 async generator。它 yield 的事件：

| 事件              | 後端做的事                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| `text.delta`      | 串流到畫面。Run 結束時，所有 `text.delta` 合成一筆 Agent 訊息                                      |
| `reasoning.delta` | 串流到畫面，存成推理紀錄                                                                           |
| `thread.state`    | 記下外部對話的 id、任務 id、`awaitingInput` 和 `state`。Run 成功結束時才寫進資料庫                 |
| `tool.progress`   | 存成一筆工具呼叫紀錄。它只是顯示，後端不執行這個工具，也不詢問核准                                 |
| `artifact`        | 遮蔽敏感欄位後，存成一筆附註                                                                       |
| `async.task`      | 存成一個長任務，Run 停止讀取後面的事件。見[讓外部 worker 驗證授權並回報進度](async-task-worker.md) |

範例的外部服務一次回答完，所以只 yield 一個 `text.delta`。會串流的服務可以 yield 多個。

### 錯誤

- `runTurn` 丟出的錯誤不會送到瀏覽器。畫面只顯示 `The external agent could not complete the request.`
- 後端的 log 只記錄錯誤的名稱，不記錄訊息。所以錯誤訊息不能是排查唯一的線索。外部服務的回應碼要放在你自己的 log 或指標裡。

### 對外連線

- 用 `safeExternalFetch` 連外部服務。它在每次請求前檢查網址：
  - 預設只允許 `https:`。`allowHttp: true` 時才允許 `http:`。
  - 主機名稱解析到私有、本機或保留的網段時，請求被拒絕。`allowPrivateNetwork: true` 時才允許。
  - 遇到轉址時，最多跟隨 3 次（`maxRedirects`）。每次轉址都重新檢查網址。
- `authHeaders` 只送到第一個網址的同一個 origin。轉址到別的 origin 時，這些標頭不送出。
- 範例把 `allowHttp` 和 `allowPrivateNetwork` 放在 `runtimeOptions`，預設是 `false`。只在本機測試時打開。

### 能力

- `capabilities.images` 不是 `true` 時，帶圖片的訊息被拒絕。
- `capabilities.insertMessage` 不是 `true` 時，Run 進行中插入的訊息被拒絕。
- 使用者停止 Run 時，`signal` 中止。runtime 有 `cancel` 函式時，後端也呼叫它，讓外部服務停止工作。

## 怎麼測

`runTurn` 是一般的函式，可以不起後端直接測。範例把 `fetch` 和 `dnsLookup` 當成參數，所以測試不連網路：

```ts
import { createHelpdeskRuntime } from './helpdeskRuntime';

it('answers and keeps the conversation id', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(
      JSON.stringify({ conversationId: 'conv-1', answer: 'Restart it.' }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;
  const runtime = createHelpdeskRuntime({
    fetch: fakeFetch,
    dnsLookup: async () => [{ address: '93.184.215.14', family: 4 }],
  });
  const events = [];
  for await (const event of runtime.runTurn({
    sessionId: 's1',
    runId: 'r1',
    agentId: 'helpdesk',
    message: { text: 'My laptop does not boot' },
    isFirstTurn: true,
    context: { userEntityRef: 'user:default/alice' },
    options: {
      baseUrl: 'https://helpdesk.example.com',
      apiKey: 'test-key',
    },
    signal: new AbortController().signal,
  })) {
    events.push(event);
  }
  expect(events).toEqual([
    { type: 'thread.state', externalConversationId: 'conv-1' },
    { type: 'text.delta', text: 'Restart it.' },
  ]);
  expect(calls[0].url).toBe('https://helpdesk.example.com/v1/answers');
});
```

- `dnsLookup` 回傳一個公開的位址。回傳私有或保留的位址時，`safeExternalFetch` 拒絕請求。
- 用 `CI=true yarn test` 執行。
- 要測註冊，用 `@backstage/backend-test-utils` 的 `startTestBackend`，把 AI Chat 後端和你的模組一起放進 `features`。設定裡的 Agent 用 `runtime: helpdesk`。後端啟動成功，表示 runtime 已註冊，`id` 也合法。

## 常見錯誤

| 情況                                                                             | 原因與處理方式                                                                            |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 後端啟動失敗，訊息是 `... .runtime: unknown runtime helpdesk`                    | 模組沒有加進 `packages/backend/src/index.ts`，或 `runtime` 的值和 `id` 不同               |
| 後端啟動失敗，訊息以 `agent runtime helpdesk` 開頭                               | `id` 是 `harness`、和別的模組重複、不符合 id 的格式，或 `runTurn` 不是函式                |
| 後端啟動失敗，訊息是 `... external runtime helpdesk cannot be combined with ...` | 有 `runtime` 的 Agent 設了 `toolsets`、`skills`、`model` 或 `planning`。拿掉這些欄位      |
| 每個 Run 都失敗，畫面顯示通用的錯誤訊息                                          | `runtimeOptions` 不對，或外部服務回了錯誤。在 `runTurn` 裡記下回應碼                      |
| 本機測試時，請求被拒絕，訊息提到 blocked network address                         | 外部服務在本機或私有網段。只在測試的設定裡設 `allowPrivateNetwork: true`                  |
| 第二則訊息又開了一個新的外部對話                                                 | runtime 沒有 yield `thread.state`，或 Run 失敗了。`thread.state` 只在 Run 成功結束時存下  |
| 憑證出現在設定檔裡                                                               | 用 `${HELPDESK_API_KEY}` 從環境變數帶入。`runtimeOptions.apiKey` 是密鑰欄位，不送到瀏覽器 |

## 相關

- [11 — 連接外部 AgentRuntime](../user-guide/11-external-runtimes.md)
- [設定參考：外部 AgentRuntime 的 `runtimeOptions`](../reference/configuration.md#外部-agentruntime-的-runtimeoptions)
- [公開介面](../public-interfaces.md)
- [名詞表](../glossary.md)
