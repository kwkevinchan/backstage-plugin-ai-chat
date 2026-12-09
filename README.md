English | [繁體中文](README.zh-TW.md)

# Backstage AI Chat

Backstage AI Chat adds an audited, permission-aware AI chat workspace to Backstage. It supports full-page chat, a floating side panel, an entity-page tab, MCP and Backstage toolsets, write-tool approvals, AsyncTask polling, and optional external `AgentRuntime` modules.

## Packages

| Package                                                                                                              | Role                                                           |
| -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| [`@kwkevinchan/ai-chat-harness`](packages/ai-chat-harness/README.md)                                                 | Pure TypeScript run loop, policy engine, and `ItemLog`.        |
| [`@kwkevinchan/backstage-plugin-ai-chat-common`](plugins/ai-chat-common/README.md)                                   | Shared HTTP types and Backstage permissions.                   |
| [`@kwkevinchan/backstage-plugin-ai-chat-node`](plugins/ai-chat-node/README.md)                                       | Backend extension point, `AgentRuntime`, and SSRF helpers.     |
| [`@kwkevinchan/backstage-plugin-ai-chat-react`](plugins/ai-chat-react/README.md)                                     | Frontend API client, hooks, and SSE stream helpers.            |
| [`@kwkevinchan/backstage-plugin-ai-chat`](plugins/ai-chat/README.md)                                                 | Frontend UI: Chat page, floating panel, and entity tab.        |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend`](plugins/ai-chat-backend/README.md)                                 | Core backend plugin: OpenAPI routes, Knex storage, MCP.        |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`](plugins/ai-chat-backend-module-a2a/README.md)           | Optional `a2a` external `AgentRuntime` module (`@a2a-js/sdk`). |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`](plugins/ai-chat-backend-module-workflow/README.md) | Optional `workflow-webhook` external `AgentRuntime` module.    |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`](plugins/ai-chat-backend-module-dify/README.md)         | Optional `dify` external `AgentRuntime` module.                |

## Quick Start

1. Install dependencies with Yarn 4 (Node 22):

   ```bash
   corepack yarn install
   ```

2. Start the local fake LLM server in one terminal:

   ```bash
   corepack yarn start:fake-llm
   ```

3. Start the example Backstage app and backend in a second terminal:

   ```bash
   corepack yarn start
   ```

4. Open `http://localhost:3000/ai-chat` in your browser.

## Documentation

- [Documentation Index](docs/README.md)
- [Local Walkthrough](docs/walkthrough.md)
- [Glossary](docs/glossary.md)
- [User Guide](docs/user-guide/README.md)
- [Reference](docs/reference/README.md)
- [Public Interfaces](docs/public-interfaces.md)
- [Architecture](docs/architecture.md)
- [Observability](docs/observability.md)
- [Code Tour](docs/code-tour/README.md)

## License

Apache-2.0. See [LICENSE](LICENSE).
