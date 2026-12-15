# @kwkevinchan/backstage-plugin-ai-chat-backend-module-memory

## 0.1.0

### Minor Changes

- 635e675: Add the optional `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory` backend module providing a pluggable per-user `MemoryStore` interface (PostgreSQL and in-memory implementations), 30-day short-term TTL / promotion / compaction lifecycle management, asynchronous `SchedulerService` extraction with trust-boundary enforcement, `ContextProvider` injection, and user-scoped `GET/DELETE /memories` endpoints.
- 942efd1: Add the `repo-memory` `ContextProvider` (`createRepoMemoryContextProvider` and `parseRepoMemoryFile`) to load `.ai-chat/memory/*.md` files from the Catalog entity's repository using `UrlReaderService.search`, match `paths` globs, enforce caller entity read permissions, and annotate entries whose `last_verified` is older than 180 days as stale.

### Patch Changes

- Updated dependencies [3b6c8f8]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.4.0
