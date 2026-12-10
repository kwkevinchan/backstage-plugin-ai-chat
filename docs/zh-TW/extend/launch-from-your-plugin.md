[English](../../extend/launch-from-your-plugin.md) | 繁體中文

# 從你的外掛打開側邊面板並帶入提示

- **主要介面**：`useAiChatPanel`、`AiChatLauncher`（`@kwkevinchan/backstage-plugin-ai-chat-react`）
- **程式位置**：`plugins/ai-chat-react/src/application/useAiChatPanel.ts#useAiChatPanel`、`plugins/ai-chat-react/src/ui/AiChatLauncher.tsx#AiChatLauncher`、`plugins/ai-chat/src/domain/panel.ts#applyLaunch`、`plugins/ai-chat/src/domain/launch.ts#launchContextOf`

AI Chat 的側邊面板可以從任何頁面打開。這一篇在你的外掛裡加按鈕，讓使用者打開面板，並帶入一個提示、一個實體或幾個引用。範例是一個 CI 外掛的卡片，顯示一個實體最近一次失敗的建置。卡片有兩個按鈕：一個直接問原因，一個把 log 當成引用，讓使用者自己寫問題。

## 什麼時候用，什麼時候不要用

**什麼時候用**

- 你的外掛頁面上有一個使用者常常要問的問題，例如「這次建置為什麼失敗」。
- 你要把頁面上的資料交給對話，但讓使用者看過再送出。

**什麼時候不要用**

- 你要在輸入框的「加入引用」選單加一個來源：用引用來源，見[讓使用者在訊息裡引用你的資料](reference-sources.md)。
- 你要在沒有使用者操作時送出訊息：面板只在使用者按下按鈕後打開。不要在頁面載入時呼叫 `open`。
- 你要用程式和後端對話：用 `aiChatApiRef` 或後端的 HTTP 路由。

## 完整範例

卡片放在你的外掛的前端套件裡。套件的 `dependencies` 要有 `@kwkevinchan/backstage-plugin-ai-chat-react`、`@backstage/catalog-model`、`@backstage/plugin-catalog-react`。你的外掛不用依賴 `@kwkevinchan/backstage-plugin-ai-chat`。

`src/BuildFailureCard.tsx`：

```tsx
import { stringifyEntityRef } from '@backstage/catalog-model';
import { useEntity } from '@backstage/plugin-catalog-react';
import {
  AiChatLauncher,
  useAiChatPanel,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';

/** A card of a CI plugin: the last failed build of the entity. */
export function BuildFailureCard(props: { log: string; buildUrl: string }) {
  const { entity } = useEntity();
  const entityRef = stringifyEntityRef(entity);
  const { open } = useAiChatPanel();

  return (
    <section aria-label="Last failed build">
      <pre>{props.log}</pre>
      <AiChatLauncher
        entityRef={entityRef}
        prompt="Why did the last build of this service fail?"
      >
        Ask AI chat
      </AiChatLauncher>
      <button
        type="button"
        onClick={() =>
          open({
            prompt: 'Explain this build log.',
            references: [
              { kind: 'entity', entityRef },
              {
                kind: 'text',
                text: props.log,
                title: 'Build log',
                url: props.buildUrl,
              },
            ],
          })
        }
      >
        Explain the log
      </button>
    </section>
  );
}
```

卡片要放在實體頁上，`useEntity` 才讀得到實體。

## 逐段說明

### 兩種做法

| 做法             | 用途                                                                  |
| ---------------- | --------------------------------------------------------------------- |
| `AiChatLauncher` | 一個按鈕。按下時打開面板，帶入它的 `prompt`、`entityRef`、`references` |
| `useAiChatPanel` | 一個 hook。回傳 `isOpen`、`open`、`close`，用在你自己的按鈕或選單上    |

`AiChatLauncher` 的 `children` 是按鈕的文字，預設是 `Ask AI chat`。它有 `aria-expanded`，值是面板是否打開。`className` 傳給按鈕。

### `open` 的參數

`open(request)` 的 `request` 是 `AiChatLaunchRequest`：

| 欄位         | 效果                                                                              |
| ------------ | --------------------------------------------------------------------------------- |
| `prompt`     | 開一個新對話，馬上送出這段文字                                                    |
| `entityRef`  | 這個實體跟著面板的訊息送出，當成使用者所在頁面的實體                              |
| `references` | 加到輸入框上方的引用。使用者可以在送出前移除                                      |

各欄位的組合：

| 帶了什麼                            | 結果                                                                         |
| ----------------------------------- | ---------------------------------------------------------------------------- |
| 只有 `prompt`                       | 開一個新對話，馬上送出                                                       |
| `prompt` 和 `references`            | 開一個新對話。`prompt` 放在輸入框裡，不送出。使用者按送出                    |
| 只有 `entityRef`                    | 面板打開，目前的對話留著。之後的訊息帶這個實體                               |
| 只有 `references`                   | 面板打開，目前的對話留著。引用加到輸入框上方                                 |
| 什麼都沒帶                          | 面板打開，目前的對話和上一次帶入的內容留著                                   |

