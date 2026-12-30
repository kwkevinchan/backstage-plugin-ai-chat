---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a': minor
'@kwkevinchan/backstage-plugin-ai-chat': patch
---

A personal MCP or A2A sign-in now finishes only in the browser that started it. The start request sets the Backstage user cookie and the OAuth callback checks it; a callback without that cookie ends with `user_mismatch`. The chat sends the start request with cookies, so an app on another origin than the backend needs `backend.cors.credentials: true`. A client of its own must keep the cookie of the start response.
