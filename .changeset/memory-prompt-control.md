---
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory': minor
---

Add `aiChat.memory.personalNotice` and `aiChat.memory.repositoryNotice` (string up to 500 characters, `true`, or `false`) to customize or disable memory injection notices, add `aiChat.memory.extractionPrompt` (1–4000 characters, mutually exclusive with `extractionInstructions`) to replace the background memory extraction prompt in full, warn on startup if extraction prompt settings are set without `extractionModel`, and log a warning without retrying when a model returns valid JSON missing a `memories` array.
