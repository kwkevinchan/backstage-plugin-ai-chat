---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Add the optional `aiChatNotificationsModule` backend module to notify session owners via Backstage Notifications when a run ends because its lease expired. Notifications include only the session title (when set) and a link to `/ai-chat/<sessionId>`, never conversation content.
