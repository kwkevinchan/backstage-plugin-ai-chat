English | [繁體中文](../zh-TW/code-tour/03-approvals-and-permissions.md)

# 03 — Approvals and Permissions

- **Covered paths**:
  - `packages/ai-chat-harness/src/domain/policy.ts`
  - `packages/ai-chat-harness/src/application/steps/callModel.ts`
  - `packages/ai-chat-harness/src/application/steps/classifyToolCall.ts`
  - `packages/ai-chat-harness/src/application/steps/executeTools.ts`
  - `plugins/ai-chat-backend/src/application/run/DecideApproval.ts`
  - `plugins/ai-chat-backend/src/application/run/resumeIfDecided.ts`
  - `plugins/ai-chat-backend/src/adapters/tools/toolGuard.ts`
  - `plugins/ai-chat-backend/src/application/AuditedToolGateway.ts`
  - `plugins/ai-chat-backend/src/adapters/backstage/PermissionAccessControl.ts`
  - `plugins/ai-chat-backend/src/application/ToolsetScope.ts`
- **Reference commit**: `0cd9dd1`
- **Reading depth**: Core flow

## Question

When the model asks to call a tool that changes something, what decides whether to ask the user? After the user selects allow, what confirms that the user can do this? In which layer are the Backstage permissions checked?

## Summary

The three concerns are in three places. The tool policy is the pure function `decidePolicy` in the core `domain/`. It is calculated when the model makes the call, and it is stored on the record of the call. The approval is the use case `DecideApproval` in the backend `application/`. Only the owner can decide, and the decision is written as an `approval` item. The permission is the answer of the Backstage permission framework. The backend asks through the `AccessControl` port, and the implementation is in `adapters/backstage/`. Immediately before a tool runs, the backend checks it again with the current configuration.

## Narrative

Compared with web MVC: the tool policy is like a validation rule on a model, the approval is like a controller action that needs the owner identity, and the permission is like the authorization middleware that Backstage supplies. None of the three replaces another. The permission decides which toolsets the user can use, which conversations the user can read, and whether the user can stop a Run. The permission does not decide whether a tool call needs approval.

While the Run waits for approval, its state is `waiting_approval`. No backend holds its lease, and no timer runs. The user can make the decision on any backend. That backend gets the lease and continues the Run.

## Diagram

![Approvals and permissions](../images/code-tour-03-approvals-and-permissions.excalidraw.svg)

## Step-by-step

1. **Give the model only the tools it can use.**
   - **What**: Each Step calculates the toolset again: the conversation has it open, the Agent lists it, and the user has `ai-chat.toolset.use`. The model does not get tools whose policy is `deny`.
   - **Why**: When an administrator changes the permission policy, the change applies at the next Step. It does not wait for a new Run.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/ToolsetScope.ts#ToolsetScope`
     - `plugins/ai-chat-backend/src/adapters/tools/toolGuard.ts#listWithToolsets`
2. **Calculate the tool policy of this call.**
   - **What**: `decidePolicy` checks in order. If the configuration says `deny`, the policy is `deny`. If the tool is not read-only, or is in the `egress` toolset, the policy is `ask`. Other tools follow the configuration, and the default is `allow`. The result is stored in the `policy` of the `tool_call` item.
   - **Why**: Even a configuration of `allow` cannot let a tool that changes something skip approval. Because the policy is stored on the item, the backend that continues the Run does not calculate it again.
   - **Where**:
     - `packages/ai-chat-harness/src/domain/policy.ts#decidePolicy`
     - `packages/ai-chat-harness/src/application/steps/callModel.ts#callModel`
3. **Close the calls that cannot run immediately.**
   - **What**: If the tool does not exist, or the input does not match the schema, the result is `invalid`. If the policy is `deny`, or the call is over the tool call limit, the result is `denied`. These results are written in the same append as the call.
   - **Why**: These calls do not need to ask the user. One write means that the log has no intermediate state of "a call that will never have a result".
   - **Where**: `packages/ai-chat-harness/src/application/steps/classifyToolCall.ts#classifyToolCall`
4. **Stop and wait for approval.**
   - **What**: `needsApproval` returns true for a call whose `policy` is `ask` or that is not read-only. If `decideNextAction` finds such a call without a decision, it returns `wait_approval`. `RunSupervisor` writes the Run as `waiting_approval`, clears the lease and releases the slot.
   - **Why**: The calls of one Step run only after all of them have a decision. This prevents writes that run only half.
   - **Where**:
     - `packages/ai-chat-harness/src/domain/policy.ts#needsApproval`
     - `packages/ai-chat-harness/src/domain/nextAction.ts#decideNextAction`
