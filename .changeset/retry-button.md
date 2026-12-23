---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat': minor
---

Add the Retry button and `POST /sessions/{id}/runs/{runId}/retry` endpoint to re-ask the model using the same question and already-collected tool results without re-running completed tools, plus unified failure/truncation notices.
