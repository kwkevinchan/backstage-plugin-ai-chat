---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

A delegated credential now reads only. Every `POST`, `PATCH`, `PUT` and `DELETE` route of the plugin returns 403 `DelegatedApprovalForbidden` to it. A script or a service that sends messages or changes sessions on behalf of a user with such a token no longer can.
