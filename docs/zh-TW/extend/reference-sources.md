[English](../../extend/reference-sources.md) | 繁體中文

# 讓使用者在訊息裡引用你的資料

- **主要介面**：`AiChatReferenceSourceBlueprint`（`@kwkevinchan/backstage-plugin-ai-chat-react/alpha`）、`createAiChatReferenceSourcesApi`（`@kwkevinchan/backstage-plugin-ai-chat`）
- **程式位置**：`plugins/ai-chat-react/src/references.ts#AiChatReferenceSourceProps`、`plugins/ai-chat/src/application/referenceSourcesApi.ts#createAiChatReferenceSourcesApi`、`plugins/ai-chat/src/domain/references.ts#referenceOf`

輸入框旁邊有一個「加入引用」選單。使用者選一個來源，畫面打開一個對話框，使用者在裡面選要引用的東西。選好的引用顯示在輸入框上方，和下一則訊息一起送出。這一篇為選單加一個來源。範例的來源列出一個 runbooks 後端外掛的頁面，使用者選一頁，它的摘要就變成一個文字引用。

## 什麼時候用，什麼時候不要用

**什麼時候用**

- 使用者常常要把你的外掛裡的資料交給模型，例如一份 runbook、一個事件、一段 log。
- 這些資料不在軟體目錄裡，或使用者要引用的是一段內容，不是整個實體。

**什麼時候不要用**

- 要引用的是軟體目錄的實體：選單已經有內建的 **Catalog entity** 來源。
- 你要從自己的外掛頁面打開對話，並帶入引用：用 `useAiChatPanel` 的 `references`，見[從你的外掛打開側邊面板並帶入提示](launch-from-your-plugin.md)。
- 模型要自己去讀資料：做一個 Backstage action，讓模型呼叫，見 [03 — 把 Backstage action 做成工具集](../user-guide/03-add-backstage-actions.md)。

## 完整範例

來源放在你的外掛的前端套件裡。套件的 `dependencies` 要有 `@kwkevinchan/backstage-plugin-ai-chat-react` 和 `@backstage/core-plugin-api`。範例假設 runbooks 後端外掛有一個 `GET /pages` 路由，回傳 `{ pages: [{ title, summary, path }] }`。

`src/RunbookPagesSource.tsx`：

```tsx
import { useEffect, useState } from 'react';
import {
  discoveryApiRef,
  fetchApiRef,
  useApi,
} from '@backstage/core-plugin-api';
import type {
  AiChatReferenceSource,
  AiChatReferenceSourceProps,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';

type RunbookPage = { title: string; summary: string; path: string };

function RunbookPages(props: AiChatReferenceSourceProps) {
  const discoveryApi = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);
  const [pages, setPages] = useState<RunbookPage[]>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const base = await discoveryApi.getBaseUrl('runbooks');
      const response = await fetchApi.fetch(`${base}/pages`);
      if (!response.ok) throw new Error(`runbooks: ${response.status}`);
      const body = (await response.json()) as { pages: RunbookPage[] };
      if (!cancelled) setPages(body.pages);
    })().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [discoveryApi, fetchApi]);

  if (failed) return <p>The runbooks could not be read.</p>;
  if (!pages) return <p>Loading…</p>;
  return (
    <ul>
      {pages.map(page => (
        <li key={page.path}>
          {page.title}{' '}
          <button
            type="button"
            onClick={() => {
              props.onAdd([
                {
                  kind: 'text',
                  text: page.summary,
                  title: page.title,
                  url: page.path,
                },
              ]);
              props.onClose();
            }}
          >
            Add
          </button>
        </li>
      ))}
    </ul>
  );
}

export const runbookPagesSource: AiChatReferenceSource = {
  id: 'runbook-pages',
  title: 'Runbook page',
  component: RunbookPages,
};
```

### 新前端系統

`src/alpha.tsx`：

```tsx
import { createFrontendPlugin } from '@backstage/frontend-plugin-api';
import { AiChatReferenceSourceBlueprint } from '@kwkevinchan/backstage-plugin-ai-chat-react/alpha';
import { runbookPagesSource } from './RunbookPagesSource';

export const runbookPagesReference = AiChatReferenceSourceBlueprint.make({
  name: 'runbook-pages',
  params: runbookPagesSource,
});

export default createFrontendPlugin({
  pluginId: 'runbooks',
  extensions: [runbookPagesReference],
});
```

把這個外掛加進 app 的 `features`，或讓 app 自動找到它。

### 舊前端系統

在 app 的 `packages/app/src/apis.ts`（或你放 API factory 的地方）：

```ts
import { createApiFactory } from '@backstage/core-plugin-api';
import { createAiChatReferenceSourcesApi } from '@kwkevinchan/backstage-plugin-ai-chat';
import { aiChatReferenceSourcesApiRef } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { runbookPagesSource } from './RunbookPagesSource';

export const referenceSourcesApi = createApiFactory({
  api: aiChatReferenceSourcesApiRef,
  deps: {},
  factory: () => createAiChatReferenceSourcesApi([runbookPagesSource]),
});
```

把 `referenceSourcesApi` 放進 `createApp` 的 `apis`。

## 逐段說明

### 來源

`AiChatReferenceSource` 有三個欄位：

| 欄位        | 內容                             |
| ----------- | -------------------------------- |
| `id`        | 來源的 id。不能和別的來源相同    |
| `title`     | 選單裡顯示的名稱                 |
| `component` | 使用者在對話框裡選擇時看到的元件 |

