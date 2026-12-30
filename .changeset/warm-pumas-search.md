---
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory': patch
---

Vector search now works when the `pgvector` extension is in a schema that is not on the `search_path` of the plugin, for example with `backend.database.pluginDivisionMode: schema`. Before, the start failed with `type "vector" does not exist`. The modules look up the schema of the extension and use it for the type, the functions and the operators.
