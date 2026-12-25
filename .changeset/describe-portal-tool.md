---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
---

Add the built-in read-only tool `describe_portal`. The model calls it to learn which plugins, pages and entity tabs the portal has, so that it does not guess paths. The frontend sends the list in the new optional `portal` field of the send and insert requests; it is not stored and not part of the system prompt. Turn the tool off with `aiChat.policy.describe_portal: deny`.
