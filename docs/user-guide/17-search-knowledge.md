English | [繁體中文](../zh-TW/user-guide/17-search-knowledge.md)

# 17 — Search Catalog Knowledge

## Goal

Let the model search TechDocs that the signed-in user can read, and Catalog entity documents when you enable that source. Search, outline, section reading, and an organizational draft are read-only actions. For semantic retrieval, connect a managed embedding provider or an inline endpoint on this module.

**When to use**

- Users ask about documents that already live in TechDocs.
- You want full-text search, and hybrid ranking when pgvector is available.
- You want the model to draft an ADR or a postmortem for a person to review. The draft does not write to Git.

**When not to use**

- The database is SQLite. This module stops at startup.
- You only need Backstage `search:query`. That stays a normal action. See [03 — Add Backstage Actions as Toolsets](03-add-backstage-actions.md).
- You want to send a drafted document to `temporal-code-agent`. `knowledge.draft_org_doc` returns Markdown and a `codeAgentSpec` text. It does not start a delegation. That text cannot be used to send work to `temporal-code-agent`. Other workers still use the dispatch on [10 — Hand Long Tasks to Temporal or A2A](10-async-tasks.md).

## Prerequisites

- You completed [01 — Install and Connect a Model](01-install-and-connect.md).
- The AI Chat database is PostgreSQL. Full-text search uses `tsvector`.
- TechDocs are published for Catalog entities the user can read.
- Vector search needs the pgvector extension. Without an embedding configuration, the extension is not required.

## Steps

1. Install the module and register it in `packages/backend/src/index.ts`:

   ```bash
   yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge
   ```

   ```ts
   backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
   backend.add(
     import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge'),
   );
   ```

2. With `aiChat.knowledge` omitted, the module uses full-text search and the defaults below. Set the keys when you want a different sync interval or a different returned length:

   ```yaml
   aiChat:
     knowledge:
       syncIntervalSeconds: 300
       strongSignalRatio: 2
       topN: 20
       chunkTokenLimit: 256
       maxSectionChars: 12000
   ```

3. Choose the sources to index. The default is TechDocs only, of every entity that has `backstage.io/techdocs-ref`. For structured Catalog lookups, use the Backstage Catalog and Search tools. To index Catalog entity documents too, add `catalog`:

   ```yaml
   aiChat:
     knowledge:
       sources: [techdocs, catalog]
       catalog:
         kinds: [Component, API, System, Domain, Resource]
   ```

   `catalog.kinds` defaults to the list above, so `User`, `Group`, and `Location` are not indexed. After you remove a source, the next complete sync deletes its documents from the index.

4. Choose one embedding path.

   To use full-text search only, even when `aiChat.embedding` is set, set `embedding: false`. It cannot be combined with `embeddingId`:

   ```yaml
   aiChat:
     knowledge:
       embedding: false
   ```

   To give vectors to some sources only, set `embedding.sources`. The other sources use full-text search and are not sent to the embedding endpoint:

   ```yaml
   aiChat:
     knowledge:
       sources: [techdocs, catalog]
       embedding:
         sources: [techdocs]
   ```

   When `aiChat.embedding` is set and `aiChat.knowledge` has no embedding of its own, the module reuses the managed provider whose id is `default`. You can also name `aiChat.embedding` (`default`) or `aiChat.embeddings.<id>`:

   ```yaml
   aiChat:
     embedding:
       baseUrl: https://embeddings.example.com/v1
       model: text-embedding-3-small
       dimensions: 1536
       apiKey: ${EMBEDDING_API_KEY}
     knowledge:
       embeddingId: default
   ```

   `apiKey` and `auth` (`oauth2-client-credentials`) cannot both be set. `aiChat.embeddings.<id>` has the same fields as `aiChat.embedding`.

   For an inline endpoint, omit `embeddingId`. `baseUrl`, `model`, and `dimensions` are required. `apiKey` and `auth` still cannot both be set:

   ```yaml
   aiChat:
     knowledge:
       embedding:
         baseUrl: https://embeddings.example.com/v1
         model: text-embedding-3-small
         dimensions: 1536
         sendDimensions: false
         apiKey: ${EMBEDDING_API_KEY}
         timeoutSeconds: 30
   ```

   `aiChat.knowledge.embeddingId` and `aiChat.knowledge.embedding.embeddingId` cannot both be set. `embedding.embeddingId` also cannot be combined with inline `baseUrl`, `model`, `dimensions`, `apiKey`, or `auth`.

5. Put the four actions in a toolset and turn that toolset on for the Session: `knowledge.search`, `knowledge.get_doc_outline`, `knowledge.read_section`, and `knowledge.draft_org_doc`. All four are read-only. See [03 — Add Backstage Actions as Toolsets](03-add-backstage-actions.md).

6. Restart the backend. The first start creates the knowledge index tables. The migration table is `knex_migrations_knowledge`.

7. Sign in as a user who can read a known document, and ask the model to search for it.

## Result

