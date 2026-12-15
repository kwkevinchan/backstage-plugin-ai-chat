---
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory': minor
---

Add the `repo-memory` `ContextProvider` (`createRepoMemoryContextProvider` and `parseRepoMemoryFile`) to load `.ai-chat/memory/*.md` files from the Catalog entity's repository using `UrlReaderService.search`, match `paths` globs, enforce caller entity read permissions, and annotate entries whose `last_verified` is older than 180 days as stale.
