---
'@kwkevinchan/backstage-plugin-ai-chat-node': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a': minor
---

Add unified enterprise authentication (`A2AAuthResolver`) across `runtime: a2a` and `a2a:*` Actions supporting `oauth2-client-credentials`, RFC 8693 `oauth2-token-exchange` (via `aiChatTokenExchangeExtensionPoint`), and per-user PKCE `oauth2-user` with Agent Card `securitySchemes` discovery, AES-256-GCM encrypted Knex persistence, `expectedIssuer` + RFC 9207 `iss` verification, SSRF guards, single-flight 401 refresh rotation, `auth.required` external runtime events, and `/a2a/*` OAuth HTTP routes.
