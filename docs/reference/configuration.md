English | [繁體中文](../zh-TW/reference/configuration.md)

# Configuration Reference

All backend configuration lives under the `aiChat` key in `app-config.yaml` and is validated against `plugins/ai-chat-backend/config.d.ts`.

## Top-Level `aiChat` Keys

| Key                          | Required | Purpose                                                                                             |
| ---------------------------- | -------- | --------------------------------------------------------------------------------------------------- |
| `aiChat.llm`                 | Yes      | Primary LLM provider (`openai`, `anthropic`, or custom provider), API key, base URL, and model.     |
| `aiChat.models`              | No       | Named model profiles with per-model token budgets, rate limits, and optional reasoning settings.    |
| `aiChat.maxSteps`            | No       | Maximum model-tool iterations per `Run`.                                                            |
| `aiChat.maxToolCallsPerRun`  | No       | Maximum total tool invocations per `Run`.                                                           |
| `aiChat.maxToolCallsPerStep` | No       | Maximum parallel tool invocations in one step.                                                      |
| `aiChat.readConcurrency`     | No       | Maximum parallel read-only tool executions in one step.                                             |
| `aiChat.toolTimeoutSeconds`  | No       | Per-tool execution timeout in seconds.                                                              |
| `aiChat.runsPerUser`         | No       | Maximum concurrent active runs per Backstage user.                                                  |
| `aiChat.concurrentRunsLimit` | No       | Maximum concurrent active runs per backend replica. Excess runs return HTTP 503 with `Retry-After`. |
| `aiChat.runTimeoutSeconds`   | No       | Maximum wall-clock duration for one `Run` before cancellation.                                      |
| `aiChat.context`             | No       | Context window budget, recent-step retention, and context provider toggles.                         |
| `aiChat.input`               | No       | Composer limits, message queue depth, and attachment upload limits.                                 |
| `aiChat.systemPrompt`        | No       | Default system prompt applied when an agent does not override it.                                   |
| `aiChat.toolsets`            | No       | Built-in and Backstage Action toolset enablement and exposure rules.                                |
| `aiChat.policy`              | No       | Tool approval policy (`allow`, `ask`, `deny`) by default or per tool ID.                            |
| `aiChat.mcp`                 | No       | Global MCP client timeouts, retry limits, and schema drift auditing.                                |
| `aiChat.mcpServers`          | No       | Map of remote MCP servers (`streamable-http` or `sse`) and authentication headers.                  |
| `aiChat.sharing`             | No       | Session sharing enablement, maximum recipients, and tool-output sharing defaults.                   |
| `aiChat.agents`              | No       | Named agent definitions, system prompts, toolsets, and optional `runtime` / `runtimeConfig`.        |
| `aiChat.maxToolOutputChars`  | No       | Hard character cap applied to each persisted `tool_result` payload.                                 |
| `aiChat.toolOutput`          | No       | PII and secret redaction rules applied before persisting or sending `tool_result` items.            |
| `aiChat.writesPerMinute`     | No       | Per-user sliding-window limit on write-tool approvals and write operations.                         |
| `aiChat.retention`           | No       | Session TTL, expired snapshot retention window, and cleanup schedule.                               |
| `aiChat.notifications`       | No       | Backstage Notifications integration for completed runs and pending approvals.                       |
| `aiChat.skills`              | No       | Local directories or catalogs supplying Markdown skill bundles.                                     |
| `aiChat.attachments`         | No       | Attachment storage backend (`database` or `s3`), bucket settings, and size caps.                    |
| `aiChat.asyncTasks`          | No       | Long-running task presets (such as `temporal`), custom tool mappings, and polling intervals.        |

## Security Constraints

- Do not set `allowPrivateAddresses: true` in production on MCP servers or external `AgentRuntime` endpoints. Allowing private addresses bypasses SSRF protection.
- Keep `aiChat.llm.apiKey` and external runtime tokens in environment variables (`${...}`), never in committed YAML files.
