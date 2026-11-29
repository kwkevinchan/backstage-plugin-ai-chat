---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
'@kwkevinchan/backstage-plugin-ai-chat': minor
---

Keep a session in S3 or an S3-compatible store before the retention deletes it, and let its owner read it.

- Backend: with `aiChat.retention.expired.store: s3` (and `aiChat.retention.expired.s3`, the same settings as `aiChat.attachments.s3`), the hourly retention task writes each session it deletes to the bucket as one JSON object (`<prefix><session id>.json`, format version 1: the session, its runs, items and queued messages; not its shares nor the bytes of its images), and deletes the session only once the object is written. A session whose write fails stays and is tried again the next hour. Each write is recorded with the auditor (`session-expire`). The migration `20260113000000_expired_sessions.js` adds the table `expired_sessions` that lists them. With the default `none`, nothing is kept and the retention deletes as before.
- Routes: `GET /expired-sessions`, `GET /expired-sessions/:id` and `POST /expired-sessions/:id/fork`. Only the owner reads an expired session; anyone else, also a sharee of the session before it expired, gets 404. A copy holds the messages and plans, without images.
- Common: `ChatExpiredSession`, `ChatExpiredSessionSummary`, `ChatExpiredSessionList` and the paths `expiredSessions`, `expiredSession`, `forkExpiredSession`.
- Frontend: `AiChatApi` has `listExpiredSessions`, `getExpiredSession` and `forkExpiredSession`. When the backend keeps expired sessions, the conversation list of the chat page has an **Expired** tab; an expired session opens read-only at `<page>/expired/<id>`, with **Copy to my sessions**. An implementation of `AiChatApi` of its own needs the three new methods.
