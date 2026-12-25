# @kwkevinchan/backstage-plugin-ai-chat-backend

[![npm version](https://img.shields.io/npm/v/@kwkevinchan/backstage-plugin-ai-chat-backend.svg)](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-ai-chat-backend)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/LICENSE)

Backend plugin (`ai-chat`) of the unofficial
[AI chat for Backstage](https://github.com/kwkevinchan/backstage-plugin-ai-chat).
The model calls the actions of the Backstage actions registry as the signed-in
user, and the tools of the MCP servers you configure. An action or MCP tool
that is not read-only waits for the approval of the user. Sessions, runs, and
items are stored in the plugin's own database tables. The HTTP routes are under
`/api/ai-chat`.

> **Acknowledgement:** Draws design inspiration from [`drewswiredin/backstage-assistants`](https://github.com/drewswiredin/backstage-assistants) (Backstage integration approach and connection-independent execution model) and [`Vercel AI SDK`](https://github.com/vercel/ai) (streaming protocol).

## Install

```sh
yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend
```

```ts
// packages/backend/src/index.ts
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
```

## Configure

Set a model and the plugins whose actions the chat can offer in
`app-config.yaml`:

```yaml
aiChat:
  llm:
    baseUrl: https://api.openai.com/v1
    model: gpt-4o-mini
    apiKey: ${AI_CHAT_API_KEY}
backend:
  actions:
    pluginSources:
      - catalog
```

Do not add `/chat/completions` to `baseUrl`. Keep the API key in an
environment variable.

Install the [frontend plugin](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-ai-chat)
to show the chat.

## Optional backend modules

This package exports `aiChatSignalsModule` (live session updates over Backstage
Signals) and `aiChatNotificationsModule` (a notification when a run ends as
`expired`). Register each with `backend.add(...)` next to the plugin.
Other backend modules add agents, skills, model providers, and external
runtimes through
[`@kwkevinchan/backstage-plugin-ai-chat-node`](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-ai-chat-node).

## Documentation

- [Install and connect a model](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/user-guide/01-install-and-connect.md)
- [Connect MCP servers](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/user-guide/04-connect-mcp-servers.md)
- [Hand long tasks to Temporal or A2A](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/user-guide/10-async-tasks.md)
- [Database, retention, and multiple replicas](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/user-guide/12-storage-retention-and-replicas.md)
- [Notify about interrupted replies](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/user-guide/13-notifications.md)
- [Configuration reference](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/reference/configuration.md)
- [HTTP API reference](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/reference/http-api.md)
- [Security reference](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/reference/security.md)
- [Documentation index](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/README.md)
