---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

On PostgreSQL, cancelling a run reaches the replica that runs it within milliseconds. That replica listens for a notification whose payload is the run id, and aborts the loop the same way a heartbeat that finds the cancel request does. The 10 second heartbeat remains the fallback, including while the listener is down or reconnecting. SQLite does not use the notification.
