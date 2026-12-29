---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat': minor
---

The model now gets a light page card on every route. The page outline is stored with the message and read on demand by `read_current_page`, which is read-only and runs without approval by default. `aiChat.pageContext.routes` only adds information to the card. Set `aiChat.policy.read_current_page: ask` to get the approval card and a new capture back.
