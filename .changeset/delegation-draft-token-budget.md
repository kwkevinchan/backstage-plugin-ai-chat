---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

The built-in prompt that drafts a delegation plan asks for at least 30,000 tokens for each agent step, within the upper bound. Before, its example had 10,000 tokens, models copied it, and the run could stop in its first step. With the default `aiChat.delegation.autoApprove.maxBudget.maxTotalTokens` of `30000`, such a plan is not approved automatically. Raise that setting to allow it. The prompt also asks for a `role` on every agent step, because a step without one runs as a coder, and for the known identifiers in the instructions of the step.
