English | [繁體中文](../zh-TW/reference/http-api.md)

# HTTP API Reference

This page lists the 46 HTTP routes of the AI Chat backend. Each route states its method, path, callers, request, response, errors, and `Retry-After` header. Terms follow the [Glossary](../glossary.md).

- Full field definitions live in `plugins/ai-chat-backend/src/schema/openapi.yaml`. This page describes field constraints and behavior without repeating every response property.
- Route implementations live in `plugins/ai-chat-backend/src/adapters/http/routes/`.
- To see which permission each route queries, read the [Permissions Reference](permissions.md).

## Common Rules

### Paths and Credentials

- Every path is relative to the backend plugin base URL. The default base URL is `/api/ai-chat`.
- Every route requires signed-in user Backstage credentials (a user token from the identity API). `GET /delegations/oauth/callback` and `GET /mcp/oauth/callback` are the exceptions: the identity provider redirects the browser without a Backstage token. The single-use OAuth `state` names the user who started the flow. `GET /mcp/oauth/callback` and `GET /a2a/oauth/callback` also require the Backstage user cookie of that user, which the start request sets. `GET /delegations/oauth/callback` checks the owner of the new token.
- Requests without credentials receive 401 `AuthenticationError`. `GET /delegations/oauth/callback` and `GET /mcp/oauth/callback` do not use this rule.
- Service tokens receive 403 `NotAllowedError`.
- A delegated credential (for example `delegated: true`, a limited user token or a token on behalf of the user) reads only. Every `POST`, `PATCH`, `PUT` and `DELETE` route returns 403 `DelegatedApprovalForbidden` to it. The `ai-chat:deliver-delegation-result` action is not a route and is not affected.

### Ownership and 404

