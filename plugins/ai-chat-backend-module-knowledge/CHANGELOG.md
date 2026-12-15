# @kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge

## 0.1.0

### Minor Changes

- 5cee5cc: Add the optional `@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge` backend module providing a pluggable `KnowledgeStore` interface, PostgreSQL full-text indexing with CJK bigram support, heading-tree Markdown/TechDocs chunking, incremental `SchedulerService` sync, and permission-checked `knowledge.search`, `knowledge.get_doc_outline`, and `knowledge.read_section` Backstage Actions.
- 0fe54e0: Add the `knowledge.draft_org_doc` Backstage Action and `draftOrgDocument` helper to draft organizational ADRs and postmortems into TechDocs repositories via PR/MR, surface related/conflicting TechDocs documents, generate `Superseded by` status banners, and enforce caller entity read permissions.
- 677b49f: Add optional `pgvector` embedding storage, `OpenAiCompatibleEmbeddingClient`, single-SQL CTE hybrid retrieval with Reciprocal Rank Fusion (RRF), and strong-signal full-text bypass. When `aiChat.knowledge.embedding` is omitted, the module continues to operate in full-text-only mode without requiring `pgvector`.
