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

## Complete Configuration Example

The backend test suite (`plugins/ai-chat-backend/src/config.test.ts`) validates this YAML block directly against `readAiChatConfig` and `ConfigAgentCatalog`:

```yaml
# app-config.yaml
aiChat:
  llm:
    provider: openai-compatible # default; other names come from addModelProvider
    baseUrl: https://api.openai.com/v1 # any OpenAI-compatible server
    apiKey: ${AI_CHAT_API_KEY} # secret; leave it out for a server without a key
    model: gpt-4o-mini
    timeoutSeconds: 120 # per model answer; default 120
    images: false # global image-attachment switch & default model capability; default false
    parallelToolCalls: false # ask the server for parallel tool calls; default false
    requestsPerMinute: 60 # optional; calls per minute over all backends
    reportUsage: true # ask for the tokens of each answer (stream_options); default true
  models: # optional; more models that an agent names with `model`
    small:
      baseUrl: https://llm.example.com/v1
      apiKey: ${AI_CHAT_SMALL_API_KEY}
      model: some-small-model
  systemPrompt: | # optional, added to the built-in rules
    You help the platform team of example.com.
  toolsets: # groups of actions
    catalog:
      title: Catalog
      actions: ['catalog:*'] # * matches any characters
      exclude: ['catalog:unregister-*'] # optional; not part of the toolset
      default: true # on in a new session; default false
    temporal:
      actions: ['temporal:*']
      default: true
    web:
      actions: ['web:*']
      egress: true # sends data out of the organization: always asks
  policy: # by complete action ID: allow, ask or deny
    'catalog:get-entity': allow
    'temporal:terminate-workflow': deny
  agents: # optional; without this block the only agent is default
    default:
      title: Backstage Agent
      toolsets: [catalog]
    sre:
      title: SRE Agent
      systemPrompt: You help the on-call engineer of example.com. Write a plan first, and cite the source.
      toolsets: [catalog, temporal]
      # skills: [deploy-failure, rollback]
      model: default
      planning: required
  maxSteps: 10
  maxToolCallsPerRun: 30
  runTimeoutSeconds: 300
  maxToolCallsPerStep: 8
  readConcurrency: 4
  toolTimeoutSeconds: 60
  runsPerUser: 3
  concurrentRunsLimit: 10
  context:
    tokenBudget: 100000
    keepRecentSteps: 6
  maxToolOutputChars: 20000
  toolOutput:
    '*':
      redact: [password, token]
    'catalog:get-entity':
      maxOutputChars: 4000
  writesPerMinute: 20
  input:
    insert:
      maxPerRun: 5
    queue:
      maxMessages: 5
    images:
      maxPerMessage: 4
      maxBytes: 5242880
      maxBytesPerInput: 20971520
      maxPendingPerSession: 12
      tokensPerImage: 1600
  sharing:
    live:
      enabled: true
      defaultHours: 24
      maxHours: 72
  retention:
    days: 90
    expired:
      store: none
      s3:
        bucket: ai-chat-sessions
        prefix: expired/
  notifications:
    linkPath: /ai-chat
  attachments:
    store: database
    s3:
      bucket: ai-chat-images
      prefix: ai-chat/
      endpoint: https://minio.example.com
      region: us-east-1
      forcePathStyle: true

backend:
  actions:
    pluginSources:
      - catalog
      - temporal
```