- `prompt` 前後的空白被去掉。只有空白時，當成沒有 `prompt`。
- `entityRef` 不是合法的實體參照時，被丟掉。
- `entityRef` 不會把對話綁到這個實體。它只是面板訊息的頁面資訊，優先於使用者目前所在頁面的實體。
- `references` 的檢查和上限，和引用來源的 `onAdd` 相同，見[讓使用者在訊息裡引用你的資料](reference-sources.md)。

範例的第一個按鈕帶 `prompt` 和 `entityRef`，所以馬上問。第二個按鈕帶 `references`，所以使用者先看到 log 和提示，再決定要不要送出。

### 沒有 AI Chat 外掛時

- `useAiChatPanel` 的 `open` 和 `close` 什麼都不做，`isOpen` 一直是 `false`。
- `AiChatLauncher` 不顯示任何東西。

所以你的外掛可以放這些按鈕，不管 app 有沒有安裝 AI Chat。範例的第二個按鈕是你自己的按鈕，它在沒有 AI Chat 時仍然顯示。要隱藏它，用 `useApiHolder().get(aiChatPanelApiRef)` 檢查 API 是否存在。

### app 要做的事

- 新前端系統：AI Chat 的前端外掛提供 `app-root-element:ai-chat/panel`，面板自動放在 app 裡。
- 舊前端系統：app 要在 `AppRouter` 裡放 `<AiChatPanel />`，見 [01 — 安裝前後端與連接模型](../user-guide/01-install-and-connect.md)。沒有放時，`open` 改變面板的狀態，但畫面上沒有面板。

## 怎麼測

用 `TestApiProvider` 提供一個假的 `aiChatPanelApiRef`，檢查 `open` 收到什麼：

```tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TestApiProvider } from '@backstage/test-utils';
import { EntityProvider } from '@backstage/plugin-catalog-react';
import {
  aiChatPanelApiRef,
  type AiChatPanelApi,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { BuildFailureCard } from './BuildFailureCard';

const entity = {
  apiVersion: 'backstage.io/v1alpha1',
  kind: 'Component',
  metadata: { name: 'payments', namespace: 'default' },
};

function renderCard(apis: Array<[typeof aiChatPanelApiRef, AiChatPanelApi]>) {
  return render(
    <TestApiProvider apis={apis}>
      <EntityProvider entity={entity}>
        <BuildFailureCard
          log="error TS2304"
          buildUrl="https://ci.example.com/builds/7"
        />
      </EntityProvider>
    </TestApiProvider>,
  );
}

it('opens the panel with a prompt and the entity', async () => {
  const panel: AiChatPanelApi = {
    isOpen: () => false,
    open: jest.fn(),
    close: jest.fn(),
    subscribe: () => () => {},
  };
  renderCard([[aiChatPanelApiRef, panel]]);
  await userEvent.click(screen.getByRole('button', { name: 'Ask AI chat' }));
  expect(panel.open).toHaveBeenCalledWith({
    prompt: 'Why did the last build of this service fail?',
    entityRef: 'component:default/payments',
  });
  await userEvent.click(
    screen.getByRole('button', { name: 'Explain the log' }),
  );
  expect(panel.open).toHaveBeenLastCalledWith({
    prompt: 'Explain this build log.',
    references: [
      { kind: 'entity', entityRef: 'component:default/payments' },
      {
        kind: 'text',
        text: 'error TS2304',
        title: 'Build log',
        url: 'https://ci.example.com/builds/7',
      },
    ],
  });
});

it('shows no launcher without the chat plugin', () => {
  renderCard([]);
  expect(screen.queryByRole('button', { name: 'Ask AI chat' })).toBeNull();
});
```

- 第一個測試確認兩個按鈕送出的 `request`。
- 第二個測試確認沒有 AI Chat 時，`AiChatLauncher` 不顯示。
- 用 `CI=true yarn test` 執行。

## 常見錯誤

| 情況                                         | 原因與處理方式                                                                          |
| -------------------------------------------- | --------------------------------------------------------------------------------------- |
| 按鈕沒有出現                                 | app 沒有安裝 AI Chat 的前端外掛。`AiChatLauncher` 在這時不顯示                          |
| 按了按鈕，沒有面板                           | 舊前端系統的 app 沒有放 `<AiChatPanel />`                                               |
| 提示沒有送出，停在輸入框                     | 這次也帶了 `references`。這是預期的行為：使用者看過引用再送出                           |
| 提示送到了原本的對話                         | `prompt` 是空的或只有空白。有 `prompt` 時，面板一定開新對話                             |
| 對話沒有出現在實體頁的分頁裡                 | `entityRef` 不會把對話綁到實體。它只是訊息的頁面資訊                                    |
| `useEntity` 丟出錯誤                         | 卡片不在實體頁上。把實體參照當成 prop 傳入，或只把卡片放在實體頁                        |

## 相關

- [04 — 使用主頁、側邊面板與實體頁分頁](../user-guide/04-use-chat-panel-and-entity-tab.md)
- [01 — 安裝前後端與連接模型](../user-guide/01-install-and-connect.md)
- [公開介面](../public-interfaces.md)
- [名詞表](../glossary.md)
