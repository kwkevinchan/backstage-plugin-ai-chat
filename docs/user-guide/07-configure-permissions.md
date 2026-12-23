English | [繁體中文](../zh-TW/user-guide/07-configure-permissions.md)

# 07 — Control Reads, Stops, and Toolsets with a Permission Policy

## Goal

Use a Backstage permission policy to decide three things: who can read a Session, who can stop a Run, and who can use which toolset. This guide gives a complete permission policy module. You can copy it and then change it for the rules of your organization.

**When to use it**

- Only one group can use a toolset that changes things. For example, only the platform team can use `catalog-write`.
- An on-call group must be able to stop a Run in a Session that other users share with them.
- A rule of your organization says that only the owner can read a Session, also with a share.

**When not to use it**

- To decide whether a tool call needs approval: use the tool policy `aiChat.policy`. See [06 — Set the Tool Policy, Approvals, and the Write Limit](06-tool-policy-and-approvals.md). Permissions do not decide approvals.
- To hide some actions from the model: use toolsets. See [03 — Add Backstage Actions as Toolsets](03-add-backstage-actions.md).
- To let an administrator read the Sessions of all users: a permission policy cannot do this. Conditions can only make the scope smaller. A user who is not the owner always needs a share.
- If the owner and the people a share names can read, and all users can use all toolsets: you do not need a permission policy. This is the behavior when the permission framework is off.

## Prerequisites

- You completed [01 — Install and Connect a Model](01-install-and-connect.md) and [03 — Add Backstage Actions as Toolsets](03-add-backstage-actions.md).
- Your Backstage backend uses the new backend system (`createBackend()`).
- For the terms, see the [Glossary](../glossary.md): permission, permission policy, toolset, share.
- For the routes that each permission controls, see the [Permissions Reference](../reference/permissions.md).

## Steps

1. Turn on the permission framework in `app-config.yaml`:

   ```yaml
   permission:
     enabled: true
   ```

   This is a Backstage setting, not part of `aiChat`. If `permission.enabled` is not `true`, the framework answers ALLOW to each question, and the backend uses the default rules in this table.

   | Permission             | When the permission framework is off            |
   | ---------------------- | ----------------------------------------------- |
   | `ai-chat.session.read` | The owner and the people a share names can read |
   | `ai-chat.run.cancel`   | Only the owner can stop a Run                   |
   | `ai-chat.toolset.use`  | All users can use all toolsets                  |

2. Install the permission packages in the backend package:

   ```sh
   yarn --cwd packages/backend add @backstage/plugin-permission-backend @backstage/plugin-permission-common @backstage/plugin-permission-node @kwkevinchan/backstage-plugin-ai-chat-common
   ```

   You installed `@kwkevinchan/backstage-plugin-ai-chat-backend` in 01.

3. Add `packages/backend/src/aiChatPermissionPolicy.ts`. This policy does three things:

   - `ai-chat.session.read`: it answers ALLOW. The owner and the people a share names can read, as in the default.
   - `ai-chat.run.cancel`: the owner can stop the Runs of their own Sessions. Members of `group:default/sre` can stop the Runs of all Sessions that they can read.
   - `ai-chat.toolset.use`: all users can use `catalog-read`. Only members of `group:default/platform` can use `catalog-write`.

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
         // The default rule: the owner and the people a share names.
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

       // Permissions of other plugins: merge your own rules here.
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

   - A toolset id must be a key of `aiChat.toolsets`. A user cannot use a toolset that the condition does not list.
   - `ownershipEntityRefs` are the user and group refs that Backstage finds at sign-in.
   - One backend can have only one permission policy. If you already have a policy, merge the three `if` blocks into it. Do not add a second module.

4. Add the permission backend and this module to `packages/backend/src/index.ts`:

   ```ts
   import { aiChatPermissionPolicyModule } from './aiChatPermissionPolicy';

   backend.add(import('@backstage/plugin-permission-backend'));
   backend.add(aiChatPermissionPolicyModule);
   ```

5. If a rule of your organization says that only the owner can read, replace the `ai-chat.session.read` block of step 3 with this block:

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

   Then the people a share names cannot read the Session. The share records stay. `group:default/sre` can also stop only the Runs of its own Sessions, because a stop always checks the read first.

