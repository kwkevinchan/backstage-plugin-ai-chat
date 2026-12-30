---
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a': minor
---

`a2a:send-message` sends the user of the calling credentials as `backstageUserRef`. It now refuses `metadata` keys that start with `backstage` or `aiChat`, and an `aiChat.requestedBy` that is not the calling user.
