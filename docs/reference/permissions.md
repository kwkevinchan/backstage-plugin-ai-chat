English | [繁體中文](../zh-TW/reference/permissions.md)

# Permissions Reference

This page lists the 3 AI Chat permissions, which HTTP routes each permission gates, how permissions interact with shares, and ready-to-copy permission policy examples. Terms follow the [Glossary](../glossary.md).

- Permissions control which Sessions a user can read, whether a user can stop a Run, and which toolsets a user can use.
- Permissions do not control whether a tool call requires approval. Tool policy (`aiChat.policy`) controls approval; see [Toolsets and Tool Policy](configuration.md#toolsets-and-tool-policy).
- Permissions are defined in `plugins/ai-chat-common/src/permissions.ts`. The backend queries the permission framework in `plugins/ai-chat-backend/src/adapters/backstage/PermissionAccessControl.ts`.

## The Three Permissions

| Permission             | Export Name                   | Resource Type     | Resource Id | When Permission Framework Is Off |
| ---------------------- | ----------------------------- | ----------------- | ----------- | -------------------------------- |
| `ai-chat.session.read` | `aiChatSessionReadPermission` | `ai-chat-session` | Session id  | Owner and recipients can read    |
| `ai-chat.run.cancel`   | `aiChatRunCancelPermission`   | `ai-chat-session` | Session id  | Only the owner can stop a Run    |
| `ai-chat.toolset.use`  | `aiChatToolsetUsePermission`  | `ai-chat-toolset` | Toolset id  | Every toolset is usable          |

All three permissions are exported from `@kwkevinchan/backstage-plugin-ai-chat-common`. When the permission framework is off (`permission.enabled` is not `true`), the framework answers ALLOW to every query and the backend applies the last column above.

## The Three Policy Decisions

The backend calls `authorizeConditional` without a resource. The effect of each decision depends on the permission:

| Permission             | ALLOW                                                                                                                     | DENY                             | CONDITIONAL                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------ |
| `ai-chat.session.read` | Uses the default rule: owner and recipients can read. Admins do not read others' Sessions                                 | Even the owner cannot read       | Applies only the returned conditions |
| `ai-chat.run.cancel`   | The owner, or a user or group a share names, can stop a Run. A reader who can read only through a signed-in share cannot. | Even the owner cannot stop a Run | Applies only the returned conditions |
| `ai-chat.toolset.use`  | Every toolset is usable                                                                                                   | No toolset is usable             | Only matching toolsets are usable    |

> **Warning:** When the permission framework is on and the policy returns ALLOW for `ai-chat.run.cancel`, people a share names (a user or a group) can stop the owner's Run. A person who can read only through a signed-in share cannot. To allow only the owner to stop a Run, return the `isSessionOwner` condition.

### CONDITIONAL Rules for `ai-chat.session.read`

These conditions apply only to `ai-chat.session.read` and `ai-chat.run.cancel`. Import them from `aiChatSessionConditions` in `@kwkevinchan/backstage-plugin-ai-chat-backend` and wrap them with `createAiChatConditionalDecision`.

| Condition                   | Rule Name                        | Parameters                  | Matches When                                                           |
| --------------------------- | -------------------------------- | --------------------------- | ---------------------------------------------------------------------- |
| `isSessionOwner`            | `IS_SESSION_OWNER`               | `{ userRefs: string[] }`    | The Session owner is one of the users. Group refs never count as owner |
| `isSharedWith`              | `IS_SHARED_WITH`                 | `{ subjectRefs: string[] }` | An active (non-revoked) share names one of the users or groups         |
| `isSharedWithSignedInUsers` | `IS_SHARED_WITH_SIGNED_IN_USERS` | none (`{}`)                 | An active (non-revoked) share targets every signed-in user             |

- `isSharedWith` does not match a signed-in share. An organization that already wrote a condition policy must add `isSharedWithSignedInUsers` to `anyOf` before signed-in shares can be opened. This is intentional.
- When the policy returns ALLOW, or the permission framework is off, signed-in shares can be read without that extra condition.
- The policy only decides whether the caller may enter. Once they are in, the visible range is the union of every share that applies, including signed-in shares. So a person named on a snapshot share also sees later content when the same Session has a live signed-in share, even if the policy did not add the new condition.
- Conditions see the Session owner and all shares. Revoked shares are present, but `IS_SHARED_WITH` and `IS_SHARED_WITH_SIGNED_IN_USERS` ignore them. For a guest user, the backend drops signed-in shares before it applies the conditions.
- Conditions ignore share expiry time. After a live share expires, recipients can still read content frozen at expiry.
- Conditions can only narrow access. A non-owner still needs an active share to read a Session. When a condition allows access without a share, the backend returns 404.

### CONDITIONAL Rules for `ai-chat.toolset.use`

Import the condition from `aiChatToolsetConditions` and wrap it with `createAiChatToolsetConditionalDecision`.

| Condition   | Rule Name    | Parameters                 | Matches When                                               |
| ----------- | ------------ | -------------------------- | ---------------------------------------------------------- |
| `isToolset` | `IS_TOOLSET` | `{ toolsetIds: string[] }` | The toolset id is one of those listed in `aiChat.toolsets` |

## Routes Gated by Each Permission

All route paths are relative to `/api/ai-chat`. Every route requires signed-in user credentials; service tokens receive 403.

### `ai-chat.session.read`

The backend checks `ai-chat.session.read` on the routes below. When denied, the route returns 404, identical to a missing Session.

| Route                                              | Who Can Call                                 | Extra Checks After Authorization                     |
| -------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------- |
| `GET /sessions`                                    | Any user (lists only their own Sessions)     | Checked per row; denied rows are omitted             |
| `GET /sessions/{id}`                               | Owner, recipients                            | Recipients see only records within the share scope   |
| `GET /sessions/{id}/stream`                        | Owner, recipients                            | Recipients can follow only active live shares        |
| `GET /sessions/{id}/attachments/{attachmentId}`    | Owner, recipients                            | Recipients can read only images within share scope   |
| `GET /sessions/{id}/async-tasks/{taskId}`          | Owner, recipients                            | Task must appear in visible tool results             |
| `POST /sessions/{id}/fork`                         | Owner, recipients                            | Copies only visible records                          |
| `POST /sessions/{id}/runs/{runId}/cancel`          | Anyone who can read the Session              | Also checks `ai-chat.run.cancel`                     |
| `GET /sessions/{id}/runs/{runId}/model-inputs`     | Owner                                        | Recipients receive 404                               |
| `GET /sessions/{id}/queue`                         | Owner                                        | Recipients receive 404                               |
| `PATCH /sessions/{id}`                             | Owner                                        | Newly added toolsets must pass `ai-chat.toolset.use` |
| `DELETE /sessions/{id}`                            | Owner                                        | —                                                    |
| `GET /sessions/{id}/tools`                         | Owner                                        | —                                                    |
| `POST /sessions/{id}/attachments`                  | Owner                                        | —                                                    |
| `DELETE /sessions/{id}/attachments/{attachmentId}` | Owner                                        | —                                                    |
| `POST /sessions/{id}/runs`                         | Owner                                        | —                                                    |
| `POST /sessions/{id}/runs/{runId}/messages`        | Owner                                        | —                                                    |
| `POST /sessions/{id}/tool-calls/{callId}/decision` | Owner                                        | —                                                    |
| `POST /sessions/{id}/resume`                       | Owner                                        | —                                                    |
| `POST /sessions/{id}/queue`                        | Owner                                        | —                                                    |
| `PUT /sessions/{id}/queue/order`                   | Owner                                        | —                                                    |
| `POST /sessions/{id}/queue/resume`                 | Owner                                        | —                                                    |
| `PATCH /sessions/{id}/queue/{queuedId}`            | Owner                                        | —                                                    |
| `DELETE /sessions/{id}/queue/{queuedId}`           | Owner                                        | —                                                    |
| `POST /sessions/{id}/queue/{queuedId}/send-now`    | Owner                                        | Checks `ai-chat.run.cancel` when a Run is active     |
| `POST /sessions/{id}/queue/{queuedId}/insert`      | Owner                                        | —                                                    |
| `GET /sessions/{id}/shares`                        | Owner                                        | —                                                    |
| `POST /sessions/{id}/shares`                       | Owner                                        | —                                                    |
| `PATCH /sessions/{id}/shares/{shareId}`            | Owner                                        | —                                                    |
| `DELETE /sessions/{id}/shares/{shareId}`           | Owner                                        | —                                                    |
| `GET /expired-sessions`                            | Any user (lists only their expired Sessions) | Checked per row; denied rows are omitted             |
| `GET /expired-sessions/{id}`                       | Owner                                        | Shares do not carry over to expired Sessions         |
| `POST /expired-sessions/{id}/fork`                 | Owner                                        | Same as `GET /expired-sessions/{id}`                 |

- On owner-only routes, the backend checks ownership first and then queries `ai-chat.session.read`. If the policy returns DENY, the owner also receives 404.
- When a queued message starts automatically after the previous Run ends, the backend checks ownership and permissions with the same rules.

### `ai-chat.run.cancel`

`POST /sessions/{id}/runs/{runId}/cancel` queries this permission, and so does `POST /sessions/{id}/queue/{queuedId}/send-now` when it has to stop a Run. The backend checks `ai-chat.session.read` first, then `ai-chat.run.cancel`. If either check fails, the route returns 404.

Therefore, a permission policy cannot let a group stop a Run in a Session it cannot read. To let a group stop another user's Run, the owner must share the Session with that group first.

### `ai-chat.toolset.use`

| Route or Timing                                                | Effect                                                                                                      |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `GET /toolsets`                                                | Lists only toolsets the user can use                                                                        |
| `POST /sessions`                                               | Returns 400 if `enabledToolsets` includes an unusable toolset; omits unusable defaults otherwise            |
| `PATCH /sessions/{id}`                                         | Returns 400 if newly added `enabledToolsets` are unusable; keeps already-enabled toolsets                   |
| `POST /sessions/{id}/fork`, `POST /expired-sessions/{id}/fork` | Keeps only source toolsets the caller can use; falls back to usable defaults if none remain                 |
| Before calling the model in each Step                          | Sends only tools from usable toolsets                                                                       |
| Before executing a tool call                                   | Lists tools again; if the tool is no longer in a usable toolset, skips it and returns an error to the model |
| `GET /sessions/{id}/tools`                                     | Lists only tools from usable toolsets                                                                       |

A toolset that is enabled on a Session but no longer usable stays on the Session and offers no tools. If the user regains the permission later, its tools reappear.

## Permissions and Sharing

- A share grants another user or a group, or every signed-in user, read-only access to a Session. Recipients cannot send messages, approve calls, or view the queue and model inputs. A signed-in share does not appear in anyone's list and does not notify anyone. A new named share must name a catalog user or group that `aiChat.sharing.recipients` allows and that the caller can see. A ref that is not in the catalog used to be accepted and is now refused. Reading a share does not query the catalog. Sharing with a parent group lets only direct members read, unless sign-in expands parent groups.
- The Backstage guest user cannot read a signed-in share. A share that names the guest still works, and the guest can still read their own Sessions.
- When the permission framework is off, or when the policy returns ALLOW for `ai-chat.session.read`, recipients can read records within the share scope, signed-in shares included.
- When the policy returns `isSessionOwner`, recipients cannot read the Session even though the share still exists.
- When the policy returns `isSharedWith`, only named recipients can read the Session and the owner cannot. Signed-in shares do not match. Combine it with `isSessionOwner` using `anyOf`, and add `isSharedWithSignedInUsers` to open signed-in shares.
- Owners can fork their own Sessions. Recipients can also fork them; the new Session belongs to the user who forked it.

## Permission Policy Examples

All three examples below are ready to copy. Each example is a backend module that registers a policy via `policyExtensionPoint`. A backend can have only one policy; these examples handle AI Chat permissions and return ALLOW for everything else, so merge them into your own policy.

All three examples require:

- `permission.enabled: true` in `app-config.yaml`.
- `@backstage/plugin-permission-backend` installed in the backend.
- Dependencies: `@backstage/plugin-permission-common`, `@backstage/plugin-permission-node`, `@kwkevinchan/backstage-plugin-ai-chat-common`, `@kwkevinchan/backstage-plugin-ai-chat-backend`.

### Example 1: Owner-Only Read Access

Recipients cannot read shared Sessions. Owner access does not change.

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

### Example 2: Let a Group Stop Another User's Run

Members of `group:default/sre` can stop Runs in any Session they can read (their own Sessions and Sessions shared with them). All other users can stop Runs only in their own Sessions.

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

`ai-chat.session.read` is always checked before `ai-chat.run.cancel`. Because this policy returns ALLOW for `ai-chat.session.read`, SRE members can read only their own Sessions and Sessions shared with them. The owner must share a Session with `group:default/sre` before SRE members can stop its Run.

### Example 3: Restrict Toolsets by Group

Every user can use the `catalog` toolset. Only members of `group:default/platform` can use the `kubernetes` toolset. Toolset ids must match keys in `aiChat.toolsets`.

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

Register the module in your backend `index.ts`, for example `backend.add(ownerOnlyPolicyModule);`.
