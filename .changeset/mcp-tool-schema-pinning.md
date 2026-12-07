---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Detect an external MCP server that changes a tool after it was trusted (tool poisoning, "rug pull"). The backend hashes the name, title, description and input schema of every offered tool with SHA-256. A tool whose definition differs from the first one seen is not offered or callable while it differs (`onToolChange: block`, the default; `warn` accepts it after a warning). The new `toolHashes` setting pins the hashes of reviewed tools: only a pinned tool that matches is offered. Each change writes a warning log and the Auditor event `mcp-tool-change`, with hashes and never the description or schema.
