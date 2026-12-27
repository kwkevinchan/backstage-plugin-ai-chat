---
'@kwkevinchan/backstage-plugin-ai-chat': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a': patch
'@kwkevinchan/backstage-plugin-ai-chat-node': patch
---

Fixes to external A2A agents:

- After a user authorizes, the chat sends their question again when the agent
  has no task yet.
- An `aiChat.a2a.targets` entry with `auth.type: oauth2-token-exchange` now
  stops the start of the backend, because Backstage Actions cannot use it.
- A long task that is handed off can be polled with the `a2a` preset.
- A binary artifact can be up to 5 MB. A larger one is recorded as a summary,
  and two files in one artifact stay two files.
- The authorization card has no button when this backend cannot authorize the
  user (`auth.required` has a new optional `canAuthorize`).
- The OAuth callback keeps the sub path of `app.baseUrl`, and the chat removes
  its `a2aTaskId` query parameter.
