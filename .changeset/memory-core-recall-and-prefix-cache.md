---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-node': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory': minor
---

Redesign personal memory storage, retrieval, and prompt-cache placement:

- Add optional `placement?: 'prefix' | 'trailing'` to `ContextProvider` in `@kwkevinchan/ai-chat-harness` (and persist `prefixProvided` in `ModelInputRecord` / `KnexModelInputLog`), placing cache-stable prefix context as the first `user` message before summaries and history without entering `system`.
- Separate memory retention (`kind`) from always-injected Core membership (`pinned`) via migration `20260125000000_memory_pinned.js` (backfilling existing `stated` + `long_term` rows as `pinned = true`), split injection into `personal-memory-core` (`prefix`, never calling `recordUsage`) and `personal-memory-recall` (`trailing`, Recall Pool excluding Core IDs with per-run LRU snapshot cache and multi-sentence query assembly).
- Rank Recall Pool candidates with three-dimensional weighted scoring (`relevance`, `recencyDecay`, `importance`) and optional `aiChat.memory.embedding` pgvector hybrid RRF (`k = 60`) with automatic degradation to pure PostgreSQL full-text search.
- Export `createAiChatMemoryModule({ createStore })` for external `MemoryStore` injection, serialize `PgMemoryStore.upsert` per user with `pg_advisory_xact_lock`, purge dead extraction queue rows (`attempts >= 3`), forward `AbortSignal` into `MemoryExtractor.extract`, log structured 503 organize preview warnings without memory text, and support slash-containing branches and malformed-file warnings in `repoMemoryContext`.
