---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Add the optional `aiChatNotificationsModule` backend module to notify session owners via Backstage Notifications when a run ends as `expired`: its lease expired, or the backend shut down before the run finished. The owner gets one notification per session, with only the session title (when set) and a link to the session, never conversation content. The link is `/ai-chat/<sessionId>` by default; `aiChat.notifications.linkPath` sets the path of the chat page.
