---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Catalog skills are read only from the repository that their entity file comes from. An absolute URL in `ai-chat.backstage.io/skill-path`, and a source location in another repository, now need an entry in the new `aiChat.skills.catalog.allowedUrls`. When two catalog entities have the same skill name, neither is loaded.
