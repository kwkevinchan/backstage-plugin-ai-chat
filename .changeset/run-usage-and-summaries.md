---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat': minor
---

The owner of a session sees what the backend stored for it.

- The core adds the tokens that each model call reports, the summaries included, to `RunUsage.inputTokens` and `outputTokens`. They are absent while no call of the run has reported them.
- The backend stores them in two new columns of `runs` (migration `20260110000000_run_tokens.js`). `GET /sessions/:id` gives the owner `runs`, every run with its `usage` (steps, tool calls, seconds, tokens), and the active `run` has `usage` too. A sharee gets neither.
- The chat shows one line of usage under the answer of each run that ended, and a `summary` item as a block that opens, with the messages of the user it stands for. A sharee sees neither.
