---
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory': patch
'@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway': patch
---

External callers can read personal memory but not change it by default. The
`/memories` routes refuse changes from a delegated credential, and
`actionScopeGateway.mcpDeniedActions` now also blocks `ai-chat:memory.save`,
`ai-chat:memory.update` and `ai-chat:memory.delete` on MCP. A deployment that
sets `mcpDeniedActions` itself keeps its own list.
