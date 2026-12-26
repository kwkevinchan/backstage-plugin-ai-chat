---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Unify session image capability resolution across upload, direct send, insert, queue, and queued-run start entry points (respecting external runtime capabilities, model overrides, and mid-conversation model switches), and propagate MCP server connection/backoff unavailability accurately to `ToolLoadingMissWarner` to eliminate false warnings.
