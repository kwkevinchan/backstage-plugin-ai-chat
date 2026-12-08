---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat': patch
'@kwkevinchan/backstage-plugin-ai-chat-common': patch
---

Page the session lists, and harden the copy and the persistence.

- `GET /sessions` and `GET /expired-sessions` return a page: `limit` (1 to 200, default 50) and an opaque `cursor`, with `nextCursor` in the answer. Before this change `GET /sessions` returned every session of the user; a client that reads the list itself must follow `nextCursor`. A page can be short or empty and still carry a `nextCursor`: the sessions that `ai-chat.session.read` denies are left out after the page is cut, and the cursor is that of the last row read. The conversation list and the Expired tab have a **Load more** button, and `ChatSessionList`, `ChatExpiredSessionList` and `AiChatApi` (`listSessionPage`, and `limit` and `cursor` for the expired sessions) follow.
- Copying a session whose agent is no longer defined uses the default agent. A title, a naming source and an attachment name are cut at a character, not in the middle of a surrogate pair.
- `GET /sessions/:id/tools` leaves out the external tools that the policy denies.
- The write of an expired session to the bucket is cancelled when it times out.
- Writes and reads of many items, images and expired sessions go in batches, so a session with more than a few hundred items, or a purge of a thousand sessions, no longer fails on the limits of SQLite.
- The migrations of the images and of the expired sessions refuse to go down while their tables have rows.
- An agent id has at most 64 characters. A model call and write limit of `0` refuses at once. `afterSeq` is at most 2147483647.
