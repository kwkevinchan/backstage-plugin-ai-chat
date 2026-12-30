---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a': minor
'@kwkevinchan/backstage-plugin-ai-chat-node': minor
---

A delegated credential now reads only. Every `POST`, `PATCH`, `PUT` and `DELETE` route of the plugin, the A2A sign-in routes included, returns 403 `DelegatedApprovalForbidden` to it. A script or a service that sends messages or changes sessions on behalf of a user with such a token no longer can. `ai-chat-node` exports `isDelegatedRequest` for modules that add routes of their own.
