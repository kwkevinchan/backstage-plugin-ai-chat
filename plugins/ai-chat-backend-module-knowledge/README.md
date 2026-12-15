# `@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge`

Optional Backstage backend module for `ai-chat` that indexes TechDocs and Catalog entities into PostgreSQL (`tsvector` full-text search with CJK bigram tokenization) and registers three Backstage Actions:

- `knowledge.search`
- `knowledge.get_doc_outline`
- `knowledge.read_section`

All three actions enforce the caller's Catalog entity read permissions before returning results.
