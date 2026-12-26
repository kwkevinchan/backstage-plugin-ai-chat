---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Harden delegation and async-task reliability:
- Compensate `startDelegation` with bounded `stopDelegation` when `store.createRecord` fails, revoking unused refresh tokens and preventing draft retry when compensation fails.
- Converge all `auto_approve_pending` failure and timeout exits to downgrade unexpired drafts to `awaiting_confirm` (or `expired`).
- Map `DelegationDraftFormatInvalid` and `DelegationDraftEmptySteps` to HTTP `502` and `DelegationDraftTimeout` to HTTP `504`.
- Bound `reconcileFallbackReports`, `hasActiveDelegation`, and `hasRecentCircuitBreakerTrip` with per-query timeouts, total latency budgets, and capped concurrency.
- Add periodic lease heartbeat renewal and abort alignment to `StartAsyncTask`, wrap direct-start tools with `AuditedToolGateway`, align `latestAsyncTask` and `syncSessionTasks` projection invariants by `(sourceId, taskId)` and `noteSeq > snapshotSeq`, and guard async-task argument normalization against excessive nesting depth.
