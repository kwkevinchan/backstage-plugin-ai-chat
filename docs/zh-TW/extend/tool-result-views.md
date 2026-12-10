[English](../../extend/tool-result-views.md) | 繁體中文

# 為工具結果畫一張自訂卡片

- **主要介面**：`AiChatToolResultBlueprint`（`@kwkevinchan/backstage-plugin-ai-chat-react/alpha`）、`createAiChatToolResultsApi`（`@kwkevinchan/backstage-plugin-ai-chat`）
- **程式位置**：`plugins/ai-chat-react/src/toolResults.ts#AiChatToolResultProps`、`plugins/ai-chat/src/application/toolResultsApi.ts#createAiChatToolResultsApi`、`plugins/ai-chat/src/ui/ToolResult.tsx#ToolResult`

模型呼叫一個工具後，對話畫面顯示一列工具呼叫，有標題、狀態和工具的 id。展開這一列，可以看到輸入和輸出。要核准的呼叫顯示成核准卡片。這一篇為一個 Backstage action 加一個結果元件。結果元件顯示在那一列或核准卡片的下面，用你的外掛的畫面呈現輸出。範例為 `deployments:list-deployments` 畫一張部署表格。

## 什麼時候用，什麼時候不要用

**什麼時候用**

- 你的外掛提供一個 Backstage action，它的輸出有固定的結構，用表格、連結或狀態標籤比 JSON 好讀。
- 你要在對話裡用和外掛頁面相同的畫面呈現資料。

**什麼時候不要用**

- 輸出是一段短文字：展開工具呼叫列就看得到。
- 工具是長任務的派出 action：用 `asyncTaskToolResultBlueprints` 或 `asyncTaskToolResults` 顯示進度卡片，見 [10 — 把長任務交給 Temporal 或 A2A](../user-guide/10-async-tasks.md)。
- 你要在卡片裡做寫入，例如重新部署：結果元件只顯示已經發生的事。寫入要另做一個 action，讓模型呼叫，並經過工具政策和核准。

## 完整範例

結果元件放在你的外掛的前端套件裡。套件的 `dependencies` 要有 `@kwkevinchan/backstage-plugin-ai-chat-react`。

`src/DeploymentsResult.tsx`：

```tsx
import {
  AiChatSafeLink,
  type AiChatToolResult,
  type AiChatToolResultProps,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';

type Deployment = {
  service: string;
  version: string;
  environment: string;
  url?: unknown;
};

// The output comes from the action and the model: check every field.
function deploymentsOf(output: unknown): Deployment[] | undefined {
  const list = (output as { deployments?: unknown } | null)?.deployments;
  if (!Array.isArray(list)) return undefined;
  const valid = list.every(
    item =>
      typeof item?.service === 'string' &&
      typeof item?.version === 'string' &&
      typeof item?.environment === 'string',
  );
  return valid ? (list as Deployment[]) : undefined;
}

function DeploymentsTable(props: AiChatToolResultProps) {
  if (props.status !== 'complete') return null;
  const deployments = deploymentsOf(props.output);
  if (!deployments) return null;
  return (
    <table aria-label="Deployments">
      <thead>
        <tr>
          <th>Service</th>
          <th>Version</th>
          <th>Environment</th>
        </tr>
      </thead>
      <tbody>
        {deployments.map(item => (
          <tr key={`${item.service}-${item.environment}`}>
            <td>
              <AiChatSafeLink href={item.url}>{item.service}</AiChatSafeLink>
            </td>
            <td>{item.version}</td>
            <td>{item.environment}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export const deploymentsResult: AiChatToolResult = {
  actionId: 'deployments:list-deployments',
  component: DeploymentsTable,
};
```

### 新前端系統

`src/alpha.tsx`：

```tsx
import { createFrontendPlugin } from '@backstage/frontend-plugin-api';
import { AiChatToolResultBlueprint } from '@kwkevinchan/backstage-plugin-ai-chat-react/alpha';
import { deploymentsResult } from './DeploymentsResult';

export const listDeploymentsResult = AiChatToolResultBlueprint.make({
  name: 'list-deployments',
  params: deploymentsResult,
});

export default createFrontendPlugin({
  pluginId: 'deployments',
  extensions: [listDeploymentsResult],
});
```

把這個外掛加進 app 的 `features`，或讓 app 自動找到它。AI Chat 的前端外掛也要安裝。

### 舊前端系統

在 app 的 `packages/app/src/apis.ts`（或你放 API factory 的地方）：

```ts
import { createApiFactory } from '@backstage/core-plugin-api';
import { createAiChatToolResultsApi } from '@kwkevinchan/backstage-plugin-ai-chat';
import { aiChatToolResultsApiRef } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { deploymentsResult } from './DeploymentsResult';

export const toolResultsApi = createApiFactory({
  api: aiChatToolResultsApiRef,
  deps: {},
  factory: () => createAiChatToolResultsApi([deploymentsResult]),
});
```

把 `toolResultsApi` 放進 `createApp` 的 `apis`。

## 逐段說明

### 對到哪個工具

- `actionId` 是工具的 id。Backstage action 的 id 是 `<plugin id>:<action 名稱>`，和設定 `aiChat.toolsets.<id>.actions` 時寫的相同。
- 一個 `actionId` 只用一個元件。同一個 `actionId` 註冊兩次時，先註冊的生效。後面的不用，瀏覽器的 console 出現警告。
- 對話自己的工具 `update_plan` 和 `load_skill` 有自己的畫面。為它們註冊的元件不用，console 出現警告。

### 元件收到什麼

`AiChatToolResultProps`：

