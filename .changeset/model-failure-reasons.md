---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
'@kwkevinchan/backstage-plugin-ai-chat-node': minor
---

A model stream that closes before the provider reports a finish now fails the run (endReason `model_interrupted`) for the built-in OpenAI, Azure, Google, and Anthropic clients. An answer cut off by the output limit or a content filter keeps the text, ends the run as completed with endReason `output_limit` or `content_filter`, pauses the queue, skips the session title, and does not run tool calls. A failed model call stores endReason `model_<reason>` (for example `model_rate_limited`) instead of `error`.
