English | [繁體中文](zh-TW/observability.md)

# Observability

Backstage AI Chat emits OpenTelemetry metrics, Backstage Auditor events, and credential-redacted structured logs.

## OpenTelemetry Metrics

All metrics are verified in `plugins/ai-chat-backend/src/integration/observability.test.ts`:

| Metric Name                        | Attributes                             | Meaning                                         |
| ---------------------------------- | -------------------------------------- | ----------------------------------------------- |
| `ai_chat.model.duration`           | `agent`, `model`, `purpose`, `outcome` | Model call latency.                             |
| `ai_chat.model.tokens`             | `agent`, `model`, `purpose`, `type`    | Prompt, completion, and cached token counts.    |
| `ai_chat.model.rate_limit.wait`    | `model`, `outcome`                     | Time spent waiting on per-model rate limiters.  |
| `ai_chat.context.tokens`           | `agent`, `part`                        | Estimated tokens per assembled context section. |
| `ai_chat.context_provider.results` | `agent`, `provider`, `status`          | Context provider success and failure counts.    |
| `ai_chat.tool.calls`               | `agent`, `tool`, `status`, `reason`    | Tool invocation counts and denial reasons.      |
| `ai_chat.tool.duration`            | `agent`, `tool`, `status`              | Individual tool execution latency.              |
| `ai_chat.run.duration`             | `agent`, `status`, `end_reason`        | End-to-end `Run` duration.                      |
| `ai_chat.run.steps`                | `agent`, `status`                      | Steps executed per `Run`.                       |
| `ai_chat.run.tool_calls`           | `agent`, `status`                      | Tool calls executed per `Run`.                  |
| `ai_chat.run.active`               | _(none)_                               | Up-down counter of currently active runs.       |
| `ai_chat.run.refused`              | _(none)_                               | Runs rejected due to `concurrentRunsLimit`.     |
| `ai_chat.notification.sent`        | `result`, `reason`                     | Backstage Notification delivery outcomes.       |
| `ai_chat.storage.operations`       | `store`, `op`, `result`                | Database or S3 attachment storage operations.   |
| `ai_chat.session.expired`          | `kept`, `result`                       | Expired sessions purged or snapshotted.         |

## Backstage Auditor Events

| `eventId`              | Trigger                                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `run-start`            | A user starts a `Run` (success or failure).                                                                               |
| `run-cancel`           | A user or operator cancels an active `Run`.                                                                               |
| `queued-message-send`  | The backend dispatches a queued user message.                                                                             |
| `tool-call-approve`    | A user records `allow` or `deny` for a write tool.                                                                        |
| `tool-call-invoke`     | `plugins/ai-chat-backend/src/application/AuditedToolGateway.ts#AuditedToolGateway` invokes a tool.                        |
| `async-task-dispatch`  | `plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts#AsyncTaskToolGateway` dispatches an `AsyncTask`. |
| `mcp-tool-change`      | Remote MCP tool schema changes between calls.                                                                             |
| `session-share`        | Owner creates a session share grant.                                                                                      |
| `session-share-update` | Owner updates share bounds.                                                                                               |
| `session-share-revoke` | Owner revokes a share grant.                                                                                              |
| `session-fork`         | Caller forks a live or expired session.                                                                                   |
| `session-expire`       | Retention job expires a session.                                                                                          |
| `attachment-delete`    | Owner deletes an attachment.                                                                                              |

## Structured Logging Boundary

- URLs logged by external runtimes and MCP adapters pass through `plugins/ai-chat-node/src/safeExternalUrl.ts#urlForLog` to strip credentials and query strings.
- Error logs pass through `plugins/ai-chat-node/src/safeExternalUrl.ts#sanitizeErrorForLog` so bearer tokens and upstream secrets never enter log aggregators.
