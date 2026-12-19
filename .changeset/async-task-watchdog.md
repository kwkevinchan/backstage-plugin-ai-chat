---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
---

Add a background async-task watchdog (`ai-chat-watch-async-tasks`, global scheduler task) backed by a new `async_task_watches` table (`ON DELETE CASCADE` on `sessions`) and optional `aiChat.asyncTaskWatchdog` settings (`enabled`, defaulting to `true`; `intervalSeconds`, `batchSize`, `maxBackoffSeconds`, `orphanGraceSeconds`, `maxAgeSeconds`). When a tracked task reaches `completed`, `failed`, or `canceled`, the watchdog atomically claims notification, emits an `AsyncTaskSignal` on `ai-chat` (without the `activity` field), sends a Backstage Notification containing only the session title, status, and link (when `aiChatNotificationsModule` is installed), and records an `async-task-terminal` audit event.
