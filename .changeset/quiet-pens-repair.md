---
'@kwkevinchan/backstage-plugin-ai-chat': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory': patch
---

Fix several defects:

- The memory module starts with an embedding of more than 2000 dimensions. It creates no HNSW index then, and compares the vectors exactly.
- In a direct-start form, the Enter that ends an IME composition no longer starts the task.
- `aiChat.mcp.maxEndpoints` and `aiChat.mcp.endpointIdleMs` now take effect.
- A TechDocs search index with a missing field no longer stops the knowledge sync.
- A file that an external agent returns is stored with the user of the conversation as its owner.
