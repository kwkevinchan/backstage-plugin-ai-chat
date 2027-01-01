[English](../../reference/permissions.md) | 繁體中文

# 權限參考

本頁列出 AI Chat 的 3 個權限、每個權限擋哪些 HTTP 路由、權限和分享的關係，以及可以照抄的權限政策。名詞的寫法以[名詞表](../glossary.md)為準。

- 權限決定使用者能讀哪些對話、能不能停止 Run、能用哪些工具集。
- 權限不決定一次工具呼叫要不要核准。那是工具政策（`aiChat.policy`）的事，見[設定參考](configuration.md#工具集與工具政策)。
- 權限定義在 `plugins/ai-chat-common/src/permissions.ts`。後端在 `plugins/ai-chat-backend/src/adapters/backstage/PermissionAccessControl.ts` 向權限框架詢問。

## 三個權限

| 權限                   | 匯出名稱                      | 資源類型          | 資源 id   | 權限框架關閉時           |
| ---------------------- | ----------------------------- | ----------------- | --------- | ------------------------ |
| `ai-chat.session.read` | `aiChatSessionReadPermission` | `ai-chat-session` | 對話 id   | 擁有者和被分享的人可以讀 |
| `ai-chat.run.cancel`   | `aiChatRunCancelPermission`   | `ai-chat-session` | 對話 id   | 只有擁有者可以停止 Run   |
| `ai-chat.toolset.use`  | `aiChatToolsetUsePermission`  | `ai-chat-toolset` | 工具集 id | 每個工具集都可以用       |

三個權限都從 `@kwkevinchan/backstage-plugin-ai-chat-common` 匯出。權限框架關閉（`permission.enabled` 不是 `true`）時，框架對每個詢問都回答 ALLOW，後端照上表的最後一欄處理。

## 權限政策的三種回答

後端用 `authorizeConditional` 詢問，不帶資源。權限政策的回答依權限不同，效果如下：

| 權限                   | ALLOW                                                                                    | DENY               | CONDITIONAL            |
| ---------------------- | ---------------------------------------------------------------------------------------- | ------------------ | ---------------------- |
| `ai-chat.session.read` | 照預設規則：擁有者和被分享的人可以讀。管理者不會因此讀到別人的對話                       | 連擁有者也讀不到   | 只套用政策回傳的條件   |
| `ai-chat.run.cancel`   | 擁有者，或分享指名的使用者或群組，可以停止 Run。只靠「所有登入者」分享才讀得到的人不能停 | 連擁有者也不能停止 | 只套用政策回傳的條件   |
| `ai-chat.toolset.use`  | 每個工具集都可以用                                                                       | 一個工具集都不能用 | 只能用條件符合的工具集 |

> **警告：** 權限框架開啟、而且政策對 `ai-chat.run.cancel` 回答 ALLOW 時，分享指名的使用者或群組也可以停止擁有者的 Run。只靠「所有登入者」分享才讀得到的人不能停。若只要擁有者能停止，請回傳 `isSessionOwner` 條件。

### `ai-chat.session.read` 的 CONDITIONAL 規則

這些條件只用在 `ai-chat.session.read` 和 `ai-chat.run.cancel`。條件從 `@kwkevinchan/backstage-plugin-ai-chat-backend` 的 `aiChatSessionConditions` 取得，用 `createAiChatConditionalDecision` 包成回答。

| 條件                        | 規則名稱                         | 參數                        | 符合的情況                                        |
| --------------------------- | -------------------------------- | --------------------------- | ------------------------------------------------- |
| `isSessionOwner`            | `IS_SESSION_OWNER`               | `{ userRefs: string[] }`    | 對話的擁有者是其中一個使用者。群組 ref 不算擁有者 |
| `isSharedWith`              | `IS_SHARED_WITH`                 | `{ subjectRefs: string[] }` | 有一個沒取消的分享指名其中一個使用者或群組        |
| `isSharedWithSignedInUsers` | `IS_SHARED_WITH_SIGNED_IN_USERS` | 無（`{}`）                  | 有一個沒取消的分享是給所有登入者                  |

- `isSharedWith` 不會比對到「所有登入者」的分享。已經自己寫條件政策的組織，升級後要自己把 `isSharedWithSignedInUsers` 加進 `anyOf`，「所有登入者」的分享才打得開。這是故意的。
- 政策回 ALLOW，或權限框架沒開時，不需要這個新條件就能讀「所有登入者」的分享。
- 政策只決定進不進得來。進來之後看得到的範圍，是所有適用分享的聯集，包含「所有登入者」的分享。所以被指名看快照的人，在同一段對話另外有「所有登入者、持續更新」的分享時，看得到新內容，就算政策沒加新條件。
- 條件看到的是對話的擁有者和所有分享。已取消的分享也在裡面，`IS_SHARED_WITH` 和 `IS_SHARED_WITH_SIGNED_IN_USERS` 不認它。訪客使用者交給條件之前，後端會先濾掉「所有登入者」的分享。
- 條件不看分享的到期時間。即時分享到期後，被分享的人還是讀得到，內容停在到期那一刻。
- 條件只能縮小範圍。不是擁有者的人，要讀對話內容，還是需要一個沒取消的分享。條件允許、但沒有分享時，後端回 404。

### `ai-chat.toolset.use` 的 CONDITIONAL 規則

條件從 `aiChatToolsetConditions` 取得，用 `createAiChatToolsetConditionalDecision` 包成回答。

| 條件        | 規則名稱     | 參數                       | 符合的情況                                      |
| ----------- | ------------ | -------------------------- | ----------------------------------------------- |
| `isToolset` | `IS_TOOLSET` | `{ toolsetIds: string[] }` | 工具集 id 是 `aiChat.toolsets` 裡列出的其中一個 |

## 每個權限擋哪些路由

路由的路徑都相對於 `/api/ai-chat`。每條路由都需要已登入使用者的憑證；服務 token 回 403。

### `ai-chat.session.read`

後端在下列路由詢問 `ai-chat.session.read`。沒有通過時，路由回 404，和對話不存在一樣。

| 路由                                               | 誰可以呼叫                     | 詢問後還檢查                               |
| -------------------------------------------------- | ------------------------------ | ------------------------------------------ |
| `GET /sessions`                                    | 任何使用者，只列自己的對話     | 每一列各問一次；沒通過的列不列出           |
| `GET /sessions/{id}`                               | 擁有者、被分享的人             | 被分享的人只看到分享範圍內的紀錄           |
| `GET /sessions/{id}/stream`                        | 擁有者、被分享的人             | 被分享的人只能跟隨沒到期的即時分享         |
| `GET /sessions/{id}/attachments/{attachmentId}`    | 擁有者、被分享的人             | 被分享的人只能讀分享範圍內訊息的圖片       |
| `GET /sessions/{id}/async-tasks/{taskId}`          | 擁有者、被分享的人             | 任務必須出現在看得到的工具結果裡           |
| `POST /sessions/{id}/fork`                         | 擁有者、被分享的人             | 只複製看得到的紀錄                         |
| `POST /sessions/{id}/runs/{runId}/cancel`          | 讀得到對話的人                 | 再詢問 `ai-chat.run.cancel`                |
| `GET /sessions/{id}/runs/{runId}/model-inputs`     | 擁有者                         | 被分享的人回 404                           |
| `GET /sessions/{id}/queue`                         | 擁有者                         | 被分享的人回 404                           |
| `PATCH /sessions/{id}`                             | 擁有者                         | 新加的工具集要通過 `ai-chat.toolset.use`   |
| `DELETE /sessions/{id}`                            | 擁有者                         | —                                          |
| `GET /sessions/{id}/tools`                         | 擁有者                         | —                                          |
| `POST /sessions/{id}/attachments`                  | 擁有者                         | —                                          |
| `DELETE /sessions/{id}/attachments/{attachmentId}` | 擁有者                         | —                                          |
| `POST /sessions/{id}/runs`                         | 擁有者                         | —                                          |
| `POST /sessions/{id}/runs/{runId}/messages`        | 擁有者                         | —                                          |
| `POST /sessions/{id}/tool-calls/{callId}/decision` | 擁有者                         | —                                          |
| `POST /sessions/{id}/resume`                       | 擁有者                         | —                                          |
| `POST /sessions/{id}/queue`                        | 擁有者                         | —                                          |
| `PUT /sessions/{id}/queue/order`                   | 擁有者                         | —                                          |
| `POST /sessions/{id}/queue/resume`                 | 擁有者                         | —                                          |
| `PATCH /sessions/{id}/queue/{queuedId}`            | 擁有者                         | —                                          |
| `DELETE /sessions/{id}/queue/{queuedId}`           | 擁有者                         | —                                          |
| `POST /sessions/{id}/queue/{queuedId}/send-now`    | 擁有者                         | 有進行中的 Run 時詢問 `ai-chat.run.cancel` |
| `POST /sessions/{id}/queue/{queuedId}/insert`      | 擁有者                         | —                                          |
| `GET /sessions/{id}/shares`                        | 擁有者                         | —                                          |
| `POST /sessions/{id}/shares`                       | 擁有者                         | —                                          |
| `PATCH /sessions/{id}/shares/{shareId}`            | 擁有者                         | —                                          |
| `DELETE /sessions/{id}/shares/{shareId}`           | 擁有者                         | —                                          |
| `GET /expired-sessions`                            | 任何使用者，只列自己的過期對話 | 每一列各問一次；沒通過的列不列出           |
| `GET /expired-sessions/{id}`                       | 擁有者                         | 分享不延續到過期對話                       |
| `POST /expired-sessions/{id}/fork`                 | 擁有者                         | 同 `GET /expired-sessions/{id}`            |

- 只有擁有者能呼叫的路由，後端先檢查擁有者，再詢問 `ai-chat.session.read`。權限政策回答 DENY 時，擁有者也收到 404。
- 佇列裡的訊息在前一個 Run 結束後自動送出時，後端用同樣的規則檢查擁有者和權限。

### `ai-chat.run.cancel`

`POST /sessions/{id}/runs/{runId}/cancel` 詢問這個權限；`POST /sessions/{id}/queue/{queuedId}/send-now` 需要中斷 Run 時也會詢問。後端先詢問 `ai-chat.session.read`，通過後再詢問 `ai-chat.run.cancel`。任何一個沒通過時，路由回 404。

所以，權限政策不能讓一個群組停止它讀不到的對話的 Run。要讓群組停止別人的 Run，擁有者必須先把對話分享給那個群組。

### `ai-chat.toolset.use`

| 路由或時機                                                     | 效果                                                                         |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `GET /toolsets`                                                | 只列出使用者可以用的工具集                                                   |
| `POST /sessions`                                               | `enabledToolsets` 裡有不能用的工具集時回 400；沒指定時，只開能用的預設工具集 |
| `PATCH /sessions/{id}`                                         | 新加進 `enabledToolsets` 的工具集不能用時回 400；已經開著的工具集保留        |
| `POST /sessions/{id}/fork`、`POST /expired-sessions/{id}/fork` | 新對話只保留複製者能用的工具集；一個都沒有時，用能用的預設工具集             |
| 每個 Step 呼叫模型前                                           | 只把能用的工具集的工具給模型                                                 |
| 執行一次工具呼叫前                                             | 再列一次工具；工具已不在能用的工具集裡時，呼叫不執行，模型收到錯誤結果       |
| `GET /sessions/{id}/tools`                                     | 只列出能用的工具集的工具                                                     |

已經開著、但使用者不再能用的工具集，留在對話裡，不提供任何工具。使用者重新取得權限後，工具會再出現。

## 權限和分享的關係

- 分享讓另一位使用者或一個群組，或所有登入者，唯讀地看一個對話。被分享的人不能送訊息、不能核准、不能看佇列和模型輸入。「所有登入者」的分享不會出現在任何人的列表，也不會通知任何人。新的指名分享必須指名呼叫者看得到、而且 `aiChat.sharing.recipients` 允許的 Catalog 使用者或群組。不在 Catalog 的 ref 以前會被接受，現在會被拒絕。讀取分享不查 Catalog。分享給上層群組時，只有直接成員讀得到，除非登入設定會展開上層群組。
- Backstage 訪客使用者不能靠「所有登入者」的分享讀。指名分享給訪客的照舊能讀；訪客自己的對話照舊。
- 權限框架關閉，或政策對 `ai-chat.session.read` 回答 ALLOW 時，被分享的人可以讀分享範圍內的紀錄，包含「所有登入者」的分享。
- 政策回傳 `isSessionOwner` 條件時，被分享的人讀不到，分享仍然存在。
- 政策回傳 `isSharedWith` 條件時，只有被指名的人讀得到，擁有者讀不到。「所有登入者」的分享不會比對到。這種政策要和 `isSessionOwner` 一起用 `anyOf` 組合，並加上 `isSharedWithSignedInUsers` 才開放「所有登入者」的分享。
- 擁有者可以複製自己的對話。被分享的人也可以複製，新對話屬於複製的人。

## 權限政策範例

下面三個範例都可以照抄。每個範例是一個後端模組，用 `policyExtensionPoint` 設定權限政策。一個後端只能設一個政策；範例只處理 AI Chat 的權限，其他權限一律 ALLOW，請合併進你自己的政策。

這三個範例都需要：

- `app-config.yaml` 設 `permission.enabled: true`。
- 後端安裝 `@backstage/plugin-permission-backend`。
- 依賴 `@backstage/plugin-permission-common`、`@backstage/plugin-permission-node`、`@kwkevinchan/backstage-plugin-ai-chat-common`、`@kwkevinchan/backstage-plugin-ai-chat-backend`。

### 範例 1：只讓擁有者讀

被分享的人讀不到對話。擁有者的權利不變。

```ts
import { createBackendModule } from '@backstage/backend-plugin-api';
import {
  AuthorizeResult,
  isPermission,
  type PolicyDecision,
} from '@backstage/plugin-permission-common';
import type {
  PermissionPolicy,
  PolicyQuery,
  PolicyQueryUser,
} from '@backstage/plugin-permission-node';
import { policyExtensionPoint } from '@backstage/plugin-permission-node/alpha';
import { aiChatSessionReadPermission } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  aiChatSessionConditions,
  createAiChatConditionalDecision,
} from '@kwkevinchan/backstage-plugin-ai-chat-backend';

class OwnerOnlyAiChatPolicy implements PermissionPolicy {
  async handle(
    request: PolicyQuery,
    user?: PolicyQueryUser,
  ): Promise<PolicyDecision> {
    if (isPermission(request.permission, aiChatSessionReadPermission)) {
      if (!user) return { result: AuthorizeResult.DENY };
      return createAiChatConditionalDecision(
        request.permission,
        aiChatSessionConditions.isSessionOwner({
          userRefs: [user.info.userEntityRef],
        }),
      );
    }
    return { result: AuthorizeResult.ALLOW };
  }
}

export const ownerOnlyPolicyModule = createBackendModule({
  pluginId: 'permission',
  moduleId: 'ai-chat-owner-only-policy',
  register(reg) {
    reg.registerInit({
      deps: { policy: policyExtensionPoint },
      async init({ policy }) {
        policy.setPolicy(new OwnerOnlyAiChatPolicy());
      },
    });
  },
});
```

### 範例 2：讓一個群組停止別人的 Run

`group:default/sre` 的成員可以停止讀得到的對話的 Run，也就是自己的對話和分享給他們的對話。其他人只能停止自己對話的 Run。

```ts
import { createBackendModule } from '@backstage/backend-plugin-api';
import {
  AuthorizeResult,
  isPermission,
  type PolicyDecision,
} from '@backstage/plugin-permission-common';
import type {
  PermissionPolicy,
  PolicyQuery,
  PolicyQueryUser,
} from '@backstage/plugin-permission-node';
import { policyExtensionPoint } from '@backstage/plugin-permission-node/alpha';
import { aiChatRunCancelPermission } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  aiChatSessionConditions,
  createAiChatConditionalDecision,
} from '@kwkevinchan/backstage-plugin-ai-chat-backend';

const SRE_GROUP = 'group:default/sre';

class SreCancelAiChatPolicy implements PermissionPolicy {
  async handle(
    request: PolicyQuery,
    user?: PolicyQueryUser,
  ): Promise<PolicyDecision> {
    if (isPermission(request.permission, aiChatRunCancelPermission)) {
      if (!user) return { result: AuthorizeResult.DENY };
      if (user.info.ownershipEntityRefs.includes(SRE_GROUP)) {
        return { result: AuthorizeResult.ALLOW };
      }
      return createAiChatConditionalDecision(
        request.permission,
        aiChatSessionConditions.isSessionOwner({
          userRefs: [user.info.userEntityRef],
        }),
      );
    }
    return { result: AuthorizeResult.ALLOW };
  }
}

export const sreCancelPolicyModule = createBackendModule({
  pluginId: 'permission',
  moduleId: 'ai-chat-sre-cancel-policy',
  register(reg) {
    reg.registerInit({
      deps: { policy: policyExtensionPoint },
      async init({ policy }) {
        policy.setPolicy(new SreCancelAiChatPolicy());
      },
    });
  },
});
```

`ai-chat.run.cancel` 之前一定先問 `ai-chat.session.read`。這個政策對 `ai-chat.session.read` 回答 ALLOW，所以 SRE 只讀得到自己的對話和分享給他們的對話。擁有者要把對話分享給 `group:default/sre`，SRE 才能停止它的 Run。

### 範例 3：依群組限制工具集

每個人都能用 `catalog` 工具集。只有 `group:default/platform` 的成員能用 `kubernetes` 工具集。工具集 id 必須是 `aiChat.toolsets` 的鍵。

```ts
import { createBackendModule } from '@backstage/backend-plugin-api';
import {
  AuthorizeResult,
  isPermission,
  type PolicyDecision,
} from '@backstage/plugin-permission-common';
import type {
  PermissionPolicy,
  PolicyQuery,
  PolicyQueryUser,
} from '@backstage/plugin-permission-node';
import { policyExtensionPoint } from '@backstage/plugin-permission-node/alpha';
import { aiChatToolsetUsePermission } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  aiChatToolsetConditions,
  createAiChatToolsetConditionalDecision,
} from '@kwkevinchan/backstage-plugin-ai-chat-backend';

class ToolsetByGroupPolicy implements PermissionPolicy {
  async handle(
    request: PolicyQuery,
    user?: PolicyQueryUser,
  ): Promise<PolicyDecision> {
    if (isPermission(request.permission, aiChatToolsetUsePermission)) {
      if (!user) return { result: AuthorizeResult.DENY };
      const toolsetIds = ['catalog'];
      if (user.info.ownershipEntityRefs.includes('group:default/platform')) {
        toolsetIds.push('kubernetes');
      }
      return createAiChatToolsetConditionalDecision(
        request.permission,
        aiChatToolsetConditions.isToolset({ toolsetIds }),
      );
    }
    return { result: AuthorizeResult.ALLOW };
  }
}

export const toolsetPolicyModule = createBackendModule({
  pluginId: 'permission',
  moduleId: 'ai-chat-toolset-policy',
  register(reg) {
    reg.registerInit({
      deps: { policy: policyExtensionPoint },
      async init({ policy }) {
        policy.setPolicy(new ToolsetByGroupPolicy());
      },
    });
  },
});
```

在後端的 `index.ts` 加上模組，例如 `backend.add(ownerOnlyPolicyModule);`。
