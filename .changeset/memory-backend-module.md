---
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory': minor
---

Add the optional `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory` backend module providing a pluggable per-user `MemoryStore` interface (PostgreSQL and in-memory implementations), 30-day short-term TTL / promotion / compaction lifecycle management, asynchronous `SchedulerService` extraction with trust-boundary enforcement, `ContextProvider` injection, and user-scoped `GET/DELETE /memories` endpoints.
