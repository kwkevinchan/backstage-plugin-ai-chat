---
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory': minor
---

Add backend support for user-triggered personal memory organization: `POST /api/ai-chat/memories/organize/preview` (non-mutating LLM preview using `aiChat.memory.extractionModel` or `aiChat.llm` with `aiChat.memory.organizeTimeoutSeconds`), `POST /api/ai-chat/memories/organize/apply` (atomic optimistic-concurrency apply with content-only revisions and 409 conflict reporting), usage metadata fields on `GET /api/ai-chat/memories`, optional `MemoryStore.applyOrganization` on both `MemoryMemoryStore` and `PgMemoryStore`, and `FOR UPDATE` row locking on `PgMemoryStore` read-modify-write paths.
