English | [繁體中文](zh-TW/public-interfaces.md)

# Public Interfaces

This page lists every published package export count (verified against `report*.api.md`) and every HTTP route in `plugins/ai-chat-backend/src/schema/openapi.yaml`.

## Published Package API Reports

| Package                                                         | API Report                                              | Exports |
| --------------------------------------------------------------- | ------------------------------------------------------- | ------- |
| `@kwkevinchan/ai-chat-harness`                                  | `packages/ai-chat-harness/report.api.md`                | 117     |
| `@kwkevinchan/ai-chat-harness` (`/testing`)                     | `packages/ai-chat-harness/report-testing.api.md`        | 16      |
| `@kwkevinchan/backstage-plugin-ai-chat-common`                  | `plugins/ai-chat-common/report.api.md`                  | 99      |
| `@kwkevinchan/backstage-plugin-ai-chat-node`                    | `plugins/ai-chat-node/report.api.md`                    | 43      |
| `@kwkevinchan/backstage-plugin-ai-chat-react`                   | `plugins/ai-chat-react/report.api.md`                   | 19      |
| `@kwkevinchan/backstage-plugin-ai-chat-react` (`/alpha`)        | `plugins/ai-chat-react/report-alpha.api.md`             | 8       |
| `@kwkevinchan/backstage-plugin-ai-chat`                         | `plugins/ai-chat/report.api.md`                         | 8       |
| `@kwkevinchan/backstage-plugin-ai-chat` (`/alpha`)              | `plugins/ai-chat/report-alpha.api.md`                   | 1       |
| `@kwkevinchan/backstage-plugin-ai-chat-backend`                 | `plugins/ai-chat-backend/report.api.md`                 | 11      |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`      | `plugins/ai-chat-backend-module-a2a/report.api.md`      | 15      |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow` | `plugins/ai-chat-backend-module-workflow/report.api.md` | 11      |
| `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`     | `plugins/ai-chat-backend-module-dify/report.api.md`     | 11      |

## HTTP Routes (`/api/ai-chat`)

| Method   | Path                                          | Purpose                                            |
| -------- | --------------------------------------------- | -------------------------------------------------- |
| `GET`    | `/sessions`                                   | List sessions owned by or shared with the caller.  |
| `POST`   | `/sessions`                                   | Create a new session.                              |
| `GET`    | `/sessions/{id}`                              | Fetch session metadata and visible `ItemLog`.      |
| `PATCH`  | `/sessions/{id}`                              | Update session title, pin state, or toolsets.      |
| `DELETE` | `/sessions/{id}`                              | Delete a session and its attachments.              |
| `GET`    | `/input-config`                               | Read active composer, queue, and upload limits.    |
| `POST`   | `/sessions/{id}/attachments`                  | Upload an attachment scoped to a session.          |
| `GET`    | `/sessions/{id}/attachments/{attachmentId}`   | Download a session attachment.                     |
| `DELETE` | `/sessions/{id}/attachments/{attachmentId}`   | Delete a session attachment.                       |
| `POST`   | `/sessions/{id}/runs`                         | Start a new `Run` in the session.                  |
| `POST`   | `/sessions/{id}/runs/{runId}/cancel`          | Cancel an active `Run`.                            |
| `GET`    | `/sessions/{id}/runs/{runId}/model-inputs`    | Inspect recorded model inputs for a `Run`.         |
| `POST`   | `/sessions/{id}/runs/{runId}/messages`        | Inject a steering message into an active `Run`.    |
| `GET`    | `/sessions/{id}/queue`                        | List queued messages for a session.                |
| `POST`   | `/sessions/{id}/queue`                        | Append a message to the session queue.             |
| `PUT`    | `/sessions/{id}/queue/order`                  | Reorder queued messages.                           |
| `POST`   | `/sessions/{id}/queue/resume`                 | Resume dispatching the session queue.              |
| `PATCH`  | `/sessions/{id}/queue/{queuedId}`             | Edit a queued message.                             |
| `DELETE` | `/sessions/{id}/queue/{queuedId}`             | Remove a queued message.                           |
| `POST`   | `/sessions/{id}/queue/{queuedId}/insert`      | Promote a queued message into the active `Run`.    |
| `POST`   | `/sessions/{id}/tool-calls/{callId}/decision` | Submit `allow` or `deny` for a write tool call.    |
| `POST`   | `/sessions/{id}/resume`                       | Resume a paused or interrupted `Run`.              |
| `GET`    | `/sessions/{id}/stream`                       | Open SSE stream with `afterSeq` / `Last-Event-ID`. |
| `GET`    | `/sessions/{id}/tools`                        | List resolved tools for the session.               |
| `GET`    | `/sessions/{id}/async-tasks/{taskId}`         | Poll status of a dispatched `AsyncTask`.           |
| `GET`    | `/sessions/{id}/shares`                       | List share grants for a session.                   |
| `POST`   | `/sessions/{id}/shares`                       | Create a share grant for another user.             |
| `PATCH`  | `/sessions/{id}/shares/{shareId}`             | Update share bounds (`upToSeq`, `outputsUpToSeq`). |
| `DELETE` | `/sessions/{id}/shares/{shareId}`             | Revoke a share grant.                              |
| `POST`   | `/sessions/{id}/fork`                         | Fork a session into a new writable copy.           |
| `GET`    | `/expired-sessions`                           | List retained read-only expired sessions.          |
| `GET`    | `/expired-sessions/{id}`                      | Inspect one expired session snapshot.              |
| `POST`   | `/expired-sessions/{id}/fork`                 | Fork an expired session snapshot.                  |
| `GET`    | `/toolsets`                                   | List available toolsets for the caller.            |
