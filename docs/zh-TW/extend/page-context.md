[English](../../extend/page-context.md) | 繁體中文

# 從你的外掛提供頁面上下文

- **主要介面**：`useAiChatPageContext`、`aiChatPageContextApiRef`、`PageContextContribution`、`PageContextProvider`（`@kwkevinchan/backstage-plugin-ai-chat-react`）
- **程式位置**：`plugins/ai-chat-react/src/pageContext.ts#aiChatPageContextApiRef`、`plugins/ai-chat-react/src/application/useAiChatPageContext.ts#useAiChatPageContext`、`plugins/ai-chat/src/application/pageContextStore.ts#createAiChatPageContextStore`、`plugins/ai-chat/src/application/prepareMessagePage.ts#buildMessagePageContext`、`plugins/ai-chat-backend/src/application/page/pageContext.ts#resolvePageContextForMessage`

當使用者在 AI Chat 側邊面板發問時，AI Chat 會自動附上目前路由的基本資訊，也能透過 `aiChat.pageContext.routes` 產生輕量頁面卡。如果你的外掛頁面有 DOM 抓不到的記憶體狀態（例如尚未儲存的表單草稿、套用中的篩選條件、圖表摘要），或是想直接在 React 元件宣告這個頁面專屬的工具，可以在頁面元件內呼叫 `useAiChatPageContext`。

## 什麼時候用，什麼時候不要用

**什麼時候用**

- 你的外掛頁面有 DOM 擷取不易取得的狀態（例如表單草稿、勾選中的資料列、圖表摘要）。
- 你想直接從外掛提供頁面標籤、參數、實體參照或相關工具 ID，不要求維運人員手動設定 `aiChat.pageContext.routes`。
- 巢狀元件（例如清單頁中開啟的側邊抽屜或明細面板）掛載時要覆蓋更具體的頁面上下文，卸載後自動恢復外層上下文。

**什麼時候不要用**

- 所需參數已經完整出現在 URL 路徑或查詢字串裡：改在 `app-config.yaml` 設定 `aiChat.pageContext.routes`，見 [09 — 附件與輸入](../user-guide/09-attachments-and-input.md)。
- 你要加一顆按鈕主動打開側邊面板並帶入提示或引用：用 `AiChatLauncher` 或 `useAiChatPanel`，見[從你的外掛打開側邊面板並帶入提示](launch-from-your-plugin.md)。
- 你要在輸入框的「加入引用」選單加一個可搜尋的來源：用 `AiChatReferenceSourceBlueprint`，見[讓使用者在訊息裡引用你的資料](reference-sources.md)。

## 完整範例

頁面元件放在你的外掛前端套件裡，在 `dependencies` 加入 `@kwkevinchan/backstage-plugin-ai-chat-react`。你的外掛不需要依賴 `@kwkevinchan/backstage-plugin-ai-chat`。

`src/DeployWizardPage.tsx`：

```tsx
import { useState } from 'react';
import { useAiChatPageContext } from '@kwkevinchan/backstage-plugin-ai-chat-react';

export function DeployWizardPage(props: {
  deployId: string;
  entityRef: string;
}) {
  const [canaryPercent, setCanaryPercent] = useState(10);
  const [notes, setNotes] = useState('');

  // 傳入延遲回呼函式，React 每次 re-render 都不會執行或重寫註冊表；
  // 只在使用者送出、插入或排隊訊息時才即時評估最新狀態。
  useAiChatPageContext(() => ({
    label: `Deploy Wizard (${props.deployId})`,
    entityRef: props.entityRef,
    params: {
      deployId: props.deployId,
      stage: 'canary',
    },
    actions: ['acme:get-deploy', 'acme:validate-rollout'],
    data: {
      draft: {
        canaryPercent,
        notes,
      },
    },
  }));

  return (
    <main>
      <h1>Deploy {props.deployId}</h1>
      <label>
        Canary %
        <input
          type="number"
          value={canaryPercent}
          onChange={e => setCanaryPercent(Number(e.target.value))}
        />
      </label>
      <textarea value={notes} onChange={e => setNotes(e.target.value)} />
    </main>
  );
}
```

## 逐段說明

### 靜態物件與延遲回呼

`useAiChatPageContext` 同時接受靜態 `PageContextContribution` 物件與延遲回呼 `() => PageContextContribution | undefined`（或傳入 `undefined` 表示暫不提供）：

- **延遲回呼（狀態會變動時建議使用）**：只在元件掛載時註冊一次，re-render 不會重寫註冊表；只在使用者送出、插入或排隊訊息時即時呼叫並取得最新狀態。
- **靜態物件**：適合建立成本低的資料，同樣透過 ref 在需要時讀取最新物件，不會反覆重新註冊。
- **自動清除**：元件卸載時自動註銷。

### `PageContextContribution` 的欄位

