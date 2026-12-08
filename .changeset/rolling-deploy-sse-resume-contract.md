---
'@kwkevinchan/backstage-plugin-ai-chat': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
'@kwkevinchan/backstage-plugin-ai-chat-react': minor
---

Make rolling deployments and flaky connections less visible, and align the contract documents with what is sent.

- A backend that shuts down answers with 503 and `Retry-After: 1` (also in `Access-Control-Expose-Headers`), so the page sends the request again and the load balancer can give it to a backend that is up. Before, the message, the last decision, a resume or a queue continue that reached the stopping backend failed on screen.
- When the stream drops while its run is still `running`, the page reads the session and joins the stream again (1, 2, 4, 8, 15 seconds, at most five tries), on the chat page and in the side panel.
- A client that left before the stream began now releases its event source.
- `AsyncTaskResult` waits as long as `Retry-After` of a 429 asks, stops on 401, 403, 404 and other final 4xx answers, reads an `unknown` task once a minute, does not poll on an expired or shared (read-only) screen, and marks a failed call with no task as `failed`. `AiChatToolResultProps` has a new optional `readOnly`, which is `true` on those screens.
- The thread list polling backs off when the list cannot be read (401, 403, 429), pauses on the tab of expired sessions, and the wait for a generated title stops at once on 401, 403, 404 and 429.
- `openapi.yaml` lists the nine missing `Error.name` values, the `reasoning-*` parts and the 503 `Retry-After` of a backend that shuts down. The Signals channel and payload types (`AI_CHAT_SIGNAL_CHANNEL`, `SESSION_SIGNAL_ACTIVITIES`, `SessionSignalActivity`, `SessionActivitySignal`) move to `@kwkevinchan/backstage-plugin-ai-chat-common`.
