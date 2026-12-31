---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

When a Backstage action fails with a structured `ResponseError`, the chat backend now returns the plugin's error message from `body.error.message` (or `cause.message`) instead of only the HTTP status line (`Request failed with 403 Forbidden`). Non-JSON fallback bodies and generic 5xx errors still fall back to the status line.