| 欄位        | 型別                             | 效果                                                                                                                                                            |
| ----------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`     | `string`                         | 人類可讀的頁面標籤；優先於 `aiChat.pageContext.routes` 的 `label`                                                                                               |
| `entityRef` | `string`                         | 合法的 Backstage 實體參照（`[kind:][namespace/]name`）；優先於從路由推導的實體參照                                                                              |
| `params`    | `Record<string, string>`         | 描述目前畫面的鍵值參數；會合併蓋在相符路由參數之上（在已匹配路由上若要附加未列入 `queryParams` 白名單的自訂 `params`，須一併提供 `label`、`actions` 或 `data`） |
| `actions`   | `readonly string[]`              | 相關工具 ID；優先於相符路由的 `actions`，後端一定會與當下對話可用工具取交集                                                                                     |
| `data`      | `ChatPageContext['data']` (JSON) | DOM 抓不到的結構化狀態（字串或 JSON 物件／陣列）；放進模型拿到的頁面卡；DOM 大綱只在模型呼叫 `read_current_page` 時讀取                                         |

### 優先順序與回退

頁面上下文依以下順序決定：

1. **掛載中的外掛 hook**（`useAiChatPageContext`）：多個巢狀元件同時註冊時，以最內層（最後掛載）的有效註冊為主；若回傳 `undefined` 或拋出例外，會自動往外層註冊回退。
2. **自訂路由規則**（`aiChat.pageContext.routes`）。
3. **內建路由規則**（Catalog 與 TechDocs）。

不論上述順序的結果如何，所有路由都會擷取 DOM 大綱：模型拿到頁面卡，需要時才用 `read_current_page` 讀大綱。

若 `aiChat.input.pageSnapshot.enabled` 為 `false`，或使用者正在獨立聊天頁 `/ai-chat`，不會呼叫 hook，只保留基本 `path`／`entityRef`。

### 安全邊界

hook 傳來的所有欄位（`label`、`params`、`actions`、`data`、`entityRef`）在後端一律視為**不可信任的客戶端輸入**：

- `actions` 一律與當下對話實際提供的工具取交集（遵循權限、已啟用工具組、Agent 工具組與 `policy: deny`）；寫入工具照舊需要使用者核准。
- 所有文字與結構化 `data` 都會經過 `sanitizePageContext` 進行密鑰／憑證遮蔽與字元／巢狀深度上限裁切。
- 送給模型時，內容會包在每次 Run 獨立產生的隨機邊界 nonce（`<current_page_card nonce="...">`）內，內嵌的邊界標籤會被中和，並附上不可信任資料提示語。

### 沒有 AI Chat 外掛時

`useAiChatPageContext` 透過 `useApiHolder()` 選擇性讀取 `aiChatPageContextApiRef`。當 Backstage 應用沒有安裝 AI Chat 外掛時，這個 hook 什麼都不做，也不會執行回呼函式。

### app 要做的事

不需要額外設定：新前端系統（`@kwkevinchan/backstage-plugin-ai-chat/alpha` 的 `api:ai-chat/page-context`）與舊前端系統（`aiChatPlugin`）都會自動提供 `aiChatPageContextApiRef`。

## 怎麼測

用 `TestApiProvider` 提供一個假的 `aiChatPageContextApiRef`，呼叫 `getCurrent()` 確認元件在需要時提供的內容：

```tsx
import { render } from '@testing-library/react';
import { TestApiProvider } from '@backstage/test-utils';
import {
  aiChatPageContextApiRef,
  type AiChatPageContextApi,
  type PageContextContribution,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { DeployWizardPage } from './DeployWizardPage';

it('contributes deploy draft context lazily', () => {
  let activeReader: (() => PageContextContribution | undefined) | undefined;
  const pageContextApi: AiChatPageContextApi = {
    register(provider) {
      activeReader = provider;
      return () => {
        activeReader = undefined;
      };
    },
    getCurrent: () => activeReader?.(),
  };

  const { unmount } = render(
    <TestApiProvider apis={[[aiChatPageContextApiRef, pageContextApi]]}>
      <DeployWizardPage deployId="42" entityRef="component:default/payments" />
    </TestApiProvider>,
  );

  expect(pageContextApi.getCurrent()).toEqual({
    label: 'Deploy Wizard (42)',
    entityRef: 'component:default/payments',
    params: { deployId: '42', stage: 'canary' },
    actions: ['acme:get-deploy', 'acme:validate-rollout'],
    data: { draft: { canaryPercent: 10, notes: '' } },
  });

  unmount();
  expect(pageContextApi.getCurrent()).toBeUndefined();
});
```

用 `CI=true yarn test` 執行。

## 常見錯誤

| 情況                                  | 原因與處理方式                                                                                 |
| ------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 送出的訊息沒有帶上 hook 內容          | 確認 `aiChat.input.pageSnapshot.enabled` 為 `true`，且使用者沒有在輸入框移除目前的頁面晶片     |
| 列出的 `actions` 沒有出現在模型提示裡 | 後端會與對話可用工具取交集；請檢查權限、已啟用工具組與工具政策設定                             |
| `data` 裡的敏感字串變成 `[redacted]`  | 預期行為：後端在儲存與送給模型前會自動遮蔽常見憑證／密鑰樣式                                   |
| 外層元件蓋掉了內層元件的上下文        | 確認內外層都透過 `useAiChatPageContext` 註冊（避免在外層 `useEffect` 手動重複呼叫 `register`） |
| 每次輸入文字時序列化大型物件導致卡頓  | 改傳延遲回呼 `() => ({ ... })`，不要在每次 React render 直接組裝大型物件                       |

## 相關

- [09 — 附件與輸入](../user-guide/09-attachments-and-input.md)
- [從你的外掛打開側邊面板並帶入提示](launch-from-your-plugin.md)
- [公開介面](../public-interfaces.md)
- [安全參考](../reference/security.md)
