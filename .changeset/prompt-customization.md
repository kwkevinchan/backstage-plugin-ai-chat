---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory': minor
---

Allow customizing built-in prompts and untrusted-data notices via `app-config.yaml` (`aiChat.prompts.*` and `aiChat.memory.extractionInstructions`), preserve the user's original language in the default `SUMMARY_PROMPT`, and harden memory extraction JSON parsing against `<think>...</think>` blocks and surrounding prose.