- The scheduler runs an incremental sync every `syncIntervalSeconds`. A document whose SHA-256 did not change is skipped. A document removed from the Catalog, or a TechDocs page that returns 404, is removed from the index. A transient non-404 error keeps the TechDocs page that is already indexed. Changed documents are written in batches of about 64 chunks. When the embedding endpoint answers HTTP 429, the run stops indexing, deletes nothing, and the next run tries again.
- Full-text search uses ASCII tokens and CJK bigrams. Each retrieval channel fetches at most `topN` candidate chunks (default `20`) before section deduplication; even though `knowledge.search` accepts `limit` up to `50`, a full-text-only search (or a query that skips RRF) returns at most `topN` sections unless `aiChat.knowledge.topN` is raised (and fewer if multiple chunks belong to the same section). When the ratio of the first full-text score to the second reaches `strongSignalRatio`, or when only one candidate matches, the module returns the full-text result and does not run RRF. Otherwise, when vectors exist, it fuses the channels with RRF. The constant k is 60. k and the batch size of 64 are not config keys.
- An entity the user cannot read does not appear in `knowledge.search`. Outline, section read, and draft return NotFound for a document the user cannot read or that does not exist, and they do not reveal whether the document exists.
- `knowledge.read_section` pages by `maxSectionChars`.
- `knowledge.draft_org_doc` returns Markdown and a fenced `codeAgentSpec`. It does not hold Git credentials, and it does not start a delegation or a long task.
- An inline request does not send `dimensions` unless you set `sendDimensions`. The default is false.
- When the vector size does not match the existing `embedding` column, the backend stops at startup. The error tells you to alter or drop the column and re-index. After you change the embedding model, re-index so the stored vectors match the new model.

The keys on this page:

| Key                                         | Default                                                | Description                                                                                          |
| ------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `aiChat.knowledge.syncIntervalSeconds`      | `300`                                                  | Seconds between incremental sync runs                                                                |
| `aiChat.knowledge.sources`                  | `['techdocs']`                                         | Sources to index: `techdocs`, `catalog`                                                              |
| `aiChat.knowledge.catalog.kinds`            | `['Component', 'API', 'System', 'Domain', 'Resource']` | Entity kinds of the `catalog` source                                                                 |
| `aiChat.knowledge.embedding`                | Unset                                                  | `false` turns vectors off for this module                                                            |
| `aiChat.knowledge.embedding.sources`        | All of `sources`                                       | Sources that get vectors                                                                             |
| `aiChat.knowledge.strongSignalRatio`        | `2`                                                    | Skip RRF when the top full-text score leads by this ratio                                            |
| `aiChat.knowledge.topN`                     | `20`                                                   | Candidates taken from each channel before fusion                                                     |
| `aiChat.knowledge.chunkTokenLimit`          | `256`                                                  | Token budget of one small indexed chunk                                                              |
| `aiChat.knowledge.maxSectionChars`          | `12000`                                                | Maximum characters on one `knowledge.read_section` page                                              |
| `aiChat.knowledge.embeddingId`              | Unset                                                  | Reuse `default` or `aiChat.embeddings.<id>`. When unset, `aiChat.embedding` is reused when it is set |
| `aiChat.knowledge.embedding.timeoutSeconds` | `30`                                                   | Timeout in seconds for an inline embedding request                                                   |
| `aiChat.knowledge.embedding.sendDimensions` | `false`                                                | Whether an inline request includes `dimensions`                                                      |
| `aiChat.embedding.provider`                 | `openai-compatible`                                    | Provider of the managed embedding                                                                    |
| `aiChat.embedding.model`                    | Required when the block is set                         | Model name sent to the embedding endpoint                                                            |
| `aiChat.embedding.dimensions`               | Required when the block is set                         | Vector size                                                                                          |

For the full rules, see the [Configuration Reference](../reference/configuration.md#knowledge-retrieval-aichatknowledge). The other managed-embedding fields are under [Models](../reference/configuration.md#models).

## Troubleshooting

| Problem                                                                             | Cause and fix                                                                                                                                                                   |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Startup fails with a message that the knowledge module requires PostgreSQL          | The database client is SQLite. Use PostgreSQL                                                                                                                                   |
| Startup fails and asks for `CREATE EXTENSION IF NOT EXISTS vector`                  | Embedding is on, but pgvector is missing or the role cannot create the extension. Ask a database administrator to create it, or omit the embedding and stay on full-text search |
| Startup fails because the embedding column type vector(N) does not match dimensions | The existing column has a different size. Alter or drop the column as the error says, then re-index                                                                             |
| Startup fails with `cannot combine embeddingId`                                     | Both `embeddingId` forms are set, or `embeddingId` is combined with inline fields. Keep one path                                                                                |
| Search returns nothing for a Catalog entity that has no TechDocs                    | The `catalog` source is off by default. Add `catalog` to `aiChat.knowledge.sources`                                                                                             |
| Search returns nothing, but the document is in the Catalog                          | This user cannot read the entity, or the sync has not finished. Try a user who can read it, and check `syncIntervalSeconds`                                                     |
| The model drafted a document and no pull request was opened                         | The draft returns text. It does not send work to `temporal-code-agent`. See [19 — Delegate Work to a Code Agent](19-delegate-work.md)                                           |

---

Previous: [16 — Share and Copy a Conversation](16-share-and-fork.md) | Next: [18 — Remember Users and Repositories](18-remember-users.md) | Back to [User Guide](README.md)
