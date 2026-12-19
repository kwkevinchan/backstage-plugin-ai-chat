---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Add the two use cases of delegated runs, both behind switches that default to off:

- Proactive reports: with `aiChat.delegation.proactiveReport.enabled`, dispatching an asynchronous task prepares a one-step, read-only report. When the watchdog sees the task end, a report run reads that one task through the delegated user token and posts the outcome as an assistant reply, without a confirmation card and without using the subagent chain quota. `aiChat.delegation.proactiveReport.ssoSessionMaxSeconds` (default `36000`) caps how long the grant waits. The report's 10 minute wall-clock budget starts when the task ends, and only the tokens the report generates count against its token budget, so a long task or a long conversation does not use it up.
- Subagent steps: a subagent can declare a step it adds to its own plan with the built-in `add_plan_step` tool. Steps linked to a plan step run under the plan limits; unlinked ones are queued as pending actions and raise the circuit breaker count. Added steps count against the chain limit of 10 steps and are listed in the report.
- Propose a delegation from a chat: with delegation enabled, a user-present run offers the model a `propose_delegation` tool. It takes no input and only triggers the existing plan proposal, which drafts from the user's latest message and shows the confirmation card (or starts at once under automatic approval). It is not offered to delegated runs.

Also record `delegation-run-start` and `delegation-run-end` audit events, add `usedSteps` to `delegation-redispatch`, emit `delegation-direct-write` once per call, and add the `delegation_chains.async_task_id`, `async_task_binding_json`, and `dynamic_steps_json` columns.

The harness `DelegatedRunHooks.onUsage` delta now also carries `inputTokens` and `outputTokens`.
