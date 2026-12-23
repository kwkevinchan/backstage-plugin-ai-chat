---
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Add shares with every signed-in user (`audience: 'signed-in'`). CreateChatShareRequest and ChatShare now include `audience`; omitting it keeps the previous named-subject behaviour. The guest user cannot read a signed-in share. Existing `isSharedWith` policies do not match signed-in shares: add `isSharedWithSignedInUsers` to `anyOf` to open them. A reader who can read only through a signed-in share cannot stop a Run, even when the policy returns ALLOW for `ai-chat.run.cancel`. Set `aiChat.sharing.signedInUsers.enabled: false` to refuse new signed-in shares; existing ones still grant read.
