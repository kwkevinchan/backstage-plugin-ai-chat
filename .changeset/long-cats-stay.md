---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

The MCP tool baseline of `onToolChange` now lasts as long as the process. A connection that is closed for idleness or by the user and opened again compares with the same baseline.
