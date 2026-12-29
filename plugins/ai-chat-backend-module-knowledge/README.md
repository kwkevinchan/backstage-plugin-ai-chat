# `@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge`

[![npm version](https://img.shields.io/npm/v/@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge.svg)](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/LICENSE)

Optional Backstage AI Chat backend module that indexes TechDocs, and optionally Catalog entity documentation, into PostgreSQL (`tsvector` full-text search with ASCII + CJK bigram tokenization, plus optional `pgvector` hybrid RRF) and registers four permission-checked Backstage Actions:

- `knowledge.search`
- `knowledge.get_doc_outline`
- `knowledge.read_section`
- `knowledge.draft_org_doc` (drafts ADRs and postmortems for TechDocs PR/MR review, detects related/conflicting docs, and generates `Superseded by` banners)

## Requirements

- **PostgreSQL** is required for the `ai-chat` backend database. Startup fails fast with an explicit error when running on SQLite.
- Migrations are tracked in a dedicated `knex_migrations_knowledge` table so they do not conflict with `@kwkevinchan/backstage-plugin-ai-chat-backend`.
- **Optional `pgvector` for hybrid search**: The module runs in full-text-only mode, without `pgvector`, only when no embedding is configured: `aiChat.knowledge.embedding`, `aiChat.knowledge.embeddingId`, and `aiChat.embedding` are all omitted. When `aiChat.embedding` is set and `aiChat.knowledge` names no embedding of its own, the module reuses it and needs `pgvector`. When an embedding is used on managed PostgreSQL where the backend role cannot create extensions, ask a database administrator to run `CREATE EXTENSION IF NOT EXISTS vector;` first. Changing the embedding model or dimensions requires re-indexing (and dropping/altering the `embedding` column when dimensions change).

## Installation

```bash
yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge
```

Register the module in `packages/backend/src/index.ts`:

```ts
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
backend.add(
  import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge'),
);
```

## Configuration

All settings under `aiChat.knowledge` are optional:

```yaml
aiChat:
  knowledge:
    # Interval in seconds between incremental sync runs. Positive integer. Default: 300.
    syncIntervalSeconds: 300
    # Sources to index: techdocs, catalog. Default: [techdocs].
    sources: [techdocs]
    # Entity kinds of the catalog source. Default: [Component, API, System, Domain, Resource].
    # catalog:
    #   kinds: [Component, API, System, Domain, Resource]
    # Ratio between rank #1 and rank #2 full-text scores above which results are marked as a strong signal. Default: 2.
    strongSignalRatio: 2
    # Candidate pool size fetched from each retrieval channel (full-text and, when enabled, vector) before fusion and section deduplication. Positive integer. Default: 20.
    topN: 20
    # Target token budget per indexed small search chunk (parent section is preserved intact). Positive integer. Default: 256.
    chunkTokenLimit: 256
    # Maximum characters returned per page by knowledge.read_section. Positive integer. Default: 12000.
    maxSectionChars: 12000
    # To reuse a managed embedding, set embeddingId (`default` for aiChat.embedding, or a key of aiChat.embeddings)
    # instead of the embedding block below.
    # embeddingId: default
    # Optional OpenAI-compatible embedding configuration for pgvector hybrid search (RRF).
    # Set embedding: false to stay on full-text search even when aiChat.embedding is set.
    # When both are omitted, aiChat.embedding is reused if it is set. Without it, the module runs in
    # full-text-only mode (no pgvector extension required).
    embedding:
      baseUrl: https://api.openai.com/v1
      model: text-embedding-3-small
      dimensions: 1536
      sendDimensions: false
      apiKey: ${OPENAI_API_KEY}
      timeoutSeconds: 30
      # Sources that get vectors. Default: every source in sources.
      # sources: [techdocs]
```

### Behavior & Security Notes

- **Caller permissions**: All four actions enforce the caller's Catalog entity read permissions. `knowledge.search` filters by readable entities before ranking; `knowledge.get_doc_outline`, `knowledge.read_section`, and `knowledge.draft_org_doc` return `NotFoundError` (404) for unreadable or missing documents/entities without leaking existence.
- **Organizational ADR / postmortem drafting**: `knowledge.draft_org_doc` is read-only and never holds git write credentials. It returns the drafted Markdown and a fenced `codeAgentSpec`. That text cannot be used to send work to `temporal-code-agent`. A worker other than `temporal-code-agent` can still receive it through the existing async-task dispatch tool or direct-start button to open a PR/MR for human review.
- **Bounded output**: `knowledge.search` returns heading paths, document/section references, and compact snippets; `knowledge.read_section` returns paginated full section text bounded by `maxSectionChars`.
- **Incremental sync**: Runs on `SchedulerService`, skips unchanged documents by SHA-256 content hash, preserves indexed TechDocs on transient non-404 errors, and deletes documents removed from Catalog or returning 404.

## Documentation

- [Configuration reference](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/reference/configuration.md)
- [Public interfaces](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/public-interfaces.md)