- A Session belongs to the user who created it.
- When another user reads that Session, the backend returns 404. The response matches a missing Session.
- Share recipients can call only 6 routes. See [Routes Available to Share Recipients](#routes-available-to-share-recipients). Other routes return 404 for recipients.
- When `ai-chat.session.read` or `ai-chat.run.cancel` fails, the route also returns 404. For `ai-chat.toolset.use` failures, see each route's description.

### Request Body

- Request bodies use JSON. Image upload is the exception: its body contains raw image bytes.
- JSON bodies are limited to 256 KB. Larger bodies receive 413.
- Text fields must not contain NUL characters (`\u0000`). Requests containing NUL receive 400.
- Invalid bodies receive 400 `InputError`. The message format is `Invalid request: <field>: <reason>`, with multiple reasons joined by `; `.

### Error Body

Error bodies use the Backstage backend format:

```json
{
  "error": { "name": "QueueFull", "message": "..." },
  "request": { "method": "POST", "url": "/sessions/s1/queue" },
  "response": { "statusCode": 409 }
}
```

- `error.name` distinguishes causes that share the same HTTP status code. See [Error Names](#error-names).
- `error.message` is for human readers. Do not depend on its text.
- `error.code` is optional. It tells apart errors that share a name, such as `RUN_ALREADY_ACTIVE` and `RUN_NOT_WAITING`, for a client that shows its own text. `error.params` has the values in the message, such as `{ "limit": 3 }`.

### `Retry-After`

The responses below include a `Retry-After` header with a value in seconds. The backend also lists `Retry-After` in `Access-Control-Expose-Headers` so browser code can read it.

| Status | `error.name`              | `Retry-After` | Reason                                                                 |
| ------ | ------------------------- | ------------- | ---------------------------------------------------------------------- |
| 503    | `BackendBusy`             | `3`           | Active Runs on this backend reached `aiChat.concurrentRunsLimit`       |
| 503    | `ServiceUnavailableError` | `1`           | This backend is shutting down                                          |
| 429    | `AsyncTaskPollLimited`    | `60`          | One user polled the same long task source too many times in one minute |

- On 503, retry the same request after `Retry-After` seconds. A load balancer may route it to another backend. The backend started nothing.
- 429 `TooManyActiveRuns` does not include `Retry-After`. Wait for another Session's Run to finish before retrying.

### Streaming Responses

Routes that send a message, decide an approval, resume, or follow a Run return a stream. The stream uses the AI SDK UI message stream format:

- `Content-Type: text/event-stream`.
- `X-Vercel-AI-UI-Message-Stream: v1`.
- `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no`, so proxies do not compress or buffer the stream.
- Each chunk is one line `data: <JSON>`. The final line is `data: [DONE]`.
- After 15 seconds with no chunks, the backend sends a comment line `: keep-alive`. Comments are not events.
- Disconnecting the client does not stop the Run.
- After streaming begins, the backend cannot change the status code. A failed model call sends `data-run` with `status` `failed` and `endReason` (`model_<reason>`, or `error` when the failure has no classified reason), then `{ "type": "error", "errorText": "<fixed sentence>" }` and `[DONE]`. The sentence is the shared text for that reason, for example `The model server had an error.` A stream that ends without `run.ended` uses `endReason` `error` and `errorText` `The run stopped.` The body of the model server is not sent. Details stay in the logs.

Stream chunk types: `start`, `start-step`, `text-start`, `text-delta`, `text-end`, `reasoning-start`, `reasoning-delta`, `reasoning-end`, `tool-input-available`, `tool-approval-request`, `tool-approval-response`, `tool-output-available`, `tool-output-error`, `tool-output-denied`, `finish-step`, `finish`, `error`, `abort`. Data chunks: `data-run`, `data-item`, `data-notice`, `data-queue` (these four are not stored in messages), `data-plan`, `data-inserted`.

### Pagination

`GET /sessions` and `GET /expired-sessions` return paginated results:

- `limit`: maximum rows per page. Range 1 to 200. Default 50.
- `cursor`: `nextCursor` from the previous page. Pass it back unchanged. Maximum 512 characters. A cursor from another list returns 400.
- A page can contain fewer rows than `limit`, or even zero rows, and still return `nextCursor`. Keep reading until `nextCursor` is absent.

### Message Body

Sending a message, inserting a message, and queueing a message use the same body:

| Field           | Type     | Constraints                                                                                                                                                                                        |
| --------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text`          | string   | At most 8000 characters; leading and trailing whitespace is trimmed. May be empty if images exist                                                                                                  |
| `attachmentIds` | string[] | At most 100 unique ids. Each id must be an unused image in this Session                                                                                                                            |
| `page`          | object   | `{ path, entityRef? }`. `path` starts with `/`, at most 2000 characters, no whitespace or controls                                                                                                 |
| `references`    | object[] | At most 5 items, and not above `aiChat.input.references.maxPerMessage`. See table below                                                                                                            |
| `portal`        | object   | Optional `PortalSummary`, for send and insert only. Entries that are not valid are left out; it is not stored. Only `describe_portal` gives it to the model. Insert accepts it and does not use it |

- If `text` is empty and there are no images, the route returns 400 `Invalid request: text: must have text or at least one image`.
- Each item in `references` has one of these two shapes:

| `kind`   | Fields                                                                                   | Description                                                                                                       |
| -------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `entity` | `entityRef`: an entity ref with a kind, such as `component:default/name`                 | Backend reads the entity using the user's credentials. If unreadable, returns no error and sets `readable: false` |
| `text`   | `text` (1 to 4000 characters), `title` (1 to 200 characters, optional), `url` (optional) | `url` must be an `http` or `https` URL, or a path starting with `/`                                               |

## Route Overview

| Method   | Path                                                     | Success         | Who Can Call                                                         |
| -------- | -------------------------------------------------------- | --------------- | -------------------------------------------------------------------- |
| `GET`    | `/sessions`                                              | 200             | User (lists only their own Sessions)                                 |
| `POST`   | `/sessions`                                              | 201             | User                                                                 |
| `GET`    | `/sessions/{id}`                                         | 200             | Owner, share recipients                                              |
| `PATCH`  | `/sessions/{id}`                                         | 200             | Owner                                                                |
| `DELETE` | `/sessions/{id}`                                         | 204             | Owner                                                                |
| `GET`    | `/sessions/{id}/tools`                                   | 200             | Owner                                                                |
| `GET`    | `/sessions/{id}/async-tasks/{taskId}`                    | 200             | Owner, share recipients                                              |
| `POST`   | `/sessions/{id}/async-tasks`                             | 201             | Owner                                                                |
| `POST`   | `/sessions/{id}/async-tasks/{taskId}/reauth`             | 202             | Owner who started the task                                           |
| `GET`    | `/background-tasks`                                      | 200             | User (lists only their own work)                                     |
| `GET`    | `/share-recipients`                                      | 200             | Any signed-in user                                                   |
| `GET`    | `/sessions/{id}/shares`                                  | 200             | Owner                                                                |
| `POST`   | `/sessions/{id}/shares`                                  | 201             | Owner                                                                |
| `PATCH`  | `/sessions/{id}/shares/{shareId}`                        | 200             | Owner                                                                |
| `DELETE` | `/sessions/{id}/shares/{shareId}`                        | 204             | Owner                                                                |
| `POST`   | `/sessions/{id}/fork`                                    | 201             | Owner, share recipients                                              |
| `GET`    | `/expired-sessions`                                      | 200             | User (lists only their own expired Sessions)                         |
| `GET`    | `/expired-sessions/{id}`                                 | 200             | Owner                                                                |
| `POST`   | `/expired-sessions/{id}/fork`                            | 201             | Owner                                                                |
| `GET`    | `/toolsets`                                              | 200             | User                                                                 |
| `GET`    | `/input-config`                                          | 200             | User                                                                 |
| `POST`   | `/sessions/{id}/attachments`                             | 201             | Owner                                                                |
| `GET`    | `/sessions/{id}/attachments/{attachmentId}`              | 200, 304        | Owner, share recipients                                              |
| `DELETE` | `/sessions/{id}/attachments/{attachmentId}`              | 204             | Owner                                                                |
| `POST`   | `/sessions/{id}/runs`                                    | 200 stream      | Owner                                                                |
| `POST`   | `/sessions/{id}/runs/{runId}/messages`                   | 201             | Owner                                                                |
| `GET`    | `/sessions/{id}/runs/{runId}/model-inputs`               | 200             | Owner                                                                |
| `POST`   | `/sessions/{id}/runs/{runId}/retry`                      | 200 stream      | Owner                                                                |
| `POST`   | `/sessions/{id}/runs/{runId}/cancel`                     | 202             | Anyone who can read the Session and stop the Run                     |
| `POST`   | `/sessions/{id}/tool-calls/{callId}/decision`            | 200 JSON/stream | Owner                                                                |
| `POST`   | `/sessions/{id}/resume`                                  | 200 stream, 204 | Owner                                                                |
| `GET`    | `/sessions/{id}/queue`                                   | 200             | Owner                                                                |
| `POST`   | `/sessions/{id}/queue`                                   | 201             | Owner                                                                |
| `PUT`    | `/sessions/{id}/queue/order`                             | 200             | Owner                                                                |
| `POST`   | `/sessions/{id}/queue/resume`                            | 200 stream, 204 | Owner                                                                |
| `PATCH`  | `/sessions/{id}/queue/{queuedId}`                        | 200             | Owner                                                                |
| `DELETE` | `/sessions/{id}/queue/{queuedId}`                        | 204             | Owner                                                                |
| `POST`   | `/sessions/{id}/queue/{queuedId}/send-now`               | 200 stream      | Owner                                                                |
| `POST`   | `/sessions/{id}/queue/{queuedId}/insert`                 | 201             | Owner                                                                |
| `GET`    | `/sessions/{id}/stream`                                  | 200 stream, 204 | Owner, share recipients                                              |
| `POST`   | `/sessions/{id}/delegations/draft`                       | 201             | Owner                                                                |
| `GET`    | `/sessions/{id}/delegations/drafts`                      | 200             | Owner                                                                |
| `POST`   | `/sessions/{id}/delegations/drafts/{draftId}/authorize`  | 200             | Owner                                                                |
| `GET`    | `/delegations/oauth/callback`                            | 302             | Browser redirect from the identity provider; no Backstage user token |
| `POST`   | `/sessions/{id}/delegations/drafts/{draftId}/confirm`    | —               | Owner                                                                |
| `POST`   | `/sessions/{id}/delegations/drafts/{draftId}/reject`     | 204             | Owner                                                                |
| `GET`    | `/sessions/{id}/delegations`                             | 200             | Owner                                                                |
| `POST`   | `/sessions/{id}/delegations/{delegationId}/approve-step` | 200             | Owner                                                                |
| `POST`   | `/sessions/{id}/delegations/{delegationId}/messages`     | 200             | Owner                                                                |
| `POST`   | `/sessions/{id}/delegations/{delegationId}/stop`         | 200             | Owner                                                                |
| `GET`    | `/mcp/servers`                                           | 200             | Signed-in user                                                       |
| `POST`   | `/mcp/servers/{serverId}/oauth/start`                    | 200             | Signed-in user                                                       |
| `GET`    | `/mcp/oauth/callback`                                    | 302             | Browser redirect from the identity provider; no Backstage user token |
| `DELETE` | `/mcp/servers/{serverId}/oauth`                          | 204             | Signed-in user                                                       |

### Routes Available to Share Recipients

Share recipients can call only these 6 routes, and see only content within their share scope:

- `GET /sessions/{id}`
- `GET /sessions/{id}/stream`
- `GET /sessions/{id}/attachments/{attachmentId}`
- `GET /sessions/{id}/async-tasks/{taskId}`
- `POST /sessions/{id}/fork`
- `POST /sessions/{id}/runs/{runId}/cancel` (only when the permission framework is on and the permission policy allows the recipient)

## Sessions

### `GET /sessions`

Lists the caller's Sessions. Pinned Sessions come first; the rest are ordered by last change time.

- Who can call: any user. Lists only owned Sessions. Sessions shared with the user are omitted.
- Query parameters:

| Parameter         | Description                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------------------- |
| `includeArchived` | When `true`, also lists archived Sessions. Default omits them                                              |
| `entityRef`       | Lists only Sessions bound to this entity. Must include a kind. Lowercased; defaults namespace to `default` |
| `q`               | Lists only Sessions whose title contains this text. At most 200 characters                                 |
| `limit`, `cursor` | See [Pagination](#pagination)                                                                              |

- Response 200: `{ items: ChatSession[], nextCursor? }`.
- Errors: 400 (invalid parameters).
- Permissions: queries `ai-chat.session.read` per row. Denied rows are omitted.

### `POST /sessions`

Creates an empty Session.

- Request body:

| Field             | Description                                                                          |
| ----------------- | ------------------------------------------------------------------------------------ |
| `agentId`         | 1 to 255 characters. Defaults to the default Agent when omitted                      |
| `title`           | 1 to 200 characters; leading and trailing whitespace is trimmed                      |
| `entityRef`       | Binds an entity permanently (cannot be changed later). Must include a kind           |
| `enabledToolsets` | At most 100 toolset ids. When omitted, enables the default toolsets the user can use |
| `modelId`         | Optional model id allowed for the Agent                                              |
| `reasoningEffort` | Optional reasoning effort (`low`, `medium`, or `high`); omit it for the default      |

- Response 201: `ChatSession`.
- Errors:
  - 400 `InputError`: toolset does not exist, or the user cannot use it.
  - 400 `InputError`: Agent does not exist.
  - 400 `InputError`: entity does not exist, or the user cannot read it. Both cases return the same message.
  - 400 `ModelNotAllowed`: `modelId` is not allowed for the Agent.
  - 400 `ReasoningNotSupported`: `reasoningEffort` is set for a model that does not support reasoning effort.
  - 400 `ModelSelectionNotSupported`: `modelId` or `reasoningEffort` is set on an Agent that uses an external runtime.

### `GET /sessions/{id}`

Reads a Session, including its records and any active Run.

- Who can call: owner, share recipients.
- Query parameter: `afterSeq` (0 to 2147483647) returns only records with sequence numbers greater than it. It never exposes records outside a recipient's share scope.
- Response 200: `ChatSessionDetail`.
- Share recipients:
  - See only records within the share scope: up to `upToSeq` for snapshot shares, or up to expiry time for live shares.
  - Tool results beyond `outputsUpToSeq` keep only their status, with output set to `not shared`.
  - Queue and pending approval calls are empty, and `resumable` is `false`.
- Errors: 400 (invalid `afterSeq`), 404.

### `PATCH /sessions/{id}`

Updates the title, pinned state, archived state, enabled toolsets, model selection, or auto-approve settings. Updates only fields present in the body.

- Request body: `title` (1 to 200 characters; `null` clears the title), `pinned`, `archived`, `enabledToolsets` (at most 100), `modelId`, `reasoningEffort` (`low`, `medium`, `high`, or `null`), `autoApproveTasks` (boolean; default false; a fork always starts false).
- Response 200: the updated `ChatSession`.
- Errors:
  - 400 `InputError`: toolset does not exist.
  - 400 `InputError`: user cannot use a toolset newly added to `enabledToolsets`. Already-enabled toolsets stay enabled.
  - 400 `ModelNotAllowed`: `modelId` is not allowed for the Agent.
  - 400 `ReasoningNotSupported`: `reasoningEffort` is set for a model that does not support reasoning effort.
  - 400 `ModelSelectionNotSupported`: `modelId` or `reasoningEffort` is set on an Agent that uses an external runtime.
  - 404.
  - 409 `DelegationAlreadyActive`: `archived: true` was requested on an unarchived Session that still has an active (`running` or `waiting_approval`) background delegation. Stop or wait for the delegation to finish before archiving.

### `DELETE /sessions/{id}`

Deletes a Session along with its Runs and records.

- Response 204.
- Errors: 404; 409 `ConflictError` (Session has an active Run); 409 `DelegationAlreadyActive` (Session has an active delegation).

### `GET /sessions/{id}/tools`

Lists tools offered to the model in this Session. The backend uses the caller's credentials to list tools from the Session's enabled toolsets.

- Response 200: `{ items: ChatTool[], externalRuntime }`. When progressive tool loading is active for the Session's active model, deferred tools carry `onDemand: true` and `items` includes the built-in `load_tools` tool.
- Errors: 404.

### `GET /sessions/{id}/async-tasks/{taskId}`

Reads a long task dispatched from this Session.

- Who can call: owner, share recipients. The task must appear in a tool result visible to the caller.
- Response 200: `ChatAsyncTask`. If the task has not finished, the backend refreshes it using the configured status action, with timeout `aiChat.asyncTasks.<id>.refresh.timeoutMs` (default 1500 ms). If the status source is slow or fails, the route returns the stored snapshot.
- Share recipients: when the share has `upToSeq` or `outputsUpToSeq`, the backend skips refreshing and returns the stored snapshot.
- The body contains data returned by the action. Treat it as untrusted data.
- Optional fields when present: `note`, `reauthRequired`, `requestedBy`, `dispatchTrigger` (`user` or `model`).
- Errors:
  - 404: task does not exist or was not dispatched by this Session.
  - 429 `AsyncTaskPollLimited`, `Retry-After: 60`: one user polled the same source more than `polling.maxPerMinute` times in one minute. Counts are tracked per backend instance.

### `POST /sessions/{id}/async-tasks`

Starts one long task from the direct-start form. No model call and no approval prompt. The session log records a tool call and an approval by the owner.

- Who can call: the owner. Other callers receive 404.
- Header `AI-Chat-IdP-Token` (optional, at most 16384 characters): identity-provider access token for this request only. Used when token exchange is on. Not stored.
- Request body: `sourceId` (source id), `input` (object). `directStart.defaults` are shallow-merged under `input`.
- Response 201: `{ callId, runId, task?, error? }`. `error` is set when the dispatch ran and the action failed, including a write-quota refusal.
- Errors:
  - 400 `DirectStartRejected`: the source has no direct start, or `input` does not match the schema.
  - 403 `DirectStartRejected`: the tool policy is `deny`. No run is started.
  - 404: the caller is not the owner.
  - 409: the session already has an active run.

### `POST /sessions/{id}/async-tasks/{taskId}/reauth`

Exchanges a new ticket and signals the workflow. Sends nothing when the exchange fails.

- Who can call: the owner who started the task (`requestedBy`). Another user receives 404. The owner who did not start it receives 403 `NotTaskRequester`.
- Header `AI-Chat-IdP-Token`, same as direct start.
- No request body.
- Response 202: empty object.
- Errors:
  - 400 `AsyncTaskReauthFailed`: token exchange is off, no token was sent, the task cannot be signaled, or the exchange failed. No signal was sent.
  - 403 `NotTaskRequester`: the caller is the owner but not the requester.
  - 404: the task is not in this session, or the caller cannot read the session.
  - 502 `AsyncTaskReauthFailed`: the signal was refused after a successful exchange. The ticket is discarded.

## Sharing and Forking

### `GET /share-recipients`

Searches the users and groups a Session may be shared with. The frontend does not query the catalog itself, so search and the check at creation use the same `aiChat.sharing.recipients`.

- Who can call: any signed-in user. The response contains only entities that caller can already see.
- Query `q`: optional text, at most 200 characters. Longer is 400. A blank `q` lists the first entities and is not sent to the catalog as a full-text filter. `q` matches `metadata.name`, `metadata.title`, `spec.profile.displayName` and `spec.profile.email`.
- The catalog is queried with the caller's credentials. One query covers every configured kind. Order is `metadata.name`. At most 20 catalog entities are read. A kind other than User or Group contributes the user or group in its `ownedBy` relation, one row per owner. A target that does not exist, is not a user or group, or that the caller cannot see is left out. The caller themself is left out. Email addresses are not returned.
- Response 200: `ChatShareRecipientList`. Each item has `subjectRef` (`user:` or `group:`, lower case), `title` and `kind`. `title` is `spec.profile.displayName`, then `metadata.title`, then `metadata.name`. `via` is present when the subject was found as an owner of another entity; it is not stored on a share. `truncated` is true when the catalog has more matches than this response.
- Errors: 400 when `q` is longer than 200 characters.

### `GET /sessions/{id}/shares`

Lists active (non-revoked) shares of a Session, oldest first.

- Response 200: `ChatShareList`.
- Errors: 404.

### `POST /sessions/{id}/shares`

Shares a Session read-only with a user, a group, or every signed-in user.

- Request body:

| Field                     | Description                                                                                                                                                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `audience`                | `subject` (default) or `signed-in`. `subject` names a user or a group. `signed-in` is every signed-in user                                                                                                                                                         |
| `subjectRef`              | Required when `audience` is `subject`: `user:<namespace>/<name>` or `group:<namespace>/<name>`. Cannot be the owner. Must be omitted when `audience` is `signed-in`. Omitting both `audience` and `subjectRef` is 400; it does not share with every signed-in user |
| `viaRef`                  | Optional `kind:namespace/name` of the entity the caller found the subject through. Checked, then discarded. Not stored. Must be omitted when `audience` is `signed-in`                                                                                             |
| `mode`                    | `snapshot` (default) or `live`                                                                                                                                                                                                                                     |
| `includeToolOutputs`      | Whether snapshot share includes tool outputs. Default `true`                                                                                                                                                                                                       |
| `includeLaterToolOutputs` | Whether live share includes tool outputs produced after sharing. Default `false`                                                                                                                                                                                   |
| `hours`                   | Live share lifetime in hours, 1 to 100000 and at most `aiChat.sharing.live.maxHours`. Defaults to `aiChat.sharing.live.defaultHours`                                                                                                                               |

- Response 201: `ChatShare`. Always includes `audience`. `subjectRef` is absent when `audience` is `signed-in`. `viaRef` is never returned.
- The subject of a named share is checked in the catalog with the caller's credentials before it is stored. Without `viaRef`, `subjectRef` must exist and match the User or Group entry of `aiChat.sharing.recipients`. With `viaRef`, that entity must match the entry of its kind and its `ownedBy` relation must point at `subjectRef`, which must also exist. In that case the Group entry's own `filter` is not applied again. The catalog does the matching. The subject is fixed at creation: if the entity later changes owner, the share does not follow. A share with `audience: signed-in` does not query the catalog. If the catalog cannot be reached, the named share is not created. Only a newly created share is checked. Reading, refreshing and stopping an existing share do not query the catalog.
- Errors:
  - 400 `InputError`: `subjectRef` is missing when `audience` is `subject`, or `subjectRef` or `viaRef` is sent with `audience: signed-in`.
  - 400 `InvalidShare`: `subjectRef` is not `user:` or `group:`, targets the owner, fields do not match `mode`, or the recipient is not in the catalog or not allowed by the administrator. The message does not say which of the last two.
  - 400 `LiveSharingDisabled`: requested a live share while live sharing is disabled by the administrator.
  - 400 `SignedInSharingDisabled`: requested a signed-in share while `aiChat.sharing.signedInUsers.enabled` is false.
  - 404.

### `PATCH /sessions/{id}/shares/{shareId}`

Updates a share. The body must contain at least one field.

- Request body:
  - `refresh: true`: advances a snapshot share to the current record. Snapshot shares only.
  - `includeToolOutputs`: `false` hides all tool outputs; `true` shows all snapshot outputs, or live share outputs up to now.
  - `includeLaterToolOutputs`: whether to show later tool outputs in a live share.
  - `hours`: new live share lifetime in hours from now.
- Response 200: the updated `ChatShare`.
- Errors: 400; 404 `ShareNotFound` (share is revoked or does not exist).

### `DELETE /sessions/{id}/shares/{shareId}`

Revokes a share. Recipients lose access starting on their next request.

- Response 204.
- Errors: 404 `ShareNotFound`.

### `POST /sessions/{id}/fork`

Copies a readable Session into a new Session owned by the caller.

- Who can call: owner, share recipients.
- Request body (optional): `{ upToSeq? }`. When `upToSeq` (positive integer `>= 1`) is given, copies only visible records with `seq <= upToSeq`. When omitted or `{}` is sent, copies all visible records.
- Copies only `user_message`, `agent_message`, and `plan_update` records visible to the caller (within `upToSeq` when set).
- Does not copy tool calls, tool outputs, approvals, summaries, reasoning, notes, queue, or shares.
- Images referenced by copied user messages are copied as new images owned by the caller.
- The new Session keeps only toolsets usable by the caller. If none remain, it uses the default toolsets usable by the caller.
- Response 201: the new `ChatSession`.
- Errors: 400 (`upToSeq` is not a positive integer), 404.

## Expired Sessions

Expired Sessions are Sessions past retention that moved from the database to object storage. See `aiChat.retention` in the [Configuration Reference](configuration.md).

### `GET /expired-sessions`

Lists the caller's expired Sessions, most recently removed first.

- Query parameters: `limit`, `cursor`. See [Pagination](#pagination).
- Response 200: `{ enabled, items: ChatExpiredSessionSummary[], nextCursor? }`. When `aiChat.retention.expired.store` is `none`, `enabled` is `false` and `items` is empty.
- Errors: 400.

### `GET /expired-sessions/{id}`

Reads one of the caller's expired Sessions from object storage.

- Response 200: `ChatExpiredSession`.
- Errors: 404 `ExpiredSessionNotFound`. Returned in all of these cases:
  - The id does not exist.
  - The Session belongs to another user (including users who had a share before expiry).
  - The object is no longer in storage.
  - The backend does not store expired Sessions.

### `POST /expired-sessions/{id}/fork`

Copies one of the caller's expired Sessions into a new Session.

- Copies `user_message`, `agent_message`, and `plan_update` records, matching owner behavior on `POST /sessions/{id}/fork`.
- Does not copy images, because the backend does not archive image bytes.
- Leaves the expired Session unchanged.
- Response 201: the new `ChatSession`.
- Errors: 404 `ExpiredSessionNotFound`, same cases as `GET /expired-sessions/{id}`.

## Toolsets and Input Configuration

### `GET /background-tasks`

Lists the background work of the caller in all their Sessions: plans that wait for confirmation, delegations and long tasks.

- Who can call: a signed-in user. Only rows of Sessions the caller owns and may read; never those of a shared Session.
- Query: `status` (`all` by default, `pending_confirm`, `running`, `waiting_approval`, `completed`, `failed`, `stopped`) and `limit` (1 to 100, default 50).
- Response 200: `{ counts, items }`. `counts` has `pendingConfirm`, `running`, `waitingApproval` and `totalAttention`, and does not depend on `status`. Each item has `kind` (`delegation_draft`, `delegation` or `async_task`) and the matching `draft`, `delegation` or `asyncTask`. What waits for approval comes first, then what waits for confirmation, then what runs, then the rest, each by the last change.
- The state of an active delegation is read from the workflow, at most 4 at a time. The state of a long task is the last one the backend read; `GET /sessions/{id}/async-tasks/{taskId}` reads it again.
- Every action on an item is the route of its Session.
- The texts are untrusted data.
- Errors: 400 `InputError` for another `status` or `limit`.

### `GET /toolsets`

Lists administrator-defined toolsets usable by the caller.

- Response 200: `{ items: ChatToolset[] }`. `default` indicates whether new Sessions enable the toolset by default.
- Toolsets denied by `ai-chat.toolset.use` are omitted.

### `GET /input-config`

Reads what a message may include. Clients use it to validate images before uploading.

- Response 200: `ChatInputConfig`. Contains image limits, whether the model reads images, inserted message and queue limits, reference limits, optional starter `quickPrompts`, `context.tokenBudget` (`aiChat.context.tokenBudget`), `pageSnapshot` capture settings (`aiChat.input.pageSnapshot`), effective `pageContext.routes` (configured `aiChat.pageContext.routes` merged with built-in Catalog and TechDocs rules), sanitized model availability (`models`, `agentModels`, `defaultAgentId`; never includes `apiKey`, `baseUrl`, or provider internals), and `sharing.signedInUsers` (`aiChat.sharing.signedInUsers.enabled`). When `sharing` is absent, treat every sharing option as off.
- Errors: only the common 401 and 403.

## Images

### `POST /sessions/{id}/attachments`

Uploads an image to a Session.

- Request:
  - Body is raw image bytes, not a multipart form.
  - `Content-Type` is `image/png`, `image/jpeg`, `image/webp`, or `image/gif`.
  - Query parameter `name`: filename, 1 to 1000 characters.
- The backend verifies ownership and media type before reading the body.
- Unused images are deleted after 24 hours.
- Response 201: `ChatAttachment`.
- Errors:

| Status | `error.name`                | Reason                                                                                                                                                      |
| ------ | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `InvalidAttachment`         | Body is empty, magic bytes do not match `Content-Type`, or `name` is empty                                                                                  |
| 400    | `ImagesNotSupported`        | `aiChat.llm.images` is not `true`, or the Agent's external runtime does not support images                                                                  |
| 404    | `NotFoundError`             | Session does not belong to the caller                                                                                                                       |
| 409    | `TooManyPendingAttachments` | Session already has `aiChat.input.images.maxPendingPerSession` unused images                                                                                |
| 413    | `AttachmentTooLarge`        | `Content-Length` exceeds `aiChat.input.images.maxBytes` (body not read), or a body without `Content-Length` exceeds the limit (read aborted, socket closed) |
| 415    | `UnsupportedAttachmentType` | Any other media type, including SVG                                                                                                                         |

### `GET /sessions/{id}/attachments/{attachmentId}`

Reads an image from a Session.

- Who can call: owner; share recipients can read only images attached to messages inside their share scope.
- Response 200: raw image bytes with the uploaded media type. Response headers:
  - `X-Content-Type-Options: nosniff`
  - `Content-Disposition: inline`
  - `Content-Security-Policy: default-src 'none'; sandbox`
  - `Cache-Control: private, no-cache`
  - `ETag`: quoted SHA-256 of the bytes.
- Response 304: request `If-None-Match` matches `ETag` and the image still exists. The backend always checks permissions first.
- Errors: 404. Returned for another user, images on messages outside share scope, unused images (for recipients), images from another Session, or deleted images.

### `DELETE /sessions/{id}/attachments/{attachmentId}`

Deletes an unused image to free up a slot.

- Response 204.
- Errors: 404 (Session or image does not exist, or belongs to someone else); 409 `AttachmentInUse` (image is already attached to a message or queued message).

## Runs

### `POST /sessions/{id}/runs`

Sends a message, starts a Run, and returns a stream.

- Request body: see [Message Body](#message-body). This route also takes:

| Field             | Description                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `modelId`         | Optional model id allowed for the Agent, for this Run. Default: the Session's model                                                         |
| `reasoningEffort` | Optional `low`, `medium`, or `high`, for this Run. `null` is not accepted                                                                   |
| `language`        | Optional language of the app, such as `zh-TW` (at most 64 characters). The backend keeps it with the Session and writes notifications in it |

- Response 200: stream. See [Streaming Responses](#streaming-responses).
- Rejected messages are not stored.
- Errors:

| Status | `error.name`                 | Reason                                                                                          |
| ------ | ---------------------------- | ----------------------------------------------------------------------------------------------- |
| 400    | `InputError`                 | Body is invalid, or has neither text nor images                                                 |
| 400    | `AttachmentNotFound`         | Image in `attachmentIds` does not exist or belongs to another Session                           |
| 400    | `TooManyAttachments`         | More images than `aiChat.input.images.maxPerMessage`                                            |
| 400    | `ImagesNotSupported`         | Images attached while `aiChat.llm.images` is not `true` or external runtime lacks image support |
| 400    | `TooManyImageBytes`          | Total image bytes exceed `aiChat.input.images.maxBytesPerInput`                                 |
| 400    | `TooManyReferences`          | More references than `aiChat.input.references.maxPerMessage`                                    |
| 400    | `ModelNotAllowed`            | `modelId`, or the Session's selected model, is not allowed for the Agent                        |
| 400    | `ReasoningNotSupported`      | The Run's model does not support the reasoning effort                                           |
| 400    | `ModelSelectionNotSupported` | The Session's Agent uses an external runtime and cannot accept a model or reasoning override    |
| 404    | `NotFoundError`              | Session does not belong to the caller                                                           |
| 409    | `ConflictError`              | Session already has an active Run, including a Run waiting approval                             |
| 429    | `TooManyActiveRuns`          | User already has `aiChat.runsPerUser` active Runs in other Sessions                             |
| 503    | `BackendBusy`                | This backend reached `aiChat.concurrentRunsLimit`. `Retry-After: 3`                             |
| 503    | `ServiceUnavailableError`    | Backend is shutting down. `Retry-After: 1`                                                      |

### `POST /sessions/{id}/runs/{runId}/messages`

Inserts a message into a running Run. The model reads it on the next call. Does not start a new Run or open a stream.

- Request body: see [Message Body](#message-body).
- Response 201: the stored `UserMessageItem` with `delivery` set to `inserted`.
- Only two outcomes exist: the message is stored, or an error is returned and nothing is written.
- Errors:
  - 400: same 400 errors as `POST /sessions/{id}/runs`. `TooManyImageBytes` counts all images across this Run plus this message.
  - 404.
  - 409 `RunNotRunning`: Run is waiting approval, has ended, belongs to another Session, or has no active lease.
  - 409 `InsertLimitReached`: Run already received `aiChat.input.insert.maxPerRun` inserted messages.
  - 409 `InsertNotSupported`: the Session's Agent uses an external runtime that does not support inserted messages.

### `GET /sessions/{id}/runs/{runId}/model-inputs`

Reads the model input for each Step of a Run.

- Who can call: owner only. Share recipients and other users receive 404.
- Response 200: `ChatModelInputList`, ordered by Step.
- Each Step is rebuilt from records and pre-call stored data. Runs before this data was recorded have no Steps here.
- The response omits the Agent's system prompt and includes only its length.
- Errors: 404 (including Runs from another Session).

### `POST /sessions/{id}/runs/{runId}/retry`

Starts a new Run that asks the model to answer again using the same question and already-collected tool results, without re-running completed tools. Owner only; no request body.

- Response: `200` `text/event-stream` (same format as `POST /sessions/{id}/runs`).
- Model and reasoning effort come from the previous Run (ignoring the Session menu).
- Errors:
  - 400 `RetryNotSupported`: the Session's Agent uses an external runtime (A2A, Dify, workflow).
  - 400 `ModelNotAllowed`: the previous Run's model is no longer allowed for the Agent.
  - 404: Session or Run not found, or caller is not the owner (including share recipients).
  - 409 `RunAlreadyActive`: the Session already has an active Run.
  - 409 `RunNotLast`: `{runId}` is not the last Run of the Session.
  - 429 `TooManyActiveRuns`: owner reached `aiChat.runsPerUser`.
  - 503 `BackendBusy` / `ServiceUnavailableError`: backend at `aiChat.concurrentRunsLimit` or shutting down.

### `POST /sessions/{id}/runs/{runId}/cancel`

Requests a Run to stop. The backend responds immediately. The Run stops at the next Step and keeps already-saved results.

- Who can call: anyone who can read the Session and passes `ai-chat.run.cancel`. Only the owner when the permission framework is off.
- Response 202: `{}`.
- Errors:
  - 404: caller cannot read the Session, cannot stop the Run, or the Run belongs to another Session.
  - 409 `ConflictError`: Run has already ended.

## Approvals

### `POST /sessions/{id}/tool-calls/{callId}/decision`

Approves or denies a pending tool call. When this is the last pending call, continues the Run.

- Who can call: owner only. Others receive 404.
- Request body: `approved` (required boolean), `page` (optional; when approving `read_current_page`, carries a freshly captured page context that is sanitized and bound to this `callId`, and omitted from `ApprovalItem` responses).
- The backend saves the decision immediately. The action runs with the stored input and this request's user credentials.
- Response 200, two forms:
  - JSON `{ approved }`: the Run still has other pending calls, or another request already resumed the Run.
  - Stream: this was the last decision and this request resumed the Run. The first chunk is `tool-approval-response`.
- Calls that already have a decision keep their original decision. The response reports that decision.
- Errors:
  - 404: tool call does not exist.
  - 409 `ConflictError`: call is not waiting, or the Run is not waiting approval.
  - 503 `BackendBusy` (`Retry-After: 3`), 503 `ServiceUnavailableError` (`Retry-After: 1`). The decision is already saved. Re-sending the same request to any backend resumes the Run.

### `POST /sessions/{id}/resume`

Continues a Run whose tool calls all have decisions but that has not resumed yet (`resumable` is `true` on the Session). Requires no decision.

- Request body: `page` (optional).
- Response 200: stream.
- Response 204: nothing to resume (for example, no Run, pending calls remain, or another request already resumed it).
- Errors: 400, 404, 503 `BackendBusy` (`Retry-After: 3`), 503 `ServiceUnavailableError` (`Retry-After: 1`).

## Queue

Queued messages are sent after a Run ends normally. Normal completion means the model finished answering without hitting a limit, and the user's credentials still have enough time left for the next Run. The first queued message then starts a new Run.

### `GET /sessions/{id}/queue`

Reads the Session's queue.

- Who can call: owner only.
- Response 200: `ChatQueue`. Messages are ordered by send order. `paused: true` means the Session has no active Run while the queue is non-empty.
- Errors: 404.

### `POST /sessions/{id}/queue`

Adds a message to the queue to send after the Run ends.

- Request body: see [Message Body](#message-body).
- Response 201: `ChatQueuedMessage`.
- Errors:
  - 400: body, image, or reference errors, same as `POST /sessions/{id}/runs`.
  - 404.
  - 409 `NoActiveRun`: Session has no active Run. Send the message directly instead.
  - 409 `QueueFull`: queue already has `aiChat.input.queue.maxMessages` messages.

### `PUT /sessions/{id}/queue/order`

Sets the order of the queue.

- Request body: `ids`, at most 100. Must contain the exact set of current queue ids.
- Response 200: `ChatQueue` in the new order.
- Errors: 400, 404, 409 `QueueChanged` (another tab added or removed a message, or a message was already sent; re-read the queue).

### `POST /sessions/{id}/queue/resume`

Immediately sends the first message of a paused queue and returns its Run stream.

- The Run uses this request's credentials. The backend does not check remaining credential lifetime.
- Response 200: stream.
- Response 204: queue is empty, or the Session has an active Run.
- Errors: 404, 429 `TooManyActiveRuns`, 503 `BackendBusy` (`Retry-After: 3`), 503 `ServiceUnavailableError` (`Retry-After: 1`). Errors leave the queue unchanged.

### `PATCH /sessions/{id}/queue/{queuedId}`

Updates a queued message. Updates only fields present in the body.

- Request body: `text` (1 to 8000 characters), `attachmentIds`, `page` (`null` removes page), `references`. At least one field is required.
- Response 200: the updated `ChatQueuedMessage`.
- Errors:
  - 400 `EmptyMessage`: updated message has neither text nor images.
  - 400: other body, image, or reference errors.
  - 404 `QueuedMessageNotFound`: message was deleted or already sent.

### `DELETE /sessions/{id}/queue/{queuedId}`

Removes a queued message.

- Response 204.
- Errors: 404 `QueuedMessageNotFound`.

### `POST /sessions/{id}/queue/{queuedId}/send-now`

Stops the active Run, as the cancel route does, and sends this queued message as a new Run. Returns the stream of that Run. With no active Run (a paused queue), it only starts the Run.

- Who can call: the owner, who must also pass `ai-chat.run.cancel` when a Run is active.
- The backend checks the message before it stops anything. The other queued messages keep their order.
- The Run uses this request's credentials.
- Response 200: stream.
- Errors: 400 `ImagesNotSupported`, 404 (`QueuedMessageNotFound`: message was removed or already sent), 409 `RunStillStopping` (the Run did not stop within 5 seconds), 429 `TooManyActiveRuns`, 503 `BackendBusy` (`Retry-After: 3`). The message stays queued when no Run starts with it.

### `POST /sessions/{id}/queue/{queuedId}/insert`

Moves a queued message into a running Run as an inserted message. The chat page does not use this route for **Send now**; it stays for other clients.

- Request body: `runId` (required, 1 to 255 characters).
- In one transaction, the backend removes the queued message, writes a `user_message` record with `delivery: inserted`, and marks its images as used.
- Only two outcomes exist: the message is inserted, or the queue stays unchanged and an error is returned.
- Inserts the message's current content. The order of remaining queued messages and the queue's paused state stay unchanged.
- Response 201: the stored `UserMessageItem`.
- Errors:
  - 400 `TooManyImageBytes`: images exceed `aiChat.input.images.maxBytesPerInput`.
  - 404 `QueuedMessageNotFound`: message was removed or already sent.
  - 409 `RunNotRunning`: Run is waiting approval, has ended, is another Run, or has no active lease. The backend checks the specified Run first, so this error also occurs if a newer Run started after the specified Run already took the message.
  - 409 `InsertLimitReached`: Run reached `aiChat.input.insert.maxPerRun`.
  - 409 `InsertNotSupported`: the Agent's external runtime does not support inserted messages.

## Following a Run

### `GET /sessions/{id}/stream`

Joins an active Run.

- Who can call: owner, share recipients.
- Query parameter: `afterSeq` omits records up to and including that sequence number. Intended for non-AI-SDK clients.
- Response 200: stream. Begins with `start` (the Run's message id) and `data-run`, then sends records starting from the Run's first record. The stream closes when the Run ends.
  - On the backend executing the Run: already-written text is sent via `text-start`, followed by live deltas.
  - On another backend: completed records are sent roughly once per second as full text blocks without deltas. The stream ends when the Run leaves `running`.
- Response 204: Run is waiting approval, has ended, or no Run exists.
- Share recipients:
  - Can follow only an active (non-expired) live share. Snapshot shares return 204.
  - Records are sent roughly once per second with share rules applied.
  - When a Run pauses waiting approval, pending approval calls are not sent.
  - The stream ends when the share is revoked or reaches live share expiry.
- Errors: 400 (invalid `afterSeq`), 404.

## Delegations

Delegation routes draft an execution plan, start OAuth 2.0 Authorization Code + PKCE, reject a draft, and send approval, follow-up message, and stop updates to a delegation workflow that has already started. None of these routes sends `Retry-After`.

While delegation is inactive, these routes return 404 `DelegationDisabled`. Delegation is inactive when `aiChat.delegation.enabled` is not true. It also stays inactive when that key is true and any of these is true: no `DelegationWorkflowClient` is registered, Backstage DCR/CIMD OIDC endpoints are enabled while `auth.omitIdentityTokenOwnershipClaim` is not `false` (set it to `false` to run both, at the cost of larger sign-in tokens for users in many groups), or `aiChat.delegation.offlineAuth.enabled` is not true. In that case the backend only logs a warning. Share recipients are not in the 6 routes above, so these routes return 404 for them.

Credentials with `delegated: true` cannot draft, authorize, confirm, reject, approve a step, append a message, or stop. Those routes return 403 `DelegatedApprovalForbidden`. Listing drafts and listing delegations do not start with that check.

### `POST /sessions/{id}/delegations/draft`

Drafts an execution plan from the latest user message the owner wrote in this Session. Messages copied in by a fork do not count.

- Who can call: owner.
- Request body: none.
- Response 201: `{ mode, plan, draft?, autoApproveSkippedReasons?, authorizationUrl? }`.
  - When `mode` is `awaiting_confirm`, the response includes `draft` and `autoApproveSkippedReasons`. The owner then calls authorize.
  - When `mode` is `auto_approved`, the draft passed the five auto-approval conditions and the response includes `authorizationUrl`. The workflow starts only after the OAuth callback completes.
- Errors:
  - 400 `DelegationDraftUserMessageMissing`: the Session has no user message of its own.
  - 400 `DelegationDraftInformationMissing`: the plan still needs information the user has not given.
  - 400 `DelegationDraftInputInvalid`: a workflow step's input does not match that workflow's contract.
  - 400 `DelegationEntityDenied`: a step targets a Catalog entity blocked by `aiChat.delegation.denyEntities`.
  - 403 `DelegatedApprovalForbidden`.
  - 404 `DelegationDisabled`, or the Session does not exist, or the caller is not the owner.
  - 502 `DelegationDraftFormatInvalid`: the drafting model did not return a valid execution plan JSON object.
  - 502 `DelegationDraftEmptySteps`: the drafted execution plan contained no valid steps after sanitization.
  - 504 `DelegationDraftTimeout`: the drafting model call exceeded the configured draft timeout.
- Permissions: queries `ai-chat.session.read`. A denial returns 404. While deciding whether the plan can be approved automatically, it also queries `ai-chat.delegation.auto-approve`.

### `GET /sessions/{id}/delegations/drafts`

Lists unexpired drafts in this Session that still await confirmation and belong to the owner.

- Who can call: owner.
- Response 200: `{ items: DelegationDraft[] }`.
- Errors: 404 `DelegationDisabled`, or the Session does not exist, or the caller is not the owner.
- Permissions: queries `ai-chat.session.read`. A denial returns 404.

### `POST /sessions/{id}/delegations/drafts/{draftId}/authorize`

Creates a single-use PKCE `state` for a draft that is still awaiting confirmation and returns the identity provider authorization URL. Read steps request the read and deliver scopes. The write scope is added only when the plan contains write steps.

- Who can call: owner.
- The request body is optional. When present:

| Field           | Type   | Constraints                                                                                                                              |
| --------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `redirectAfter` | string | Optional. 1 to 512 characters, no NUL. Only a path that starts with a single `/` and has no line break is kept. Other values are ignored |

- Response 200: `{ authorizationUrl, state }`.
- Errors:
  - 400 `InputError`: the body is invalid.
  - 403 `DelegatedApprovalForbidden`.
  - 404 `DelegationDraftNotFound`: there is no such draft, or it does not belong to the owner of this Session.
  - 404 `DelegationDisabled`, or the Session does not exist, or the caller is not the owner.
  - 400 `DelegationEntityDenied`: a step targets a Catalog entity blocked by `aiChat.delegation.denyEntities`.
  - 400 `DelegationWorkflowError`: the target of a workflow step was not found, cannot be read, or is not a usable `TemporalWorkflow`.
  - 409 `DelegationDraftConflict`: the draft is no longer `awaiting_confirm`, or it has expired.
- Permissions: queries `ai-chat.session.read`. A denial returns 404.

### `GET /delegations/oauth/callback`

Completes the Authorization Code + PKCE callback. This route does not check a user credential. The backend consumes the single-use `state`, exchanges the authorization code for an offline refresh token, seals `{ refreshToken }` into a compact JWE bound to the workflow id and the owner, starts the external delegation workflow, and redirects the browser back to the Session.

- Who can call: the browser redirected by the identity provider. No Backstage user token is required.
- Query parameters: `state`, `code`, and `error`. All are optional.
- Response 302: redirect to the Session that started authorization. When `state` is valid and the identity provider sent `error`, the redirect URL includes `delegationAuthError` (at most 64 characters) and the status is still 302.
- Errors:
  - 400 `DelegationOAuthStateInvalid`: `state` is missing, already used, or expired; `code` is missing; the user who signed in at the identity provider is not the owner; or offline authorization is not enabled.
  - 404 `DelegationDisabled`.
  - 409 `DelegationDraftConflict`: the draft can no longer be confirmed.
  - 502 `DelegationWorkflowError`: the token exchange failed, or the identity provider did not issue an offline refresh token.
- This route does not query `ai-chat.session.read`. `state` was bound to the owner when it was created.

### `POST /sessions/{id}/delegations/drafts/{draftId}/confirm`

Direct confirmation is disabled. OpenAPI marks this route deprecated. The owner uses authorize and the OAuth callback instead.

- Who can call: owner.
- Request body: none.
- There is no success status. The OpenAPI 200 response is not returned.
- Errors:
  - 400 `DelegationIdpTokenRequired`: returned whenever the Session exists and the caller is the owner.
  - 403 `DelegatedApprovalForbidden`: delegated credentials are refused before the ownership check.
  - 404 `DelegationDisabled`, or the Session does not exist, or the caller is not the owner.
- Permissions: queries `ai-chat.session.read`. A denial returns 404.

### `POST /sessions/{id}/delegations/drafts/{draftId}/reject`

Rejects a draft that is still awaiting confirmation. A rejected draft cannot be confirmed, and no workflow starts.

- Who can call: owner.
- Request body: none.
- Response 204: no body.
- Errors:
  - 403 `DelegatedApprovalForbidden`.
  - 404 `DelegationDraftNotFound`.
  - 404 `DelegationDisabled`, or the Session does not exist, or the caller is not the owner.
  - 409 `DelegationDraftConflict`: the draft is no longer awaiting confirmation.
- Permissions: queries `ai-chat.session.read`. A denial returns 404.

### `GET /sessions/{id}/delegations`

Lists delegations for this Session. Active workflows, and workflows whose report has not been delivered, are queried once for live status. This route does not deliver a fallback report. Fallback delivery runs when the owner reads the Session.

- Who can call: owner.
- Response 200: `{ items: ChatDelegationSummary[] }`.
- Errors: 404 `DelegationDisabled`, or the Session does not exist, or the caller is not the owner. OpenAPI does not list 403 for this route.
- Permissions: queries `ai-chat.session.read`. A denial returns 404.

### `POST /sessions/{id}/delegations/{delegationId}/approve-step`

Sends the `approveStep` Update for a step that is waiting for the owner.

- Who can call: owner.
- Request body:

| Field      | Type   | Constraints                                |
| ---------- | ------ | ------------------------------------------ |
| `stepId`   | string | Required. 1 to 255 characters              |
| `decision` | string | Required. `approve` or `reject`            |
| `reason`   | string | Optional. At most 1000 characters, trimmed |

- Response 200: `{ accepted: true, stepId, decision }`.
- Errors:
  - 400 `InputError`: the body is invalid.
  - 403 `DelegatedApprovalForbidden`.
  - 404 `DelegationNotFound`: there is no such delegation, or it does not belong to the owner of this Session.
  - 404 `DelegationDisabled`, or the Session does not exist, or the caller is not the owner.
  - 409 `DelegationWorkflowError`: the workflow rejected the Update.
- Permissions: queries `ai-chat.session.read`. A denial returns 404.

### `POST /sessions/{id}/delegations/{delegationId}/messages`

Sends the `appendMessage` Update to a running delegation workflow.

- Who can call: owner.
- Request body:

| Field     | Type   | Constraints                             |
| --------- | ------ | --------------------------------------- |
| `message` | string | Required. 1 to 4000 characters, trimmed |

- Response 200: `{ accepted: true, totalMessages }`. `totalMessages` is at least 1.
- Errors:
  - 400 `InputError`: the body is invalid.
  - 403 `DelegatedApprovalForbidden`.
  - 404 `DelegationNotFound`.
  - 404 `DelegationDisabled`, or the Session does not exist, or the caller is not the owner.
  - 409 `DelegationWorkflowError`: the workflow rejected the Update.
- Permissions: queries `ai-chat.session.read`. A denial returns 404.

### `POST /sessions/{id}/delegations/{delegationId}/stop`

Sends the `stopDelegation` Update to a running or waiting delegation workflow and returns the refreshed summary.

- Who can call: owner.
- The request body is optional. When present:

| Field    | Type   | Constraints                                |
| -------- | ------ | ------------------------------------------ |
| `reason` | string | Optional. At most 1000 characters, trimmed |

- Response 200: `{ delegation: ChatDelegationSummary }`.
- Errors:
  - 400 `InputError`: the body is invalid.
  - 403 `DelegatedApprovalForbidden`.
  - 404 `DelegationNotFound`.
  - 404 `DelegationDisabled`, or the Session does not exist, or the caller is not the owner.
  - 409 `DelegationWorkflowError`: the workflow rejected the Update.
- Permissions: queries `ai-chat.session.read`. A denial returns 404.

## MCP OAuth

### `GET /mcp/servers`

Lists configured MCP servers with `auth.mode: oauth` and the signed-in user's personal connection state. Never returns secrets, tokens, or internal server URLs.

- Who can call: any signed-in user.
- Response 200: `{ servers: Array<{ id, prefix, status, expiresAt?, updatedAt? }> }`, where `status` is `connected`, `disconnected`, or `reauth_required`. Returns `{ servers: [] }` when no OAuth MCP servers are configured.
- Errors: 401 `AuthenticationError`, 403 `NotAllowedError`.

### `POST /mcp/servers/{serverId}/oauth/start`

Starts the MCP OAuth 2.1 Authorization Code + PKCE flow for one user and server. Discovers or loads authorization server metadata, validates `expectedIssuer` and SSRF rules, persists a single-use 256-bit `state`, sets the Backstage user cookie, and returns the authorization URL. Send the request with cookies (`credentials: 'include'`), because the callback needs the cookie.

- Who can call: any signed-in user.
- The request body is optional. When present:

| Field           | Type   | Constraints                           |
| --------------- | ------ | ------------------------------------- |
| `redirectAfter` | string | Optional. 1 to 512 characters, no NUL |

- Response 200: `{ authorizationUrl: string }`.
- Errors:
  - 400 `InputError`: invalid body.
  - 401 `AuthenticationError`, 403 `NotAllowedError`.
  - 404 `NotFoundError`: `serverId` is unknown or not configured with `auth.mode: oauth`.

### `GET /mcp/oauth/callback`

Completes the MCP OAuth 2.1 Authorization Code + PKCE callback. Atomically consumes the single-use `state`, checks that the user cookie belongs to the user who started the flow, validates RFC 9207 `iss` and `expectedIssuer`, exchanges the authorization code for tokens, encrypts and stores them bound to `(user_ref, server_id, issuer)`, closes any stale pooled connection for that user, and redirects the browser back.

- Who can call: the browser of the user who started the flow. No Backstage user token is required; the user cookie from the start request is.
- Query parameters: `state`, `code`, `iss`, and `error`. All are optional.
- Response 302: redirects to `redirectAfter` (or `/`), prefixed by `aiChat.mcp.oauth.frontendReturnBaseUrl` when configured. On any validation or exchange failure, appends `?mcpAuthError=<code>` (for example `invalid_state`, `user_mismatch`, `issuer_mismatch`, `issuer_missing`, `missing_code`, `token_exchange_failed`).
- Errors: 404 `NotFoundError` when MCP OAuth is not configured.

### `DELETE /mcp/servers/{serverId}/oauth`

Disconnects the signed-in user from one OAuth MCP server: performs best-effort RFC 7009 token revocation when a revocation endpoint is advertised, deletes the user's stored tokens from the database, and closes their pooled MCP connection (`closeForUser`).

- Who can call: any signed-in user.
- Response 204: no body.
- Errors:
  - 401 `AuthenticationError`, 403 `NotAllowedError`.
  - 404 `NotFoundError`: `serverId` is unknown or not configured with `auth.mode: oauth`.

## A2A OAuth (`module-a2a`, Optional)

Mounted under `/api/ai-chat` when `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a` is installed and `aiChat.a2a.oauth.encryptionKey` is configured.

### `GET /a2a/targets`

Lists configured A2A targets with `auth.type: oauth2-user` and the signed-in user's personal connection state. Never returns secrets, tokens, or internal agent URLs.

- Who can call: any signed-in user.
- Response 200: `{ targets: Array<{ id, status, expiresAt?, updatedAt? }> }`, where `status` is `connected`, `disconnected`, or `reauth_required`.
- Errors: 401 `AuthenticationError`, 403 `NotAllowedError`.

### `POST /a2a/targets/{targetId}/oauth/start`

Starts the A2A OAuth 2.1 Authorization Code + PKCE flow for one user and A2A target. Discovers endpoints from the Agent Card `securitySchemes.oauth2SecurityScheme` / `oauth2MetadataUrl` (or static overrides), validates `expectedIssuer` and SSRF rules, persists a single-use 256-bit `state` (optionally binding `externalTaskId`), and returns the authorization URL.

- Who can call: any signed-in user.
- The request body is optional. When present:

| Field            | Type   | Constraints                           |
| ---------------- | ------ | ------------------------------------- |
| `redirectAfter`  | string | Optional. 1 to 512 characters, no NUL |
| `externalTaskId` | string | Optional. 1 to 256 characters, no NUL |

- Response 200: `{ authorizationUrl: string }`.
- Errors: 400 `InputError`, 401 `AuthenticationError`, 403 `NotAllowedError`, 404 `NotFoundError`.

### `GET /a2a/oauth/callback`

Completes the A2A OAuth 2.1 Authorization Code + PKCE callback. Atomically consumes the single-use `state`, checks that the user cookie belongs to the user who started the flow, validates RFC 9207 `iss` and `expectedIssuer`, exchanges the code for tokens, encrypts and stores them bound to `(user_ref, target_id, issuer)`, and redirects the browser back.

- Who can call: the browser of the user who started the flow. No Backstage user token is required; the user cookie from the start request is.
- Query parameters: `state`, `code`, `iss`, and `error`. All are optional.
- Response 302: redirects to `redirectAfter` (or `/`), prefixed by `aiChat.a2a.oauth.frontendReturnBaseUrl` when configured. Appends `?a2aAuthConnected=<targetId>` (and `&externalTaskId=<id>` when bound) on success, or `?a2aAuthError=<code>` on failure.

### `DELETE /a2a/targets/{targetId}/oauth`

Disconnects the signed-in user from one `oauth2-user` A2A target: performs best-effort RFC 7009 token revocation when a revocation endpoint is advertised and deletes stored tokens from the database.

- Who can call: any signed-in user.
- Response 204: no body.
- Errors: 401 `AuthenticationError`, 403 `NotAllowedError`, 404 `NotFoundError`.

## Error Names

Mapping of `error.name` to HTTP status codes. Implemented in `plugins/ai-chat-backend/src/adapters/http/errorMapping.ts`.

| Status | `error.name`                        | Meaning                                                                                                                                                     |
| ------ | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `InputError`                        | Invalid body or parameter; toolset, Agent, or entity does not exist or is unusable                                                                          |
| 400    | `InvalidShare`                      | Invalid share recipient or fields, or the recipient is not in the catalog or not allowed by the administrator                                               |
| 400    | `LiveSharingDisabled`               | Live sharing is disabled                                                                                                                                    |
| 400    | `SignedInSharingDisabled`           | Sharing with every signed-in user is disabled                                                                                                               |
| 400    | `InvalidAttachment`                 | Invalid image content or filename                                                                                                                           |
| 400    | `TooManyAttachments`                | Too many images in one message                                                                                                                              |
| 400    | `TooManyReferences`                 | Too many references in one message                                                                                                                          |
| 400    | `ImagesNotSupported`                | Model does not read images, or runtime does not support images                                                                                              |
| 400    | `TooManyImageBytes`                 | Too many image bytes in one model input                                                                                                                     |
| 400    | `EmptyMessage`                      | Updated queued message has neither text nor images                                                                                                          |
| 400    | `RetryNotSupported`                 | The Agent of the Session uses an external runtime, so a Run cannot be retried                                                                               |
| 400    | `ModelNotAllowed`                   | The Agent does not allow this model                                                                                                                         |
| 400    | `ReasoningNotSupported`             | The model does not support a reasoning effort                                                                                                               |
| 400    | `ModelSelectionNotSupported`        | The Agent uses an external runtime, so a model or a reasoning effort cannot be selected                                                                     |
| 400    | `AttachmentNotFound`                | Image referenced by a message does not exist or belongs to another Session                                                                                  |
| 401    | `AuthenticationError`               | Missing credentials                                                                                                                                         |
| 403    | `NotAllowedError`                   | Credentials are not a user token                                                                                                                            |
| 404    | `NotFoundError`                     | Session, Run, tool call, or long task does not exist or caller cannot read it                                                                               |
| 404    | `ExpiredSessionNotFound`            | Expired Session does not exist or cannot be read                                                                                                            |
| 404    | `ShareNotFound`                     | Share is revoked or does not exist                                                                                                                          |
| 404    | `QueuedMessageNotFound`             | Queued message was deleted or already sent                                                                                                                  |
| 404    | `AttachmentNotFound`                | Image does not exist or caller cannot read it                                                                                                               |
| 409    | `ConflictError`                     | Session has an active Run; call or Run is not waiting; Run already ended; Run changed concurrently (message: `The run changed in the meantime. Try again.`) |
| 409    | `RunNotRunning`                     | Run cannot accept inserted messages                                                                                                                         |
| 409    | `RunNotLast`                        | The Run to retry is not the last Run of the Session                                                                                                         |
| 409    | `InsertLimitReached`                | Run reached the inserted message limit                                                                                                                      |
| 409    | `InsertNotSupported`                | Runtime does not support inserted messages                                                                                                                  |
| 409    | `NoActiveRun`                       | No active Run to queue behind                                                                                                                               |
| 409    | `QueueFull`                         | Queue is full                                                                                                                                               |
| 409    | `QueueChanged`                      | Queue changed in the meantime                                                                                                                               |
| 409    | `TooManyPendingAttachments`         | Too many unused images in the Session                                                                                                                       |
| 409    | `AttachmentInUse`                   | Image is already used by a message                                                                                                                          |
| 400    | `DirectStartRejected`               | Direct start was rejected: unknown source, no direct start, or input that does not match the schema                                                         |
| 403    | `DirectStartRejected`               | The dispatch action's tool policy is `deny`                                                                                                                 |
| 403    | `NotTaskRequester`                  | Only the user who started the task can sign in again for it                                                                                                 |
| 400    | `AsyncTaskReauthFailed`             | Sign-in exchange did not run. No signal was sent                                                                                                            |
| 502    | `AsyncTaskReauthFailed`             | The sign-in signal was refused                                                                                                                              |
| 413    | `AttachmentTooLarge`                | Image exceeds size limit                                                                                                                                    |
| 413    | —                                   | JSON body exceeds 256 KB                                                                                                                                    |
| 415    | `UnsupportedAttachmentType`         | Unsupported image media type                                                                                                                                |
| 429    | `TooManyActiveRuns`                 | User has too many active Runs                                                                                                                               |
| 429    | `AsyncTaskPollLimited`              | Too many long task status polls                                                                                                                             |
| 503    | `BackendBusy`                       | Backend reached its active Run limit                                                                                                                        |
| 503    | `ServiceUnavailableError`           | Backend is shutting down                                                                                                                                    |
| 404    | `DelegationDisabled`                | Delegated runs are disabled or inactive                                                                                                                     |
| 404    | `DelegationNotFound`                | This Session has no delegation with this id                                                                                                                 |
| 404    | `DelegationDraftNotFound`           | This Session has no draft with this id                                                                                                                      |
| 409    | `DelegationAlreadyActive`           | The Session still has an active delegation. Stop or wait for it to finish before deleting or archiving the Session                                          |
| 409    | `DelegationDraftConflict`           | The draft is no longer awaiting confirmation                                                                                                                |
| 403    | `DelegatedApprovalForbidden`        | A delegated credential called a route that changes data, approvals included                                                                                 |
| 400    | `DelegationIdpTokenRequired`        | Direct confirmation is disabled. Use authorize and the OAuth callback                                                                                       |
| 400    | `DelegationDraftUserMessageMissing` | The Session has no user message of its own to draft a plan from                                                                                             |
| 400    | `DelegationDraftInformationMissing` | The plan still needs information the user has not given                                                                                                     |
| 400    | `DelegationDraftInputInvalid`       | A workflow step's input does not match that workflow's contract                                                                                             |
| 502    | `DelegationDraftFormatInvalid`      | The drafting model did not return a valid execution plan JSON object                                                                                        |
| 502    | `DelegationDraftEmptySteps`         | The drafted execution plan contained no valid steps after sanitization                                                                                      |
| 504    | `DelegationDraftTimeout`            | The drafting model call exceeded the configured draft timeout                                                                                               |
| 400    | `DelegationEntityDenied`            | A drafted step targets an entity blocked by `aiChat.delegation.denyEntities`                                                                                |
| 400    | `DelegationOAuthStateInvalid`       | OAuth `state` is missing, expired, or already used, the signed-in user is not the owner, or offline authorization is not enabled                            |
| 400    | `DelegationWorkflowError`           | A workflow target cannot be used, or offline authorization is not enabled. The HTTP status is the error's `statusCode`                                      |
| 409    | `DelegationWorkflowError`           | The delegation workflow rejected a query or Update. This is the default status for this error                                                               |
| 502    | `DelegationWorkflowError`           | The token exchange failed, or the identity provider did not issue an offline refresh token                                                                  |
