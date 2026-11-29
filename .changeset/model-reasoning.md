---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat': minor
---

The reasoning of the model is stored and shown to the owner of the session. It is never sent to the model again.

- The core has a new `ModelChunk` of type `reasoning` and a new item kind `reasoning`. `callModel` writes the reasoning of a step as one item before the text and the calls of that step, in the same append, and streams it as `item.started` (kind `reasoning`) and `item.delta`. A step with neither text nor calls writes no reasoning. The next model input, the request of a summary and `decideNextAction` are the same as without it. `ai-chat-harness/testing` has `think()` for scripted models.
- The OpenAI-compatible client reads `reasoning_content`, and `reasoning`, of streamed and of whole answers. Reasoning that is not text (encrypted, or an id only) is left out.
- The response stream sends the reasoning as `reasoning-start`, `reasoning-delta` and `reasoning-end`. `GET /sessions/:id` gives the owner the `reasoning` items; a sharee gets none, from any route, and a copy of a session does not take them.
- The chat shows the reasoning of a step as a closed block, "Reasoning", before its answer, while it streams and after a reload. A sharee does not see it.
