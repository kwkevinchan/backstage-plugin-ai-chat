---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Draft delegation plans that an agent step can finish. The built-in prompt no longer has an example budget, because models copied its 10,000 tokens and the run stopped in its first step. A drafted plan now gets the limits of `aiChat.delegation.upperBound.budget`, unless the user asks for smaller ones. The default of `upperBound.budget.maxTotalTokens` is `500000` instead of `100000`. The code agent caps the value at its own ceiling, so upgrade it too. The prompt also asks for a `role` on every agent step, because a step without one runs as a coder, and for the known identifiers in the instructions of the step.

With the default `aiChat.delegation.autoApprove.maxBudget`, such a plan is not approved automatically. To allow it, raise `maxTotalTokens`, `maxToolCalls` and `maxWallClockSeconds` above the limits of the plan, and set `upperBound.budget.maxSteps` below `autoApprove.maxBudget.maxSteps`.
