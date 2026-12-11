# `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`

[![npm version](https://img.shields.io/npm/v/@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a.svg)](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/LICENSE)

Optional Backstage AI Chat backend module that registers the `a2a` external `AgentRuntime` using the official [`@a2a-js/sdk`](https://www.npmjs.com/package/@a2a-js/sdk).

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

## Async tasks

To keep the built-in harness tools and delegate long work to an A2A agent, declare allowlisted targets under `aiChat.a2a.targets` and set `preset: a2a` under `aiChat.asyncTasks`. The module provides the `a2a:send-message` and `a2a:get-task` actions for it. The configuration is in the guide below.

## Documentation

- [Connect external AgentRuntimes](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/user-guide/11-external-runtimes.md)
- [Hand long tasks to Temporal or A2A](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/user-guide/10-async-tasks.md)
- [Configuration reference](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/reference/configuration.md)
- [Security reference](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/reference/security.md)
- [Code tour: the A2A module](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/code-tour/06-module-a2a.md)
