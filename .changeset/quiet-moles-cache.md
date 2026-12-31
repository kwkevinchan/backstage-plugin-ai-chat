---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
'@kwkevinchan/backstage-plugin-ai-chat': minor
---

Record the prompt cache reads and writes a model server reports:

- `ModelChunk` (`usage`), `ModelCallRecord` and `RunUsage` have the optional `cachedInputTokens` and `cacheWriteTokens`, and so does `ChatRunUsage` of the API.
- The `runs` table gets the nullable columns `cached_input_tokens` and `cache_write_tokens` (migration).
- `ai_chat.model.tokens` also records `type="cache_read"` and `type="cache_write"`. Both are parts of the input tokens, so a query for total tokens must select `type=~"input|output"`.
- The `Model call` and `Model request` logs carry both counts.
- The usage line under an answer shows the share of input tokens read from the cache.
