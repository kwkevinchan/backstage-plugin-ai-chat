---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat': minor
---

Add `aiChat.concurrentRunsLimit` (default 10, provisional; `0` runs no run on the backend): the runs one backend runs at the same time. A message, the last decision, a resume or a continue of the queue that would start one more is refused with 503 `BackendBusy` and `Retry-After` before the run is created; a queue that would send its next message by itself is paused. The page sends a refused request again up to three times, after `Retry-After` and a random part of it, shows "The server is busy. Trying again..." meanwhile, and "The server is busy. Try again in a moment." when every try was refused. New metrics: `ai_chat.run.active` (up-down counter) and `ai_chat.run.refused` (counter). The README describes the measurement behind the default and the settings of a deployment.
