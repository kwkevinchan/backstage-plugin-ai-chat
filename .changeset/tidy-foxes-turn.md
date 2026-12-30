---
'@kwkevinchan/backstage-plugin-ai-chat-node': patch
---

`safeExternalFetch` removes the `Authorization`, `Cookie`, `Proxy-Authorization` and `X-API-Key` headers of a request on a redirect to another origin, and fails a redirect that would send a request body there.
