[English](../../user-guide/07-configure-permissions.md) | 繁體中文

# 07 — 用權限政策控制讀取、停止與工具集

## 你要做的事

用 Backstage 權限政策決定三件事：誰能讀一個對話、誰能停止一個 Run、誰能用哪個工具集。這一篇給一個完整的權限政策模組，你可以照抄，再依組織規則改。

**什麼時候用**

- 只有某個群組能用會改東西的工具集，例如只有平台團隊能用 `catalog-write`。
- 值班群組要能停止別人分享給他們的對話裡的 Run。
- 組織規定對話不能給擁有者以外的人看，分享也不行。

**什麼時候不要用**

- 要決定一次工具呼叫要不要核准：用工具政策 `aiChat.policy`，見 [06 — 設定工具政策、核准與寫入次數上限](06-tool-policy-and-approvals.md)。權限不決定核准。
- 要讓模型完全看不到某些 action：用工具集，見 [03 — 把 Backstage action 做成工具集](03-add-backstage-actions.md)。
- 要讓管理者讀所有人的對話：權限政策做不到。條件只能縮小範圍，不是擁有者的人一定要有分享。
- 只想讓擁有者和被分享的人讀、每個人能用每個工具集：不用寫權限政策。權限框架關閉時就是這樣。

## 前提

- 已完成 [01 — 安裝前後端與連接模型](01-install-and-connect.md) 和 [03 — 把 Backstage action 做成工具集](03-add-backstage-actions.md)。
- 你的 Backstage 後端用新的後端系統（`createBackend()`）。
- 名詞見[名詞表](../glossary.md)：權限、權限政策、工具集、分享。
- 每個權限擋哪些路由，見[權限參考](../reference/permissions.md)。

## 步驟

1. 在 `app-config.yaml` 開啟權限框架：

   ```yaml
   permission:
     enabled: true
   ```

   這是 Backstage 的設定，不屬於 `aiChat`。`permission.enabled` 不是 `true` 時，框架對每個詢問都回答 ALLOW，後端照下表的預設規則處理。

   | 權限                   | 權限框架關閉時           |
   | ---------------------- | ------------------------ |
   | `ai-chat.session.read` | 擁有者和被分享的人可以讀 |
   | `ai-chat.run.cancel`   | 只有擁有者可以停止 Run   |
   | `ai-chat.toolset.use`  | 每個工具集都可以用       |

2. 在後端套件安裝權限需要的套件：

   ```sh
   yarn --cwd packages/backend add @backstage/plugin-permission-backend @backstage/plugin-permission-common @backstage/plugin-permission-node @kwkevinchan/backstage-plugin-ai-chat-common
   ```

   `@kwkevinchan/backstage-plugin-ai-chat-backend` 在 01 已經裝好。

