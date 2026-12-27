---
'@kwkevinchan/ai-chat-harness': patch
'@kwkevinchan/backstage-plugin-ai-chat': patch
---

Fix four defects.

- `load_tools` counts the tools loaded before a history summary, so it no longer drops them without saying so.
- A `load_tools` call with `ids` and `query` no longer marks a tool that it just evicted as `alreadyAvailable`.
- A message inserted into a running run keeps its page and reference tags while it waits to be read.
- The side panel shows a failed MCP sign-in: it opens on the page you return to, and shows the error on an existing conversation too.
