---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat-node': patch
---

A run can list, read and ask the other sessions of its user, behind
`aiChat.conversations.crossSession.enabled` (off by default). `AiChatRunPolicy`
has a new `callChain` that keeps `ask_session` from calling back.
