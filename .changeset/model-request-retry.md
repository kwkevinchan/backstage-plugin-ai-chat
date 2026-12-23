---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

A failed model request that has not produced any output yet is retried automatically, up to `maxRetries` times. The default is 2, so a request can be sent 3 times when the gateway is down. Set `maxRetries: 0` on `aiChat.llm` or `aiChat.models.<id>` to keep a single attempt. Retries wait for `Retry-After` when the server sends one of at most 10 seconds, and otherwise use exponential backoff. Each attempt takes a rate-limit turn. The run's working time includes the waits and the retries. A step still counts as one step. Token usage is still the last usage the server reported; a failed attempt may still be billed by the server, which this plugin cannot see.

Each attempt is logged as `Model request` and measured by `ai_chat.model.request.duration` and, when text or reasoning arrives, `ai_chat.model.request.first_token`. Embeddings, model calls that memory or knowledge modules make through `AiChatModelsHandle`, and external runtimes are not retried and are not in these metrics. Model clients registered by backend modules are not retried.

`ModelStreamOptions` accepts an optional `runId`, which the host writes on the `Model request` log line.
