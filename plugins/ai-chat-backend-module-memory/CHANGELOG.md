# @kwkevinchan/backstage-plugin-ai-chat-backend-module-memory

## 0.4.2

### Patch Changes

- 20a60d0: A backend module can now list, read and continue the conversations of a user through `aiChatConversationsExtensionPoint`. Every run it starts is delegated, waits for the user in the chat page for approvals (also in a session with automatic task approval), and can be restricted with a run policy (`readOnly`, `longTasks`, `personalMemory`) that is kept when the run is queued, approved or retried. This release adds a database migration. Update `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory` together with the backend plugin, or a run with `personalMemory: deny` still uses memory.
- 83e03cd: External callers can read personal memory but not change it by default. The
  `/memories` routes refuse changes from a delegated credential, and
  `actionScopeGateway.mcpDeniedActions` now also blocks `ai-chat:memory.save`,
  `ai-chat:memory.update` and `ai-chat:memory.delete` on MCP. A deployment that
  sets `mcpDeniedActions` itself keeps its own list.
- Updated dependencies [07042ff]
- Updated dependencies [20a60d0]
- Updated dependencies [b6c8162]
- Updated dependencies [40bb024]
- Updated dependencies [ed0e9bb]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.7.2

## 0.4.1

### Patch Changes

- 9287324: Vector search now works when the `pgvector` extension is in a schema that is not on the `search_path` of the plugin, for example with `backend.database.pluginDivisionMode: schema`. Before, the start failed with `type "vector" does not exist`. The modules look up the schema of the extension and use it for the type, the functions and the operators.
- Updated dependencies [f610514]
- Updated dependencies [b208409]
- Updated dependencies [f610514]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.7.1

## 0.4.0

### Minor Changes

- 9643d2f: In an app in Traditional Chinese (`zh-TW`), the texts that come from the backend
  are in it too: the errors of the API that a user can act on, the fixed results
  of a tool call that failed, and why a delegation ended.

  - The `error` of an answer and a `tool_result` have the new optional fields
    `code` and `params`, which the page finds its text by. `name` and `message`
    are unchanged, and a code that the page does not know shows the message.
    Records from before this version keep their English text.
  - `endReason` of a delegation is now a code in three more cases:
    `workflow_not_found`, `workflow_closed_without_result` and
    `workflow_ended_without_result`. They were English sentences.
  - The notification about an interrupted reply is in the language of the app when
    the owner last sent a message: Traditional Chinese for `zh-TW`, English for any
    other. The page sends the optional `language` with a message, and the backend
    keeps it in the new column `language` of the table `sessions`.
  - A card of `aiChat.quickPrompts` takes the optional `translations`, by the
    language of the app. A card without them works as before.

### Patch Changes

- Updated dependencies [e6a53f7]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.7.0

## 0.3.1

### Patch Changes

- 0a5c180: Fix several defects:

  - The memory module starts with an embedding of more than 2000 dimensions. It creates no HNSW index then, and compares the vectors exactly.
  - In a direct-start form, the Enter that ends an IME composition no longer starts the task.
  - `aiChat.mcp.maxEndpoints` and `aiChat.mcp.endpointIdleMs` now take effect.
  - A TechDocs search index with a missing field no longer stops the knowledge sync.
  - A file that an external agent returns is stored with the user of the conversation as its owner.

- Updated dependencies [0039648]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.6.1

## 0.3.0

### Minor Changes

- 546b08e: Redesign personal memory storage, retrieval, and prompt-cache placement:

  - Add optional `placement?: 'prefix' | 'trailing'` to `ContextProvider` in `@kwkevinchan/ai-chat-harness` (and persist `prefixProvided` in `ModelInputRecord` / `KnexModelInputLog`), placing cache-stable prefix context as the first `user` message before summaries and history without entering `system`.
  - Separate memory retention (`kind`) from always-injected Core membership (`pinned`) via migration `20260125000000_memory_pinned.js` (backfilling existing `stated` + `long_term` rows as `pinned = true`), split injection into `personal-memory-core` (`prefix`, never calling `recordUsage`) and `personal-memory-recall` (`trailing`, Recall Pool excluding Core IDs with per-run LRU snapshot cache and multi-sentence query assembly).
  - Rank Recall Pool candidates with three-dimensional weighted scoring (`relevance`, `recencyDecay`, `importance`) and optional `aiChat.memory.embedding` pgvector hybrid RRF (`k = 60`) with automatic degradation to pure PostgreSQL full-text search.
  - Export `createAiChatMemoryModule({ createStore })` for external `MemoryStore` injection, serialize `PgMemoryStore.upsert` per user with `pg_advisory_xact_lock`, purge dead extraction queue rows (`attempts >= 3`), forward `AbortSignal` into `MemoryExtractor.extract`, log structured 503 organize preview warnings without memory text, and support slash-containing branches and malformed-file warnings in `repoMemoryContext`.

