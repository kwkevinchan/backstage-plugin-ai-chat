[English](../../reference/permissions.md) | 繁體中文

# 權限參考

`@kwkevinchan/backstage-plugin-ai-chat-common` 匯出三項定義於 `plugins/ai-chat-common/src/permissions.ts` 的 Backstage 權限。

## 權限清單

| 匯出符號                      | 權限名稱               | 資源型別          | 未自訂 Policy 時的預設行為                                           |
| ----------------------------- | ---------------------- | ----------------- | -------------------------------------------------------------------- |
| `aiChatSessionReadPermission` | `ai-chat.session.read` | `ai-chat-session` | 允許 Session 擁有者與分享名單內的使用者；拒絕其餘所有人。            |
| `aiChatRunCancelPermission`   | `ai-chat.run.cancel`   | `ai-chat-session` | 允許 Session 擁有者取消進行中的 Run；Policy 可額外授權維運人員取消。 |
| `aiChatToolsetUsePermission`  | `ai-chat.toolset.use`  | `ai-chat-toolset` | 控制使用者是否可以啟用或呼叫指定名稱的工具集。                       |

## Permission Policy 範例

```ts
import {
  aiChatRunCancelPermission,
  aiChatSessionReadPermission,
  aiChatToolsetUsePermission,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { AuthorizeResult } from '@backstage/plugin-permission-common';
import {
  PermissionPolicy,
  PolicyQuery,
} from '@backstage/plugin-permission-node';

export class AiChatPermissionPolicy implements PermissionPolicy {
  async handle(request: PolicyQuery) {
    if (request.permission.name === aiChatToolsetUsePermission.name) {
      return { result: AuthorizeResult.ALLOW };
    }
    if (
      request.permission.name === aiChatSessionReadPermission.name ||
      request.permission.name === aiChatRunCancelPermission.name
    ) {
      return { result: AuthorizeResult.ALLOW };
    }
    return { result: AuthorizeResult.ALLOW };
  }
}
```
