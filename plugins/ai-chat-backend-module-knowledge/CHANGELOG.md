# @kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge

## 0.1.6

### Patch Changes

- 9287324: Vector search now works when the `pgvector` extension is in a schema that is not on the `search_path` of the plugin, for example with `backend.database.pluginDivisionMode: schema`. Before, the start failed with `type "vector" does not exist`. The modules look up the schema of the extension and use it for the type, the functions and the operators.
- Updated dependencies [f610514]
- Updated dependencies [b208409]
- Updated dependencies [f610514]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.7.1

## 0.1.5

### Patch Changes

- Updated dependencies [e6a53f7]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.7.0

## 0.1.4

### Patch Changes

- 0e00045: The knowledge module now indexes TechDocs only by default.

  **Upgrade note:** the new `aiChat.knowledge.sources` setting defaults to `['techdocs']`. The first complete sync after the upgrade deletes previously indexed Catalog entity documents. To keep them, set `aiChat.knowledge.sources: [techdocs, catalog]`. With the `catalog` source, only `Component`, `API`, `System`, `Domain`, and `Resource` entities are indexed unless `aiChat.knowledge.catalog.kinds` says otherwise.

  Also:

  - `aiChat.knowledge.embedding: false` turns vectors off for this module without reusing `aiChat.embedding`.
  - `aiChat.knowledge.embedding.sources` limits vectors to some of the indexed sources.
  - Changed documents are written in batches, so one embeddings request carries many documents.
  - On HTTP 429 the sync stops for that run and deletes nothing.

- 0a5c180: Fix several defects:

  - The memory module starts with an embedding of more than 2000 dimensions. It creates no HNSW index then, and compares the vectors exactly.
  - In a direct-start form, the Enter that ends an IME composition no longer starts the task.
  - `aiChat.mcp.maxEndpoints` and `aiChat.mcp.endpointIdleMs` now take effect.
  - A TechDocs search index with a missing field no longer stops the knowledge sync.
  - A file that an external agent returns is stored with the user of the conversation as its owner.

- Updated dependencies [0039648]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.6.1

## 0.1.3

### Patch Changes

- c43f7e9: Fix duplicate heading section ID collisions, CJK long-paragraph chunking token budget overflow, non-ASCII draft title slug collisions, missing `supersedesDocRef` output on postmortem drafts, per-page TechDocs sync error isolation, `chunkTokenLimit` change re-chunking, scheduler `AbortSignal` propagation, and 512-character chunk ID capping.
- 3f3cdf9: Internal refactor, no behavior change.
- - Avoid splitting UTF-16 surrogate pairs at the 512-character truncation boundary in `buildChunkId` and verify `>512`-character chunk ID truncation on PostgreSQL.
  - Strip owner-captured DOM fields from non-entity pages when a non-owner forks a shared session.
  - Guard `StartAsyncTask` against executing tools when a lease heartbeat cancels or loses the lease before dispatch begins.
  - Tighten root-path (`/`) chat route detection in `isOnChatRootPath` and track mounted `ChatPage` state so top-level Backstage routes such as `/catalog` and `/settings` keep the floating panel and page context active.
- Updated dependencies [711607c]
- Updated dependencies [3f5a2a3]
- Updated dependencies [1b0db29]
- Updated dependencies [ce90545]
- Updated dependencies [b520462]
- Updated dependencies [546b08e]
- Updated dependencies [3f3cdf9]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.6.0

## 0.1.2

### Patch Changes

- Updated dependencies [4c6dbe7]
- Updated dependencies [c3224fd]
- Updated dependencies [59dcc4a]
- Updated dependencies [def1208]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.5.0

## 0.1.1

### Patch Changes

- 38fdf22: Unify LLM, embedding, and OAuth 2.0 `client_credentials` authentication management in `ai-chat-backend` for reuse by backend modules:

  - Add shared OAuth 2.0 `client_credentials` token caching and `fetch` wrapper, embedding provider extension types (`addEmbeddingProvider`), optional `setModelFetch`, and lazy `aiChatModelsExtensionPoint` in `@kwkevinchan/backstage-plugin-ai-chat-node`.
  - Support `auth` (`type: oauth2-client-credentials`, mutually exclusive with `apiKey`) on `aiChat.llm`, `aiChat.models.<id>`, `aiChat.embedding`, and `aiChat.embeddings.<id>` in `@kwkevinchan/backstage-plugin-ai-chat-backend`, with built-in `openai-compatible`, `openai`, `azure`, and `google` embedding providers and runtime access via `aiChatModelsExtensionPoint`.
  - Allow `@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge` and `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory` to reuse managed embeddings and LLMs via `embeddingId` / `modelId` (or default `aiChat.embedding` / `aiChat.llm`) while preserving full backward compatibility with inline endpoint settings and adding optional inline OAuth 2.0 `client_credentials` support.

- Updated dependencies [38fdf22]
  - @kwkevinchan/backstage-plugin-ai-chat-node@0.4.1

## 0.1.0

### Minor Changes

- 5cee5cc: Add the optional `@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge` backend module providing a pluggable `KnowledgeStore` interface, PostgreSQL full-text indexing with CJK bigram support, heading-tree Markdown/TechDocs chunking, incremental `SchedulerService` sync, and permission-checked `knowledge.search`, `knowledge.get_doc_outline`, and `knowledge.read_section` Backstage Actions.
- 0fe54e0: Add the `knowledge.draft_org_doc` Backstage Action and `draftOrgDocument` helper to draft organizational ADRs and postmortems into TechDocs repositories via PR/MR, surface related/conflicting TechDocs documents, generate `Superseded by` status banners, and enforce caller entity read permissions.
- 677b49f: Add optional `pgvector` embedding storage, `OpenAiCompatibleEmbeddingClient`, single-SQL CTE hybrid retrieval with Reciprocal Rank Fusion (RRF), and strong-signal full-text bypass. When `aiChat.knowledge.embedding` is omitted, the module continues to operate in full-text-only mode without requiring `pgvector`.
