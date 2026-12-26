---
'@kwkevinchan/ai-chat-harness': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Fix cross-feature state handling and share/fork boundary issues:

- Scope `decideNextAction`, `rangesOf`, and `placeInserted` to the foreground run's `runId` when present so unowned background `agent_message` items (such as delegation reports) cannot prematurely complete an active foreground run or mark unread `inserted` messages as read.
- Redact `user_message.page`, downgrade entity references to `readable: false` (without snapshots), and omit text references past `outputsUpToSeq` for share viewers, and re-verify copied `user_message` entity references and entity-bound pages against the caller's Catalog permissions on non-owner forks.
- Persist resolved `modelId` and `reasoningEffort` when `StartNextQueued` starts a queued run so subsequent `RetryRun` preserves the run's model and reasoning effort, and normalize the `page` passed into `buildRunRequest` across `SendMessage`, `StartNextQueued`, `RetryRun`, and `DecideApproval` to `{ path, entityRef }`.
