---
'@kwkevinchan/backstage-plugin-ai-chat': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat-common': patch
---

**Send now** on a queued message stops the current run and sends that message at
once, through the new `POST /sessions/{id}/queue/{queuedId}/send-now`. It works
while a run is running or waits for approval and while the queue is paused.
`AiChatApi` has a new `sendQueuedNow`.