| 欄位        | 內容                                                                          |
| ----------- | ----------------------------------------------------------------------------- |
| `actionId`  | 工具的 id                                                                     |
| `input`     | 模型給的輸入                                                                  |
| `status`    | `running`、`complete`、`failed`、`denied` 或 `unknown`                        |
| `output`    | 只有 `complete` 時有值：action 的輸出                                         |
| `errorText` | 只有 `failed` 和 `unknown` 時有值                                             |
| `readOnly`  | 過期的對話和別人分享的對話是 `true`。元件只顯示收到的資料，不自己送請求       |

狀態怎麼來：

| 工具呼叫的狀態           | `status`   |
| ------------------------ | ---------- |
| 已允許、執行中           | `running`  |
| 完成                     | `complete` |
| 失敗                     | `failed`   |
| 被使用者拒絕、被政策擋下 | `denied`   |
| 結果不明                 | `unknown`  |
| 等待核准、沒有執行       | 不顯示元件 |

### 檢查輸出

`output` 的型別是 `unknown`。它來自 action，但經過後端處理：

- 輸出超過後端的上限時，它變成 `{ text, originalLength }`：JSON 的前段和完整長度。
- 管理者隱藏的欄位變成字串 `[redacted]`。

所以元件要檢查每個欄位。範例的 `deploymentsOf` 在結構不對時回傳 `undefined`，元件就不顯示。展開工具呼叫列，仍然看得到原始輸出。

### 連結

- 用 `AiChatSafeLink` 顯示輸出裡的網址。它只把 `http:`、`https:`、`mailto:` 做成連結。其他網址，例如 `javascript:`，顯示成一般文字。
- 連結在新分頁開啟。

### 元件出錯

- 元件丟出錯誤時，對話畫面不壞。這個元件不顯示，工具呼叫列照常顯示，console 出現警告。
- 狀態改變時，例如從 `running` 變成 `complete`，畫面重新試一次這個元件。

### 註冊

- 新前端系統：`AiChatToolResultBlueprint.make` 產生一個 extension，接在 `api:ai-chat/tool-results` 的 `toolResults` 輸入。`name` 是這個 extension 的名稱。
- 舊前端系統：`createAiChatToolResultsApi` 建立結果元件 API，取代 `aiChatToolResultsApiRef` 的預設值。一個 app 只有一個 factory，所以所有外掛的結果元件放在同一個清單裡。

## 怎麼測

直接繪出 `component`，不需要對話畫面：

```tsx
import { render, screen } from '@testing-library/react';
import { createExtensionTester } from '@backstage/frontend-test-utils';
import { AiChatToolResultBlueprint } from '@kwkevinchan/backstage-plugin-ai-chat-react/alpha';
import { deploymentsResult } from './DeploymentsResult';
import { listDeploymentsResult } from './deploymentsAlpha';

const Result = deploymentsResult.component;

it('shows the deployments of a complete call', () => {
  render(
    <Result
      actionId="deployments:list-deployments"
      input={{}}
      status="complete"
      output={{
        deployments: [
          {
            service: 'payments',
            version: '1.4.2',
            environment: 'production',
            url: 'javascript:alert(1)',
          },
        ],
      }}
    />,
  );
  expect(screen.getByRole('table', { name: 'Deployments' })).toBeTruthy();
  expect(screen.getByText('1.4.2')).toBeTruthy();
  expect(screen.queryByRole('link')).toBeNull();
});

it('shows nothing for a running call or an output it does not know', () => {
  const { container, rerender } = render(
    <Result
      actionId="deployments:list-deployments"
      input={{}}
      status="running"
    />,
  );
  expect(container.innerHTML).toBe('');
  rerender(
    <Result
      actionId="deployments:list-deployments"
      input={{}}
      status="complete"
      output={{ text: '{"deployments":[', originalLength: 90000 }}
    />,
  );
  expect(container.innerHTML).toBe('');
});

it('gives the result to the chat through the blueprint', () => {
  const tester = createExtensionTester(listDeploymentsResult);
  expect(tester.get(AiChatToolResultBlueprint.dataRefs.toolResult)).toEqual(
    deploymentsResult,
  );
});
```

- 第一個測試確認表格出現，而且不安全的網址沒有變成連結。
- 第二個測試確認執行中的呼叫和被截斷的輸出不顯示元件。
- 第三個測試用 `@backstage/frontend-test-utils` 的 `createExtensionTester`，確認 blueprint 把同一個結果交給對話。
- 用 `CI=true yarn test` 執行。

## 常見錯誤

| 情況                                              | 原因與處理方式                                                                                         |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 卡片沒有出現                                      | `actionId` 和工具的 id 不同，外掛沒有加進 app，或呼叫還在等待核准。在 console 找 `ai-chat:` 開頭的警告 |
| console 出現 `is registered already`              | 兩個外掛為同一個 `actionId` 註冊元件。只留一個                                                         |
| console 出現 `the result component for ... failed` | 元件丟出錯誤。通常是沒有檢查 `output` 的結構                                                           |
| 輸出很長時，卡片消失                              | 輸出被截斷成 `{ text, originalLength }`。在元件裡處理這個形狀，或讓 action 回傳較短的輸出              |
| 舊前端系統只顯示一個外掛的卡片                    | app 有兩個 `aiChatToolResultsApiRef` 的 factory。合成一個清單                                          |
| 在分享的對話裡，元件送出請求失敗                  | 檢查 `readOnly`。是 `true` 時，不送請求                                                                |

## 相關

- [03 — 把 Backstage action 做成工具集](../user-guide/03-add-backstage-actions.md)
- [15 — 使用對話畫面](../user-guide/15-use-chat.md)
- [公開介面](../public-interfaces.md)
- [名詞表](../glossary.md)
