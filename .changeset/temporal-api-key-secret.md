---
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation': patch
---

Mark `aiChat.delegation.temporal.apiKey` as `@visibility secret` so Backstage treats the Temporal API key as a secret and redacts it from logs.
