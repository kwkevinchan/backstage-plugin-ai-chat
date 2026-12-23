---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Tell the model that drafts a delegation plan what each tool does. Until now it got only the tool id, whether the tool is read-only, and the category. Each Backstage action now has a one-line summary: its title and the first sentence of its description, at most 200 characters. `aiChat.delegation.toolSummaries` replaces the summary of a tool. The description of a remote MCP server is still not used.
