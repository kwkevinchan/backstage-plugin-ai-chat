---
'@kwkevinchan/backstage-plugin-ai-chat': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
---

Add personal memories management panel, `/api/ai-chat/memories` client methods, and `memories.enabled` capability advertisement on `GET /api/ai-chat/input-config` so the frontend hides the entry cleanly without 404 requests when the optional memory backend module is not installed.