3. 新增 `packages/backend/src/aiChatPermissionPolicy.ts`。這個政策做三件事：

   - `ai-chat.session.read`：回答 ALLOW。擁有者和被分享的人可以讀，和預設相同。
   - `ai-chat.run.cancel`：擁有者可以停止自己的 Run。`group:default/sre` 的成員可以停止讀得到的所有對話的 Run。
   - `ai-chat.toolset.use`：每個人可以用 `catalog-read`。只有 `group:default/platform` 的成員可以用 `catalog-write`。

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
   import {
     aiChatRunCancelPermission,
     aiChatSessionReadPermission,
     aiChatToolsetUsePermission,
   } from '@kwkevinchan/backstage-plugin-ai-chat-common';
   import {
     aiChatSessionConditions,
     aiChatToolsetConditions,
     createAiChatConditionalDecision,
     createAiChatToolsetConditionalDecision,
   } from '@kwkevinchan/backstage-plugin-ai-chat-backend';

   const SRE_GROUP = 'group:default/sre';
   const PLATFORM_GROUP = 'group:default/platform';

   class AiChatPermissionPolicy implements PermissionPolicy {
     async handle(
       request: PolicyQuery,
       user?: PolicyQueryUser,
     ): Promise<PolicyDecision> {
       const { permission } = request;

       if (isPermission(permission, aiChatSessionReadPermission)) {
         // 預設規則：擁有者和分享指定的人。
         return { result: AuthorizeResult.ALLOW };
       }

       if (isPermission(permission, aiChatRunCancelPermission)) {
         if (!user) return { result: AuthorizeResult.DENY };
         if (user.info.ownershipEntityRefs.includes(SRE_GROUP)) {
           return { result: AuthorizeResult.ALLOW };
         }
         return createAiChatConditionalDecision(
           permission,
           aiChatSessionConditions.isSessionOwner({
             userRefs: [user.info.userEntityRef],
           }),
         );
       }

       if (isPermission(permission, aiChatToolsetUsePermission)) {
         if (!user) return { result: AuthorizeResult.DENY };
         const toolsetIds = ['catalog-read'];
         if (user.info.ownershipEntityRefs.includes(PLATFORM_GROUP)) {
           toolsetIds.push('catalog-write');
         }
         return createAiChatToolsetConditionalDecision(
           permission,
           aiChatToolsetConditions.isToolset({ toolsetIds }),
         );
       }

       // 其他外掛的權限：把你自己的規則合併在這裡。
       return { result: AuthorizeResult.ALLOW };
     }
   }

   export const aiChatPermissionPolicyModule = createBackendModule({
     pluginId: 'permission',
     moduleId: 'ai-chat-permission-policy',
     register(reg) {
       reg.registerInit({
         deps: { policy: policyExtensionPoint },
         async init({ policy }) {
           policy.setPolicy(new AiChatPermissionPolicy());
         },
       });
     },
   });
   ```

   - 工具集 id 必須是 `aiChat.toolsets` 的鍵。條件裡沒列的工具集，使用者不能用。
   - `ownershipEntityRefs` 是 Backstage 登入時算出的使用者和群組 ref。
   - 一個後端只能設一個權限政策。你已經有政策時，把這三個 `if` 區塊合併進去，不要再加一個模組。

4. 在 `packages/backend/src/index.ts` 加上權限後端和這個模組：

   ```ts
   import { aiChatPermissionPolicyModule } from './aiChatPermissionPolicy';

   backend.add(import('@backstage/plugin-permission-backend'));
   backend.add(aiChatPermissionPolicyModule);
   ```

5. 若組織規定只有擁有者能讀，把步驟 3 的 `ai-chat.session.read` 區塊換成：

   ```ts
   if (isPermission(permission, aiChatSessionReadPermission)) {
     if (!user) return { result: AuthorizeResult.DENY };
     return createAiChatConditionalDecision(
       permission,
       aiChatSessionConditions.isSessionOwner({
         userRefs: [user.info.userEntityRef],
       }),
     );
   }
   ```

   這時被分享的人讀不到對話。分享紀錄仍然存在。`group:default/sre` 也只能停止自己對話的 Run，因為停止前一定先檢查讀取。

6. 重新啟動後端，用兩個使用者確認：

   | 確認什麼           | 怎麼確認                                                                                                                        | 預期結果                 |
   | ------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
   | 工具集             | 不在 `group:default/platform` 的使用者呼叫 `GET /api/ai-chat/toolsets`                                                          | 清單沒有 `catalog-write` |
   | 開啟不能用的工具集 | 同一位使用者用 `PATCH /api/ai-chat/sessions/<對話 id>` 把 `catalog-write` 加進 `enabledToolsets`                                | 400                      |
   | 停止 Run           | 擁有者把對話分享給不在 `group:default/sre` 的使用者，那位使用者呼叫 `POST /api/ai-chat/sessions/<對話 id>/runs/<Run id>/cancel` | 404                      |
   | 值班群組停止 Run   | 擁有者把對話分享給 `group:default/sre`，群組成員呼叫同一條路由                                                                  | 202                      |

## 結果

- `ai-chat.session.read` 沒有通過時，後端回 404，和對話不存在一樣。
- 這個規則也擋擁有者。政策對擁有者回答 DENY，或條件不符合時，擁有者在所有「只有擁有者能用」的路由都收到 404。這包含送訊息、插入訊息、核准、佇列、上傳圖片、改對話、刪對話和分享。
- 只用 `isSharedWith` 條件的政策，會讓擁有者讀不到也改不了自己的對話。要用 `isSharedWith`，請和 `isSessionOwner` 一起放在 `anyOf` 裡。`isSharedWith` 不會比對到「所有登入者」的分享。要把那些分享打開，請把 `isSharedWithSignedInUsers` 加進 `anyOf`。這是故意的：已經自己寫條件政策的組織，升級後要自己加這個新條件。
- 條件只能縮小範圍。不是擁有者的人，一定要有一個沒取消的分享才讀得到。條件允許、但沒有分享時，後端回 404。
- `ai-chat.run.cancel` 只用在停止 Run 的路由。後端先問 `ai-chat.session.read`，通過後再問 `ai-chat.run.cancel`。任何一個沒通過，回 404。
- 權限框架開啟、而且政策對 `ai-chat.run.cancel` 回答 ALLOW 時，分享指名的使用者或群組也能停止擁有者的 Run。只靠「所有登入者」分享才讀得到的人不能停。這個範例只對 `group:default/sre` 回答 ALLOW。
- `ai-chat.toolset.use` 不允許的工具集，不在 `GET /toolsets` 的清單裡，它的工具也不會給模型。工具已經被模型要求、但執行前不再允許時，那次呼叫不執行，模型收到錯誤結果。
- 已經開著、但使用者不再能用的工具集，留在對話裡，不提供工具。使用者重新取得權限後，工具會再出現。

這一篇用到的權限：

| 權限                   | 匯出名稱                      | 資源類型          | 條件                                                          |
| ---------------------- | ----------------------------- | ----------------- | ------------------------------------------------------------- |
| `ai-chat.session.read` | `aiChatSessionReadPermission` | `ai-chat-session` | `isSessionOwner`、`isSharedWith`、`isSharedWithSignedInUsers` |
| `ai-chat.run.cancel`   | `aiChatRunCancelPermission`   | `ai-chat-session` | `isSessionOwner`、`isSharedWith`、`isSharedWithSignedInUsers` |
| `ai-chat.toolset.use`  | `aiChatToolsetUsePermission`  | `ai-chat-toolset` | `isToolset`                                                   |

三個權限從 `@kwkevinchan/backstage-plugin-ai-chat-common` 匯出。條件和 `create...ConditionalDecision` 從 `@kwkevinchan/backstage-plugin-ai-chat-backend` 匯出。每條路由的規則和更多範例見[權限參考](../reference/permissions.md)。

## 出問題時

| 情況                                 | 原因與處理方式                                                                                                                |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| 政策沒有作用，所有人都能用所有工具集 | `permission.enabled` 不是 `true`，或後端沒有加 `@backstage/plugin-permission-backend`。檢查步驟 1 和步驟 4                    |
| 擁有者打開自己的對話收到 404         | 政策對 `ai-chat.session.read` 回答 DENY，或條件不符合擁有者。只用 `isSharedWith` 時就會這樣。把 `isSessionOwner` 加進 `anyOf` |
| 值班群組的成員停止 Run 收到 404      | 群組讀不到這個對話。擁有者要先把對話分享給那個群組                                                                            |
| 被分享的人能停止擁有者的 Run         | 政策對 `ai-chat.run.cancel` 回答 ALLOW。改成回傳 `isSessionOwner` 條件                                                        |
| 使用者開啟工具集收到 400             | 那個工具集不在 `isToolset` 的 `toolsetIds` 裡。確認 id 和 `aiChat.toolsets` 的鍵相同                                          |
| 新對話一開始沒有工具                 | 使用者不能用任何 `default: true` 的工具集。把常用的工具集加進 `toolsetIds`，或設成 `default: true`                            |

---

上一篇：[06 — 設定工具政策、核准與寫入次數上限](06-tool-policy-and-approvals.md) ｜ 下一篇：[08 — 設定 Run 的上限](08-set-limits.md) ｜ 回到[使用手冊索引](README.md)
