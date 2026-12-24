# @kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge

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
