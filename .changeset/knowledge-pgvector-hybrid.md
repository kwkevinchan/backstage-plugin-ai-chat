---
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge': minor
---

Add optional `pgvector` embedding storage, `OpenAiCompatibleEmbeddingClient`, single-SQL CTE hybrid retrieval with Reciprocal Rank Fusion (RRF), and strong-signal full-text bypass. When `aiChat.knowledge.embedding` is omitted, the module continues to operate in full-text-only mode without requiring `pgvector`.
