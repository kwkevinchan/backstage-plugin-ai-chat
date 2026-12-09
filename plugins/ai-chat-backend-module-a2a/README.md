# `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`

Optional Backstage AI Chat backend module that registers the `a2a` external [`AgentRuntime`](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/plugins/ai-chat-node/README.md) using the official [`@a2a-js/sdk`](https://www.npmjs.com/package/@a2a-js/sdk).

It connects Backstage AI Chat to external agents implementing the [Agent2Agent (A2A) Protocol](https://a2a-protocol.org/) (both v0.3 `/.well-known/agent-card.json` / `message/stream` and v1.0 `SendStreamingMessage` / `A2A-Version: 1.0`), including multi-turn `input-required` continuation, best-effort task cancellation, and SSRF protection.

## Installation

Add the package to your Backstage backend:

```bash
yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a
```

Register the module in `packages/backend/src/index.ts`:

```ts
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a'));
```

## Configuration

Configure an agent with `runtime: a2a` in `app-config.yaml`:

```yaml
aiChat:
  agents:
    deploy-assistant:
      title: Deploy Assistant
      description: Delegates deployment questions to an external A2A agent.
      runtime: a2a
      runtimeOptions:
        agentCardUrl: https://agent.example.com
        # Optional: override card path (defaults to /.well-known/agent-card.json)
        # agentCardPath: /custom/agent-card.json
        # Optional: cache TTL in seconds (default: 300)
        cardCacheTtlSeconds: 300
        # Optional: static authentication injected from environment variables
        auth:
          type: bearer
          token: ${A2A_AGENT_TOKEN}
          # Or API key header:
          # type: apiKey
          # headerName: X-API-Key
          # apiKey: ${A2A_AGENT_API_KEY}
```

### Security Notes

- **User identity**: Backstage user Bearer tokens are never forwarded to external agents. The signed-in user's `userEntityRef` is passed in A2A `metadata.backstageUserRef`.
- **SSRF protection**: Both `agentCardUrl` and every interface URL returned inside the Agent Card are validated before any request is made. Plain `http://`, embedded credentials, `localhost`, `.local`/`.internal`, cloud metadata IPs (`169.254.169.254`), and private RFC 1918 / IPv6 ranges are blocked by default (including after DNS resolution and HTTP redirects).
- **Local development**: Only set `allowHttp: true` or `allowPrivateNetwork: true` in `runtimeOptions` for controlled local development or testing environments.

## AsyncTask Dispatch & Status Actions (`preset: a2a`)

When you want the built-in Backstage AI Chat harness to keep its local Catalog / TechDocs / MCP tools and approval flow while delegating long-running tasks to external A2A agents, configure allowlisted targets under `aiChat.a2a.targets` and enable `preset: a2a` under `aiChat.asyncTasks`:

```yaml
aiChat:
  a2a:
    targets:
      deploy-bot:
        agentCardUrl: https://agent.example.com
        detailUrlTemplate: https://agent.example.com/tasks/{taskId}
        auth:
          type: bearer
          token: ${A2A_AGENT_TOKEN}
  asyncTasks:
    a2a-agents:
      preset: a2a
      # When registered under pluginId 'ai-chat', Backstage prefixes action ids with 'ai-chat:':
      dispatchActions: ['ai-chat:a2a:send-message']
      statusAction: 'ai-chat:a2a:get-task'
```

- **`a2a:send-message`** (`readOnly: false`): dispatches with `returnImmediately: true` to a preconfigured `target` id only (arbitrary URLs from the LLM are rejected) and returns `{ target, taskId, contextId, status, summary, detailUrl, artifacts }`.
- **`a2a:get-task`** (`readOnly: true`): polls A2A `GetTask` and returns normalized status (`submitted` / `working` / `input-required` / `completed` / `failed` / `canceled`), `summary`, `error`, `inputRequired`, `artifacts`, and `detailUrl`.
