English | [繁體中文](../zh-TW/reference/permissions.md)

# Permissions Reference

`@kwkevinchan/backstage-plugin-ai-chat-common` exports three Backstage permissions defined in `plugins/ai-chat-common/src/permissions.ts`.

## Permission Catalog

| Export Symbol                 | Permission Name        | Resource Type     | Default Behavior Without Custom Policy                                                        |
| ----------------------------- | ---------------------- | ----------------- | --------------------------------------------------------------------------------------------- |
| `aiChatSessionReadPermission` | `ai-chat.session.read` | `ai-chat-session` | Allows the session owner and recipients named in a share record; denies everyone else.        |
| `aiChatRunCancelPermission`   | `ai-chat.run.cancel`   | `ai-chat-session` | Allows the session owner to cancel an active run; a policy can grant operators cancel access. |
| `aiChatToolsetUsePermission`  | `ai-chat.toolset.use`  | `ai-chat-toolset` | Controls whether a user can enable or invoke tools in a named toolset.                        |

## Permission Policy Example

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
