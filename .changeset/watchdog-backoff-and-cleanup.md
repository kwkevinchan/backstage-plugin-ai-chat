---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Back off failing async-task watchdog polls exponentially by consecutive failure count (capped at `aiChat.asyncTaskWatchdog.maxBackoffSeconds` and reset to zero on a successful check) and clear stale `async_task_watches` rows on startup when `aiChat.asyncTaskWatchdog.enabled` is `false`.
