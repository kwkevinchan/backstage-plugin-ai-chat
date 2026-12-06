---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Offer tools from MCP servers configured in `aiChat.mcpServers` beside the actions of the actions registry. The same toolset, policy, approval, output, write-quota and audit checks apply. A server that is down does not block the other tools. An MCP tool asks for approval unless `readOnlyTools` lists it.
