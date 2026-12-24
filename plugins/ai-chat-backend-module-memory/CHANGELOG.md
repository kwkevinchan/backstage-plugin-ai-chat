# @kwkevinchan/backstage-plugin-ai-chat-backend-module-memory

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
