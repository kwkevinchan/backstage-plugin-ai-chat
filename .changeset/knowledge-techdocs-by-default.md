---
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge': minor
---

The knowledge module now indexes TechDocs only by default.

**Upgrade note:** the new `aiChat.knowledge.sources` setting defaults to `['techdocs']`. The first complete sync after the upgrade deletes the Catalog entity documents that were indexed before. To keep them, set:

```yaml
aiChat:
  knowledge:
    sources: [techdocs, catalog]
```

With the `catalog` source, only `Component`, `API`, `System`, `Domain`, and `Resource` entities are indexed unless `aiChat.knowledge.catalog.kinds` says otherwise.

Also:

- `aiChat.knowledge.embedding: false` turns vectors off for this module without reusing `aiChat.embedding`.
- `aiChat.knowledge.embedding.sources` limits vectors to some of the indexed sources.
- Changed documents are written in batches, so one embeddings request carries many documents.
- On HTTP 429 the sync stops for that run and deletes nothing.
