---
'@kwkevinchan/backstage-plugin-ai-chat-node': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow': patch
---

Upgrade A2A protocol foundation and external runtime cancellation semantics:

- Add `{ type: 'error'; message: string }` to `ExternalRuntimeEvent` and sanitize, scrub inline secrets, and length-cap remote error messages in `ExternalRuntimeRunner` / `TurnRecorder` while keeping unexpected exceptions behind the generic O-01 message.
- Race `iterator.next()` against `req.signal` abort in `ExternalRuntimeRunner` so cancellation immediately emits `run.ended` (`cancelled`) with best-effort background cleanup and never misclassifies aborted turns as `failed`.
- Distinguish remote `canceled`/`cancelled` responses from `failed` in `module-workflow`.
- Update `module-a2a` to handle all 8 A2A task states, surface sanitized `FAILED`/`REJECTED` reasons without swallowing them, preserve `externalTaskId` on `AUTH_REQUIRED` and `WORKING`/`SUBMITTED`, retry once with `resubscribeTask` and hand off long-running tasks via `async.task`, add `a2a:cancel-task` with per-target `timeoutSeconds` across all A2A actions, forward `@` references and opt-in multimodal image attachments when supported by the Agent Card, merge streaming `append`/`lastChunk` artifact chunks, and decode text/JSON `raw` parts.
