---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-node': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Replace the hand-written OpenAI-compatible model client with the Vercel AI SDK (`streamText`). The default provider is `@ai-sdk/openai-compatible`; other providers register a named factory with `addModelProvider`.

Same-turn tool-call loops send the model's reasoning and opaque `providerMetadata` back (D-33). Across turns, in summaries, and in sharing they are still left out. `providerMetadata` is never sent to the browser. SDK errors are logged with the HTTP status and error class only (O-01).
