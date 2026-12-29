---
'@kwkevinchan/backstage-plugin-ai-chat': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
---

Add a **Background tasks** view that lists the delegation plans, delegations
and async tasks of the signed-in user across all their conversations, with a
badge for what waits or runs and actions to authorize, discard, approve, stop,
refresh and sign in again. The backend serves it from
`GET /api/ai-chat/background-tasks`.

The backend adds the table `ai_chat_async_tasks`, filled from now on: an async
task that was started before the upgrade appears once its status is read or
changes.
