---
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation': patch
---

Mark `aiChat.delegation.temporal.apiKey` as `@visibility secret` so Backstage does not send the Temporal API key to the frontend.
