---
'@kwkevinchan/backstage-plugin-ai-chat': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
'@kwkevinchan/backstage-plugin-ai-chat-node': minor
---

Allow delegation budgets without a limit. `aiChat.delegation.maxStepsPerChain`, `aiChat.delegation.upperBound.budget.*`, and `aiChat.delegation.autoApprove.maxBudget.*` accept `unlimited`, and the step limits are no longer fixed at 10. The defaults do not change. The budget fields of `DelegationBudget`, `ChatDelegationSummary`, and `DelegationWorkflowLimits` now have the type `number | 'unlimited'`. The code agent has its own ceilings, so upgrade and configure it first.
