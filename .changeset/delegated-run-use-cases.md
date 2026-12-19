---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Add the two use cases of delegated runs, both behind switches that default to off:

- Proactive reports: with `aiChat.delegation.proactiveReport.enabled`, dispatching an asynchronous task prepares a one-step, read-only report. When the watchdog sees the task end, a report run reads that one task through the delegated user token and posts the outcome as an assistant reply, without a confirmation card and without using the subagent chain quota. `aiChat.delegation.proactiveReport.ssoSessionMaxSeconds` (default `36000`) caps how long the grant waits.
- Subagent steps: a subagent can declare a step it adds to its own plan with the built-in `add_plan_step` tool. Steps linked to an open plan step run under the plan limits; unlinked ones are queued as pending actions and raise the circuit breaker count. Added steps count against the chain limit of 10 steps and are listed in the report.

Also record `delegation-run-start` and `delegation-run-end` audit events, add `usedSteps` to `delegation-redispatch`, emit `delegation-direct-write` once per call, and add the `delegation_chains.async_task_id`, `async_task_binding_json`, and `dynamic_steps_json` columns.