- 選單照註冊的順序列出來源。
- 同一個 `id` 註冊兩次時，先註冊的生效。後面的不用，瀏覽器的 console 出現警告。
- `id`、`title` 或 `component` 是空的來源不用，console 出現警告。

### 元件收到什麼

- `onAdd(references)`：把引用加到使用者正在寫的訊息。可以呼叫很多次。
- `onClose()`：關掉對話框。範例在加入後關掉。

### 引用的形狀

`onAdd` 收 `ChatReferenceInput` 的陣列。每個引用是下面兩種之一：

| `kind`   | 欄位                          | 用途                     |
| -------- | ----------------------------- | ------------------------ |
| `entity` | `entityRef`                   | 軟體目錄的一個實體       |
| `text`   | `text`，選填的 `title`、`url` | 一段文字，例如頁面的摘要 |

加入前，對話畫面檢查每個引用：

- `entityRef` 要有 kind，例如 `component:default/payments`。沒有 kind 的引用不加入，console 出現警告。實體參照被改成小寫，沒有 namespace 時補上 `default`。
- `text` 去掉 NUL 字元。只有空白的文字不加入。
- `text` 超過上限時被截斷，引用標示為截斷。預設上限是 4000 個字元。`title` 最多 200 個字元。
- `url` 要是 `http:`、`https:` 網址，或以 `/` 開頭的路徑，最多 2000 個字元。不符合時，`url` 被丟掉，引用照樣加入。
- 和已經加入的引用相同時，不再加入。
- 一則訊息最多帶 `aiChat.input.references.maxPerMessage` 個引用（1 到 5，預設 5）。超過的不加入，畫面顯示 `A message carries at most N references.`。訊息已經滿了時，選單的項目不能選。

### 送出後

- 引用和訊息一起送到後端，再交給模型。
- 實體引用由後端在寫入訊息前，用使用者的身分讀取一次。實體不存在、使用者不能讀，或軟體目錄來不及回答時，引用紀錄成 `readable: false`，不帶任何內容，訊息照常送出。
- 文字引用照原樣送給模型。不要放密鑰或使用者不該看到的資料。

### 元件出錯

元件丟出錯誤時，對話框顯示 `This source does not work now.`，選單和輸入框照常可以用。

## 怎麼測

直接繪出 `component`，用 `TestApiProvider` 提供 `discoveryApi` 和 `fetchApi`：

```tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TestApiProvider } from '@backstage/test-utils';
import { discoveryApiRef, fetchApiRef } from '@backstage/core-plugin-api';
import { runbookPagesSource } from './RunbookPagesSource';

it('adds the page that the user picks', async () => {
  const onAdd = jest.fn();
  const onClose = jest.fn();
  const fetchApi = {
    fetch: jest.fn(async () => ({
      ok: true,
      json: async () => ({
        pages: [
          {
            title: 'Restart payments',
            summary: 'Drain the pods one at a time.',
            path: '/docs/runbooks/restart-payments',
          },
        ],
      }),
    })),
  };
  const Source = runbookPagesSource.component;
  render(
    <TestApiProvider
      apis={[
        [discoveryApiRef, { getBaseUrl: async (id: string) => `/api/${id}` }],
        [fetchApiRef, { fetch: fetchApi.fetch as unknown as typeof fetch }],
      ]}
    >
      <Source onAdd={onAdd} onClose={onClose} />
    </TestApiProvider>,
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Add' }));
  expect(fetchApi.fetch).toHaveBeenCalledWith('/api/runbooks/pages');
  expect(onAdd).toHaveBeenCalledWith([
    {
      kind: 'text',
      text: 'Drain the pods one at a time.',
      title: 'Restart payments',
      url: '/docs/runbooks/restart-payments',
    },
  ]);
  expect(onClose).toHaveBeenCalled();
});
```

- 測試確認元件讀了正確的路由，`onAdd` 收到一個文字引用，然後對話框關掉。
- 用 `CI=true yarn test` 執行。
- 要確認 blueprint，用 `@backstage/frontend-test-utils` 的 `createExtensionTester`，讀 `AiChatReferenceSourceBlueprint.dataRefs.referenceSource`。做法和[為工具結果畫一張自訂卡片](tool-result-views.md)的第三個測試相同。

## 常見錯誤

| 情況                                        | 原因與處理方式                                                                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 選單裡沒有這個來源                          | 外掛沒有加進 app，或另一個來源用了同一個 `id`。在 console 找 `ai-chat:` 開頭的警告                     |
| 按了加入，輸入框上方沒有引用                | 實體參照沒有 kind，或文字是空的。console 出現 `a reference needs an entity ref with a kind, or a text` |
| 引用加入了，但 `url` 不見了                 | `url` 不是 `http:`、`https:` 網址，也不是以 `/` 開頭的路徑                                             |
| 對話框顯示 `This source does not work now.` | 元件丟出錯誤。把讀取失敗當成一個狀態顯示，不要丟出錯誤                                                 |
| 模型說它讀不到這個實體                      | 實體不存在，或使用者沒有權限讀它。引用是 `readable: false`                                             |
| 舊前端系統只顯示一個外掛的來源              | app 有兩個 `aiChatReferenceSourcesApiRef` 的 factory。合成一個清單                                     |

## 相關

- [15 — 使用對話畫面](../user-guide/15-use-chat.md)
- [設定參考：模型輸入與使用者輸入](../reference/configuration.md#模型輸入與使用者輸入)
- [公開介面](../public-interfaces.md)
- [名詞表](../glossary.md)