- c913476: Add backend support for user-triggered personal memory organization: `POST /api/ai-chat/memories/organize/preview` (non-mutating LLM preview using `aiChat.memory.extractionModel` or `aiChat.llm` with `aiChat.memory.organizeTimeoutSeconds`), `POST /api/ai-chat/memories/organize/apply` (atomic optimistic-concurrency apply with content-only revisions and 409 conflict reporting), usage metadata fields on `GET /api/ai-chat/memories`, optional `MemoryStore.applyOrganization` on both `MemoryMemoryStore` and `PgMemoryStore`, and `FOR UPDATE` row locking on `PgMemoryStore` read-modify-write paths.
- b21d7ad: Add `aiChat.memory.personalNotice` and `aiChat.memory.repositoryNotice` (string up to 500 characters, `true`, or `false`) to customize or disable memory injection notices, add `aiChat.memory.extractionPrompt` (1–4000 characters, mutually exclusive with `extractionInstructions`) to replace the background memory extraction prompt in full, warn on startup if extraction prompt settings are set without `extractionModel`, and log a warning without retrying when a model returns valid JSON missing a `memories` array.

### Patch Changes

- 3f3cdf9: Internal refactor, no behavior change.
- Updated dependencies [711607c]
- Updated dependencies [3f5a2a3]
- Updated dependencies [1b0db29]
- Updated dependencies [ce90545]
- Updated dependencies [b520462]
- Updated dependencies [546b08e]
- Updated dependencies [3f3cdf9]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.6.0

## 0.2.0

### Minor Changes

- f5e814b: Add personal memory CRUD API endpoints (`POST /api/ai-chat/memories` and `PATCH /api/ai-chat/memories/:id`), `MemoryStore.update(userRef, id, patch)` with search token re-indexing and optional `kind` on `upsert`, and four user-scoped Backstage Actions (`memory.list`, `memory.save`, `memory.update`, `memory.delete`) registered via `actionsRegistryServiceRef` for approval-gated memory management.
- 4a0996a: Allow customizing built-in prompts and untrusted-data notices via `app-config.yaml` (`aiChat.prompts.*` and `aiChat.memory.extractionInstructions`), preserve the user's original language in the default `SUMMARY_PROMPT`, and harden memory extraction JSON parsing against `<think>...</think>` blocks and surrounding prose.

### Patch Changes

- 2a61141: Instruct memory extraction models to preserve the user's original language and wording without translating into English, preventing non-English `stated` memories from being downgraded to `inferred` by the source trust boundary and improving keyword recall.
- Updated dependencies [4c6dbe7]
- Updated dependencies [c3224fd]
- Updated dependencies [59dcc4a]
- Updated dependencies [def1208]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.5.0

## 0.1.1

### Patch Changes

- 2f0541e: Unescape double-quoted and single-quoted YAML frontmatter scalars in repository memory files (`title`, `paths`, `last_verified`).
- 38fdf22: Unify LLM, embedding, and OAuth 2.0 `client_credentials` authentication management in `ai-chat-backend` for reuse by backend modules:

  - Add shared OAuth 2.0 `client_credentials` token caching and `fetch` wrapper, embedding provider extension types (`addEmbeddingProvider`), optional `setModelFetch`, and lazy `aiChatModelsExtensionPoint` in `@kwkevinchan/backstage-plugin-ai-chat-node`.
  - Support `auth` (`type: oauth2-client-credentials`, mutually exclusive with `apiKey`) on `aiChat.llm`, `aiChat.models.<id>`, `aiChat.embedding`, and `aiChat.embeddings.<id>` in `@kwkevinchan/backstage-plugin-ai-chat-backend`, with built-in `openai-compatible`, `openai`, `azure`, and `google` embedding providers and runtime access via `aiChatModelsExtensionPoint`.
  - Allow `@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge` and `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory` to reuse managed embeddings and LLMs via `embeddingId` / `modelId` (or default `aiChat.embedding` / `aiChat.llm`) while preserving full backward compatibility with inline endpoint settings and adding optional inline OAuth 2.0 `client_credentials` support.

- Updated dependencies [38fdf22]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.4.1

## 0.1.0

### Minor Changes

- 635e675: Add the optional `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory` backend module providing a pluggable per-user `MemoryStore` interface (PostgreSQL and in-memory implementations), 30-day short-term TTL / promotion / compaction lifecycle management, asynchronous `SchedulerService` extraction with trust-boundary enforcement, `ContextProvider` injection, and user-scoped `GET/DELETE /memories` endpoints.
- 942efd1: Add the `repo-memory` `ContextProvider` (`createRepoMemoryContextProvider` and `parseRepoMemoryFile`) to load `.ai-chat/memory/*.md` files from the Catalog entity's repository using `UrlReaderService.search`, match `paths` globs, enforce caller entity read permissions, and annotate entries whose `last_verified` is older than 180 days as stale.

### Patch Changes

- Updated dependencies [3b6c8f8]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.4.0
