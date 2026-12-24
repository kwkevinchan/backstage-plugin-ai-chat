---
'@kwkevinchan/backstage-plugin-ai-chat': patch
---

Fix a double vertical scrollbar on long conversations by establishing a positioning context on `.chat-timeline` so screen-reader-only live regions inside message and code copy buttons stay within the inner scroll area. Also bound `.delegation-region` with its own vertical scroll and stick `.delegation-card` action buttons to the bottom so tall delegation confirmation cards keep the toolbar, conversation messages, composer, and Cancel / Authorize & start buttons visible and reachable.