6. Restart the backend. Check with two users:

   | What to check                              | How to check                                                                                                                                               | Expected result                        |
   | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
   | Toolsets                                   | A user who is not in `group:default/platform` calls `GET /api/ai-chat/toolsets`                                                                            | The list does not have `catalog-write` |
   | Turn on a toolset that the user cannot use | The same user adds `catalog-write` to `enabledToolsets` with `PATCH /api/ai-chat/sessions/<session id>`                                                    | 400                                    |
   | Stop a Run                                 | The owner shares the Session with a user who is not in `group:default/sre`. That user calls `POST /api/ai-chat/sessions/<session id>/runs/<run id>/cancel` | 404                                    |
   | The on-call group stops a Run              | The owner shares the Session with `group:default/sre`. A member of the group calls the same route                                                          | 202                                    |

## Result

- If `ai-chat.session.read` does not pass, the backend answers 404, the same as for a Session that does not exist.
- This rule also applies to the owner. If the policy answers DENY for the owner, or the condition does not match, the owner gets 404 on all routes that only the owner can use. This includes sending a message, inserting a message, approvals, the queue, image uploads, changing a Session, deleting a Session, and shares.
- A policy with only the `isSharedWith` condition stops the owner from reading or changing their own Session. To use `isSharedWith`, put it in `anyOf` together with `isSessionOwner`. `isSharedWith` does not match a signed-in share. Add `isSharedWithSignedInUsers` to `anyOf` to open those shares. This is intentional: an organization that already wrote a condition policy must add the new condition after upgrade.
- Conditions can only make the scope smaller. A user who is not the owner can read only with a share that is not revoked. If the condition allows but there is no share, the backend answers 404.
- Only the route that stops a Run uses `ai-chat.run.cancel`. The backend asks `ai-chat.session.read` first, and then `ai-chat.run.cancel`. If one of them does not pass, the answer is 404.
- If the permission framework is on and the policy answers ALLOW for `ai-chat.run.cancel`, the people a share names (a user or a group) can also stop the Run of the owner. A person who can read only through a signed-in share cannot. This example answers ALLOW only for `group:default/sre`.
- A toolset that `ai-chat.toolset.use` does not allow is not in the list of `GET /toolsets`, and the model does not get its tools. If the model asked for a tool, but the tool is no longer allowed before it runs, the call does not run and the model gets an error result.
- A toolset that is on, but that the user can no longer use, stays in the Session and gives no tools. When the user gets the permission again, the tools come back.

Permissions in this guide:

| Permission             | Export name                   | Resource type     | Conditions                                                    |
| ---------------------- | ----------------------------- | ----------------- | ------------------------------------------------------------- |
| `ai-chat.session.read` | `aiChatSessionReadPermission` | `ai-chat-session` | `isSessionOwner`, `isSharedWith`, `isSharedWithSignedInUsers` |
| `ai-chat.run.cancel`   | `aiChatRunCancelPermission`   | `ai-chat-session` | `isSessionOwner`, `isSharedWith`, `isSharedWithSignedInUsers` |
| `ai-chat.toolset.use`  | `aiChatToolsetUsePermission`  | `ai-chat-toolset` | `isToolset`                                                   |

`@kwkevinchan/backstage-plugin-ai-chat-common` exports the three permissions. `@kwkevinchan/backstage-plugin-ai-chat-backend` exports the conditions and the `create...ConditionalDecision` functions. For the rules of each route and more examples, see the [Permissions Reference](../reference/permissions.md).

## Troubleshooting

| Problem                                                      | Cause and fix                                                                                                                                                                 |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The policy has no effect, and all users can use all toolsets | `permission.enabled` is not `true`, or the backend does not add `@backstage/plugin-permission-backend`. Check step 1 and step 4                                               |
| The owner gets 404 for their own Session                     | The policy answers DENY for `ai-chat.session.read`, or the condition does not match the owner. This happens when you use only `isSharedWith`. Add `isSessionOwner` to `anyOf` |
| A member of the on-call group gets 404 when they stop a Run  | The group cannot read this Session. The owner must share the Session with that group first                                                                                    |
| A person that a share names can stop the Run of the owner    | The policy answers ALLOW for `ai-chat.run.cancel`. Return the `isSessionOwner` condition instead                                                                              |
| A user gets 400 when they turn on a toolset                  | The toolset is not in the `toolsetIds` of `isToolset`. Make sure that the id is the same as the key in `aiChat.toolsets`                                                      |
| A new Session has no tools                                   | The user cannot use any toolset with `default: true`. Add a common toolset to `toolsetIds`, or set it to `default: true`                                                      |

---

Previous: [06 — Set the Tool Policy, Approvals, and the Write Limit](06-tool-policy-and-approvals.md) | Next: [08 — Set Run Limits](08-set-limits.md) | Back to [User Guide](README.md)
