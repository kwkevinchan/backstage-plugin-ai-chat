---
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory': minor
---

Add personal memory CRUD API endpoints (`POST /api/ai-chat/memories` and `PATCH /api/ai-chat/memories/:id`), `MemoryStore.update(userRef, id, patch)` with search token re-indexing and optional `kind` on `upsert`, and four user-scoped Backstage Actions (`memory.list`, `memory.save`, `memory.update`, `memory.delete`) registered via `actionsRegistryServiceRef` for approval-gated memory management.
