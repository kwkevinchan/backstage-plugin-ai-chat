---
'@kwkevinchan/backstage-plugin-ai-chat-node': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory': minor
---

Unify LLM, embedding, and OAuth 2.0 `client_credentials` authentication management in `ai-chat-backend` for reuse by backend modules:

- Add shared OAuth 2.0 `client_credentials` token caching and `fetch` wrapper, embedding provider extension types (`addEmbeddingProvider`), optional `setModelFetch`, and lazy `aiChatModelsExtensionPoint` in `@kwkevinchan/backstage-plugin-ai-chat-node`.
- Support `auth` (`type: oauth2-client-credentials`, mutually exclusive with `apiKey`) on `aiChat.llm`, `aiChat.models.<id>`, `aiChat.embedding`, and `aiChat.embeddings.<id>` in `@kwkevinchan/backstage-plugin-ai-chat-backend`, with built-in `openai-compatible`, `openai`, `azure`, and `google` embedding providers and runtime access via `aiChatModelsExtensionPoint`.
- Allow `@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge` and `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory` to reuse managed embeddings and LLMs via `embeddingId` / `modelId` (or default `aiChat.embedding` / `aiChat.llm`) while preserving full backward compatibility with inline endpoint settings and adding optional inline OAuth 2.0 `client_credentials` support.
