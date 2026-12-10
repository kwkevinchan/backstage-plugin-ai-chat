English | [繁體中文](zh-TW/observability.md)

# Observability

This page lists the OpenTelemetry metrics, audit events, and log messages emitted by the AI Chat backend. Terms follow the [Glossary](glossary.md).

- Metrics use the Backstage metrics service. Implementation: `plugins/ai-chat-backend/src/application/RunTelemetry.ts#RunTelemetry`.
- Audit events are written to the Backstage auditor. Implementation: `plugins/ai-chat-backend/src/adapters/backstage/AuditorAuditLog.ts#AuditorAuditLog`.
- Logs use the Backstage logger.
- For data excluded from audit logs and logs, see [What Audit Logs Exclude](reference/security.md#what-audit-logs-exclude).

## Metrics

- Metric attributes never include Session, Run, tool call, or user ids. Use logs to trace a single Run.
- Metric recording failures never affect a Run. The backend logs the warning `Could not record a measurement of the AI chat` at most once.

| Metric                             | Type          | Unit             | Attributes                             | Meaning                                                               |
| ---------------------------------- | ------------- | ---------------- | -------------------------------------- | --------------------------------------------------------------------- |
| `ai_chat.model.duration`           | histogram     | `s`              | `agent`, `model`, `purpose`, `outcome` | Duration of one model call, including rate limit wait                 |
| `ai_chat.model.tokens`             | histogram     | `{token}`        | `agent`, `model`, `purpose`, `type`    | Token count reported by the model server                              |
| `ai_chat.context.tokens`           | histogram     | `{token}`        | `agent`, `part`                        | Estimated Step input size, split by part                              |
| `ai_chat.context_provider.results` | counter       | `{result}`       | `agent`, `provider`, `status`          | Outcome of each context provider per Step                             |
| `ai_chat.tool.calls`               | counter       | `{call}`         | `agent`, `tool`, `status`, `reason`    | Tool calls, split by outcome                                          |
| `ai_chat.tool.duration`            | histogram     | `s`              | `agent`, `tool`, `status`              | Execution time of ran tool calls, excluding approval wait and hooks   |
| `ai_chat.model.rate_limit.wait`    | histogram     | `s`              | `model`, `outcome`                     | Wait time for rate limit before calling the model                     |
| `ai_chat.run.duration`             | histogram     | `s`              | `agent`, `status`, `end_reason`        | Active work time of a Run, excluding approval wait                    |
| `ai_chat.run.steps`                | histogram     | `{step}`         | `agent`, `status`                      | Number of Steps in a Run                                              |
| `ai_chat.run.tool_calls`           | histogram     | `{call}`         | `agent`, `status`                      | Number of tool calls in a Run                                         |
| `ai_chat.run.active`               | upDownCounter | `{run}`          | None                                   | Runs currently holding a `concurrentRunsLimit` slot on this backend   |
| `ai_chat.run.refused`              | counter       | `{run}`          | None                                   | Runs refused by this backend because all slots were full              |
| `ai_chat.notification.sent`        | counter       | `{notification}` | `result`, `reason`                     | Outcome of Run marked `expired` notifications                         |
| `ai_chat.storage.operations`       | counter       | `{operation}`    | `store`, `op`, `result`                | Object storage operations (images, expired Sessions)                  |
| `ai_chat.session.expired`          | counter       | `{session}`      | `kept`, `result`                       | Sessions processed by retention, split by whether archived to storage |

### Attribute Values

| Attribute                   | Values                                                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent`                     | Agent id                                                                                                                                    |
| `model`                     | Model id. Omitted when the backend has no model id                                                                                          |
| `purpose`                   | `step` (one Step of a Run), `summary` (pre-Step summary), `title` (Session title)                                                           |
| `outcome`                   | Model calls: `ok`, `empty`, `failed`, `cancelled`, `timeout`. Rate limit: `acquired`, `cancelled`                                           |
| `type`                      | `input`, `output`                                                                                                                           |
| `part`                      | `total`, `system`, `context`, `tools`, `summary`, `history`, `images`. Recorded only when `purpose` is `step`                               |
| `provider`                  | Context provider id                                                                                                                         |
| `status` (context provider) | `ok`, `cut`, `empty`, `failed`, `timeout`, `left_out`                                                                                       |
| `tool`                      | Tool id, or `unknown` when the model called a nonexistent tool                                                                              |
| `status` (tool)             | `ok`, `error`, `timeout`, `denied`, `invalid`, `unknown`                                                                                    |
| `reason`                    | Present only when `status` is `denied`: `policy`, `run_limit`, `step_limit`, `hook`, `user`, `earlier_write_timed_out`                      |
| `status` (Run)              | `completed`, `failed`, `cancelled`, `expired`                                                                                               |
| `end_reason`                | `max_steps`, `max_tool_calls`, `timeout`, `not_started`, `shutdown`, `lease_expired`, `approval_timeout`. Omitted when no end reason exists |
| `result`                    | Notifications: `ok`, `failed`, `timeout`. Object storage and retention: `ok`, `failed`                                                      |
| `reason` (notification)     | `lease_expired`, `approval_timeout`, `shutdown`                                                                                             |
| `store`                     | `s3`                                                                                                                                        |
| `op`                        | `put`, `get`, `delete`, `copy`                                                                                                              |
| `kept`                      | `true`, `false`                                                                                                                             |

### Histogram Buckets

| Unit               | Bucket Boundaries                                                |
| ------------------ | ---------------------------------------------------------------- |
| `s`                | 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600 |
| `{token}`          | 1, 4, 16, 64, 256, 1024, 4096, 16384, 65536, 262144, 1048576     |
| `{step}`, `{call}` | 0, 1, 2, 4, 8, 16, 32, 64, 128                                   |

## Audit Events

- Every event has severity `medium`.
- Each event records start and outcome. On failure, the outcome records only the error class name.
- `actor` is the user's entity ref. For `mcp-tool-change`, `actor` is `system`.

| `eventId`              | When Written                                                                                 | Fields (`meta`)                                                                                                                                                         |
| ---------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run-start`            | User sends a message and starts a Run. If writing fails, the Run does not start              | `actor`, `sessionId`, `runId`                                                                                                                                           |
| `run-cancel`           | User requests stopping a Run. Event fails if the Run already ended                           | `actor`, `sessionId`, `runId`                                                                                                                                           |
| `run-approval-timeout` | A Run waiting approval ends after timeout. `actor` is the Session owner                      | `actor`, `sessionId`, `runId`                                                                                                                                           |
| `queued-message-send`  | Backend sends a queued message                                                               | `actor`, `sessionId`, `runId`, `queuedMessageId`                                                                                                                        |
| `tool-call-approve`    | User approves a tool call                                                                    | `actor`, `sessionId`, `runId`, `toolCallId`, `actionId`, `readOnly`                                                                                                     |
| `tool-call-deny`       | User denies a tool call                                                                      | Same as `tool-call-approve`                                                                                                                                             |
| `tool-call-invoke`     | Backend runs a non-read-only tool call. Read-only calls are not audited                      | Same as `tool-call-approve`                                                                                                                                             |
| `async-task-dispatch`  | Backend dispatches a long task                                                               | `actor`, `sessionId`, `runId`, `toolCallId`, `actionId`, `sourceId`, `taskId`, `requestedBy`, `approvedBy`, `approval`, `grantId`, `grantExpiresAt`, `grantFingerprint` |
| `mcp-tool-change`      | MCP tool definition differs from its pinned hash, lacks a pinned hash, or changes in-process | `actor`, `serverId`, `toolName`, `kind` (`changed`, `pin-mismatch`, `not-pinned`), `decision` (`blocked`, `accepted`), `hash`, `expected`                               |
| `session-share`        | Owner creates a share                                                                        | `actor`, `sessionId`, `shareId`, `subjectRef`, `mode`, `upToSeq`, `outputsUpToSeq`, `expiresAt`                                                                         |
| `session-share-update` | Owner updates a share                                                                        | Same as `session-share`                                                                                                                                                 |
| `session-share-revoke` | Owner revokes a share                                                                        | Same as `session-share`                                                                                                                                                 |
| `session-fork`         | User forks a Session or expired Session                                                      | `actor`, `sourceSessionId`, `sessionId`, `copiedItems`, `copiedAttachments`                                                                                             |
| `session-expire`       | Retention removes an expired Session. `actor` is the Session owner                           | `actor`, `sessionId`, `runs`, `items`, `queuedMessages`                                                                                                                 |
| `attachment-delete`    | Owner deletes an unused image                                                                | `actor`, `sessionId`, `attachmentId`                                                                                                                                    |

Code: `plugins/ai-chat-backend/src/application/ports/AuditLog.ts#AuditEvent`, `plugins/ai-chat-backend/src/application/AuditedToolGateway.ts#AuditedToolGateway`, `plugins/ai-chat-backend/src/application/auditFailure.ts#auditFailureReason`.

## Logs

Log fields contain only ids, numbers, and fixed strings. Error content is redacted before logging; see [Errors and Logs](reference/security.md#errors-and-logs).

### info

| Message                                                              | When Written                                          | Main Fields                                                                                                                                                                        |
| -------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Model call`                                                         | Every model call, including summaries and titles      | `sessionId`, `runId`, `agentId`, `modelId`, `purpose`, `step`, `durationMs`, `outcome`, `errorStatus`, `inputTokens`, `outputTokens`, `toolCallsRequested`, `context`, `providers` |
| `Tool call`                                                          | Every tool result                                     | `sessionId`, `runId`, `agentId`, `step`, `position`, `callId`, `toolId`, `readOnly`, `status`, `reason`, `durationMs`, `truncated`                                                 |
| `Run ended`                                                          | Run ends                                              | `sessionId`, `runId`, `agentId`, `status`, `endReason`, `stepsUsed`, `toolCallsUsed`, `elapsedSeconds`                                                                             |
| `AI chat uses the model <model> (<provider>)...`                     | On startup                                            | —                                                                                                                                                                                  |
| `AI chat toolsets: <id>, ...`                                        | On startup                                            | —                                                                                                                                                                                  |
| `AI chat extensions: ...`                                            | On startup, listing counts of Agents, runtimes, hooks | —                                                                                                                                                                                  |
| `AI chat deleted <n> session(s) past the retention of <d> day(s)...` | Retention schedule deleted expired Sessions           | —                                                                                                                                                                                  |
| `AI chat deleted <n> unused images`                                  | Image cleanup schedule deleted unused images          | —                                                                                                                                                                                  |
| `MCP server <id> tool <name> definition sha256:<hash>`               | First sight of an MCP tool when `toolHashes` is unset | —                                                                                                                                                                                  |
| `Listening for cancellations of runs`                                | PostgreSQL cancellation listener started              | —                                                                                                                                                                                  |

### warn

| Message                                                                                                                                                                                        | When Written                                                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `aiChat.policy sets <id> to allow, but the <action\|tool> <is not marked read-only\|is in an egress toolset\|is not marked read-only and is in an egress toolset>; it still asks for approval` | Tool policy sets `allow`, but the tool is non-read-only, in an `egress` toolset, or both. Logged once per tool                                  |
| `Marked <n> run(s) expired: lease or approval wait timed out`                                                                                                                                  | Schedule ended Runs whose lease expired or approval wait timed out                                                                              |
| `Could not record an approval-timeout audit event`                                                                                                                                             | Writing `run-approval-timeout` failed                                                                                                           |
| `Could not read the session of an expired run`                                                                                                                                                 | Session for a Run marked `expired` was not found                                                                                                |
| `Could not notify the activity of a session`                                                                                                                                                   | Session activity signal could not be published                                                                                                  |
| `Could not send an expired-run notification`                                                                                                                                                   | Backstage notification for a Run marked `expired` could not be sent                                                                             |
| `The expired-run notifications did not finish in <ms> ms at shutdown`                                                                                                                          | Expired-run notifications did not complete before shutdown timeout                                                                              |
| `Could not record the start of a run`                                                                                                                                                          | Run started, but writing the `run-start` outcome failed                                                                                         |
| `Could not announce the cancel of a run`                                                                                                                                                       | Cancel broadcast failed; cancel request is already saved                                                                                        |
| `Could not end an audit record`                                                                                                                                                                | Writing the `tool-call-invoke` outcome failed                                                                                                   |
| `Could not poll a run on another backend`                                                                                                                                                      | Polling a Run on another backend failed; stream fails after 3 consecutive errors                                                                |
| `Could not renew the lease of a run`                                                                                                                                                           | Renewing a Run lease failed                                                                                                                     |
| `Could not name the session`                                                                                                                                                                   | Model title generation failed                                                                                                                   |
| `A summary could not be made`                                                                                                                                                                  | Pre-Step summary failed                                                                                                                         |
| `A step did not stop after the run was aborted; the run is ended without it`                                                                                                                   | Step did not stop after Run cancellation                                                                                                        |
| `An onRunEnd hook did not finish in <ms> ms; the next one runs`                                                                                                                                | `onRunEnd` hook timed out                                                                                                                       |
| `An AI chat <name> hook failed`                                                                                                                                                                | A hook threw an error                                                                                                                           |
| `An AI chat context provider failed`                                                                                                                                                           | A context provider threw an error                                                                                                               |
| `AI chat could not read an entity that a message refers to`                                                                                                                                    | Reading an entity referenced in a message failed                                                                                                |
| `AI chat could not bind the session to the entity of the page`                                                                                                                                 | Binding the Session to the page's entity failed                                                                                                 |
| `Could not record a measurement of the AI chat`                                                                                                                                                | Recording a metric or log failed. Logged once                                                                                                   |
| `A tool gateway failed to list tools: <error>`                                                                                                                                                 | A tool gateway failed to list tools                                                                                                             |
| `Tool <id> is provided more than once; the first one is used`                                                                                                                                  | Two tool sources provide the same tool id                                                                                                       |
| `Failed to load skill <id>`                                                                                                                                                                    | Loading a Skill directory failed                                                                                                                |
| `The listener for cancellations of runs dropped`                                                                                                                                               | PostgreSQL cancellation listener dropped                                                                                                        |
| `Could not listen for cancellations of runs`                                                                                                                                                   | PostgreSQL cancellation listener could not start                                                                                                |
| `Could not close the listener for cancellations of runs`                                                                                                                                       | Cancellation listener failed to close at shutdown                                                                                               |
| `Could not delete the objects of deleted images; the next purge tries again`                                                                                                                   | Deleting objects for removed images failed                                                                                                      |
| `Could not delete the objects of some deleted images; the next purge tries again`                                                                                                              | Deleting objects for some removed images failed                                                                                                 |
| `Could not delete the objects of images not stored`                                                                                                                                            | Deleting objects for images that failed to store failed                                                                                         |
| `async task dispatch refused a credential`                                                                                                                                                     | Long task input contained credentials and was refused                                                                                           |
| `async task status was skipped`                                                                                                                                                                | Long task status was not refreshed. `reason`: `not-readable`, `not-allowed`, `timeout`, `credential`, error class name, or status action result |
| `async task sync was skipped`                                                                                                                                                                  | Syncing long tasks for a Session failed                                                                                                         |
| `async task update was not stored`                                                                                                                                                             | Saving a long task update failed                                                                                                                |
| `Could not record an async task dispatch`                                                                                                                                                      | Writing `async-task-dispatch` failed                                                                                                            |
| `MCP tools could not be listed: <error>`                                                                                                                                                       | Listing MCP tools failed                                                                                                                        |
| `MCP server <id> is not available: <error>`                                                                                                                                                    | An MCP server is unreachable                                                                                                                    |
| `MCP server <id> tool <name> <reason>; it is not offered` or `...; it is offered`                                                                                                              | MCP tool definition differed from its hash. Reasons appear below                                                                                |
| `MCP server <id>: the audit event for a tool change was not written`                                                                                                                           | Writing `mcp-tool-change` failed                                                                                                                |
| `MCP server <id>: credentials provider failed: <error>`                                                                                                                                        | MCP credentials provider failed                                                                                                                 |
| `MCP tool <id> is provided by more than one server; the first one is used`                                                                                                                     | Two MCP servers provide the same tool id                                                                                                        |
| `MCP server <id> did not accept Streamable HTTP; trying SSE`                                                                                                                                   | MCP server rejected Streamable HTTP; falling back to SSE                                                                                        |
| `MCP server <id> connection closed`                                                                                                                                                            | MCP connection closed                                                                                                                           |
| `MCP server <id> has a tool name that is not used`                                                                                                                                             | An MCP tool name violated naming rules and was skipped. Logged once per connection                                                              |
| `MCP server <id> has more tools than this backend reads`                                                                                                                                       | MCP tool pagination exceeded the backend page limit; only earlier pages are read                                                                |
| `MCP server <id>: ignored a header with a line break`                                                                                                                                          | An MCP header contained a line break and was skipped                                                                                            |
| `MCP server <id>: ignored an environment variable`                                                                                                                                             | A stdio environment variable from the credentials provider had an invalid name or NUL and was skipped                                           |
| `MCP server <id> <could not list tools\|call failed\|could not connect\|connection error>: <error>`                                                                                            | MCP connection or call failed                                                                                                                   |
| `External runtime cancel failed`                                                                                                                                                               | Cancelling an external runtime failed                                                                                                           |
| `A2A remote task cancellation failed`                                                                                                                                                          | Cancelling a remote A2A task failed                                                                                                             |
| `Dify task cancellation failed`                                                                                                                                                                | Cancelling a Dify task failed                                                                                                                   |

Log reasons for `mcp-tool-change`:

| `kind`         | Reason Text                                                       |
| -------------- | ----------------------------------------------------------------- |
| `not-pinned`   | `has no entry in toolHashes`                                      |
| `pin-mismatch` | `does not match its toolHashes entry`                             |
| `changed`      | `changed its description or input schema since it was first seen` |

### error

| Message                                       | When Written                                                     |
| --------------------------------------------- | ---------------------------------------------------------------- |
| `A run failed`                                | Run ended as failed                                              |
| `A run stopped with an error`                 | Run loop threw an error                                          |
| `Could not mark a run failed`                 | Failed Run status could not be written to the database           |
| `Could not end a run that did not stop`       | A Run that did not stop could not be ended                       |
| `Could not mark a run expired at shutdown`    | Run could not be marked `expired` at shutdown                    |
| `Could not tell the state of the queue`       | Reading the queue failed when a Run ended                        |
| `Could not name the session`                  | Title generation job threw an error                              |
| `The queue could not send its next message`   | Next queued message could not be sent                            |
| `A response stream failed after it started`   | Stream failed after starting. Client receives `The run stopped.` |
| `A listener for cancellations of runs failed` | PostgreSQL cancellation listener failed                          |
| `Could not delete an expired session`         | Expired Session past retention could not be deleted              |
| `External agent runtime is not registered`    | External runtime requested by an Agent is not installed          |
| `External agent runtime turn failed`          | One turn of an external runtime failed                           |
| `A2A runtime turn failed`                     | One turn of the A2A runtime failed                               |
| `A2A send-message action failed`              | A2A send-message action failed                                   |
| `A2A get-task action failed`                  | A2A get-task action failed                                       |
| `Workflow webhook runtime turn failed`        | One turn of the workflow webhook runtime failed                  |
| `Dify runtime turn failed`                    | One turn of the Dify runtime failed                              |