5. **The user sends a decision.**
   - **What**: `POST /sessions/:id/tool-calls/:callId/decision` goes to `DecideApproval`. It first makes sure that the caller is the owner and that `ai-chat.session.read` allows it. Then it makes sure that this call needs approval, has no result, and that the Run is in `waiting_approval`. Last, it writes an audit event and an `approval` item.
   - **Why**: A person who has a share can read the conversation but cannot approve. When two requests decide the same call at the same time, the unique index on the items lets the decision that is written first apply.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/run/DecideApproval.ts#DecideApproval`
     - `plugins/ai-chat-backend/src/application/session/sessionRead.ts#assertOwnerCanRead`
6. **Continue after all calls have a decision.**
   - **What**: `resumeIfDecided` makes sure that no call of this Step still waits, reserves a slot, and then calls `acquireLease`. The request that gets the lease starts the loop, and its response is the stream of the Run.
   - **Why**: Any backend can receive the last decision. `acquireLease` is a conditional UPDATE, so the database decides which request gets it.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/run/resumeIfDecided.ts#resumeIfDecided`
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#acquireLease`
7. **Check again before the tool runs.**
   - **What**: `executeTools` writes a `denied` result for a refused call. For a call that is not read-only, it calls `heartbeat` one time, then writes `tool_started`. `runGuardedExecute` uses the current configuration to make sure that the tool still exists, is still read-only, that the input still matches the schema, and that the policy did not change. Then it uses one write from the write limit.
   - **Why**: A long time can pass between the call and the approval. If the configuration changed, an old approval cannot let the call run as before.
   - **Where**:
     - `packages/ai-chat-harness/src/application/steps/executeTools.ts#executeTools`
     - `plugins/ai-chat-backend/src/adapters/tools/toolGuard.ts#runGuardedExecute`
8. **Record each write.**
   - **What**: Before a tool that is not read-only runs, `AuditedToolGateway` opens a `tool-call-invoke` audit event. At the end, it records success or failure.
   - **Why**: `DecideApproval` records the approval, and this place records the run. Only the two events together tell who allowed the call and when it ran.
   - **Where**: `plugins/ai-chat-backend/src/application/AuditedToolGateway.ts#AuditedToolGateway`
9. **The three permission questions.**
   - **What**: `AccessControl` has only three methods: can the user read the conversation, can the user stop the Run, and which toolsets can the user use. `PermissionAccessControl` answers with the Backstage permission framework. DENY refuses even the owner. ALLOW falls back to "the owner or a person who has a share".
   - **Why**: An administrator must not read the conversations of other people only because the permission policy returns ALLOW. When the permission framework is off, the answers are the same as those of `OwnerOrShareAccessControl`.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/ports/AccessControl.ts#AccessControl`
     - `plugins/ai-chat-backend/src/adapters/backstage/PermissionAccessControl.ts#PermissionAccessControl`
     - `plugins/ai-chat-backend/src/integration/__testUtils__/OwnerOrShareAccessControl.ts#OwnerOrShareAccessControl`

## Rules

| Rule                                                                                                       | Test that guards it                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deny` always wins; tools that are not read-only or are in `egress` are always `ask`                       | `packages/ai-chat-harness/src/domain/policy.test.ts`                                                                                                    |
| The calls of one Step run only after all have a decision; refused calls do not run                         | `packages/ai-chat-harness/src/application/approvalGate.model.test.ts`                                                                                   |
| An approval runs the stored input, runs it only one time, and only the owner can decide                    | `plugins/ai-chat-backend/src/integration/hostFlows.test.ts`                                                                                             |
| Two backends receive the same decision at the same time, and the tool runs only one time                   | `plugins/ai-chat-backend/src/integration/twoBackends.test.ts`                                                                                           |
| The check before the run: the tool is gone, is no longer read-only, the schema changed, the policy changed | `plugins/ai-chat-backend/src/adapters/tools/toolGuard.test.ts`                                                                                          |
| DENY, ALLOW and CONDITIONAL of the permission policy                                                       | `plugins/ai-chat-backend/src/adapters/backstage/PermissionAccessControl.test.ts`, `plugins/ai-chat-backend/src/integration/ownerReadPermission.test.ts` |
| Each Step asks for the toolset permission again                                                            | `plugins/ai-chat-backend/src/integration/toolsetAccess.test.ts`                                                                                         |
| The write limit is counted across backends                                                                 | `plugins/ai-chat-backend/src/integration/writeQuota.test.ts`                                                                                            |

## Related

- [Permissions reference](../reference/permissions.md)
- [Security reference](../reference/security.md)
- [02 — The Loop of a Run](02-run-loop.md)
- [06 — Async Tasks](06-async-tasks.md)
