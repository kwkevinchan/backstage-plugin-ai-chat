English | [繁體中文](README.zh-TW.md)

# Backstage AI Chat

[![npm version](https://img.shields.io/npm/v/@kwkevinchan/backstage-plugin-ai-chat.svg)](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-ai-chat)
[![CI](https://github.com/kwkevinchan/backstage-plugin-ai-chat/actions/workflows/ci.yml/badge.svg)](https://github.com/kwkevinchan/backstage-plugin-ai-chat/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Backstage 1.56](https://img.shields.io/badge/Backstage-1.56-9BF0E1.svg)](https://backstage.io)

Backstage AI Chat adds an audited, permission-aware AI chat workspace to Backstage. It supports full-page chat, a floating side panel, an entity-page tab, MCP and Backstage toolsets, write-tool approvals, AsyncTask polling, and optional external `AgentRuntime` modules.

> **Acknowledgements:** This project draws design inspiration from [`drewswiredin/backstage-assistants`](https://github.com/drewswiredin/backstage-assistants) (Backstage integration patterns, floating side panel, page context, and pairing the Vercel AI SDK with `assistant-ui`), [`assistant-ui`](https://github.com/assistant-ui/assistant-ui) (unstyled chat UI primitives and external store adapter), and [`Vercel AI SDK`](https://github.com/vercel/ai) (UI message streaming protocol). Thanks to their authors and maintainers — see [Acknowledgements and Design References](docs/architecture.md#acknowledgements-and-design-references) for the full list of architectural references.

## Packages

Install the two packages marked **Required**. Install an optional module only when you use that external runtime. Shared packages come in as dependencies.

| Package                                                                                                                                        | Side               | Install  | What it does                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------ |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend`](plugins/ai-chat-backend/README.md)                                                           | Backend            | Required | Core backend plugin: OpenAPI routes, Knex storage, MCP.                                                                  |
| [`@kwkevinchan/backstage-plugin-ai-chat`](plugins/ai-chat/README.md)                                                                           | Frontend           | Required | Frontend UI: Chat page, floating panel, and entity tab.                                                                  |
| [`@kwkevinchan/backstage-plugin-ai-chat-common`](plugins/ai-chat-common/README.md)                                                             | Backend & frontend | Shared   | Shared HTTP types and Backstage permissions.                                                                             |
| [`@kwkevinchan/backstage-plugin-ai-chat-node`](plugins/ai-chat-node/README.md)                                                                 | Backend            | Shared   | Backend extension point, `AgentRuntime`, and SSRF helpers.                                                               |
| [`@kwkevinchan/backstage-plugin-ai-chat-react`](plugins/ai-chat-react/README.md)                                                               | Frontend           | Shared   | Frontend API client, hooks, and SSE stream helpers.                                                                      |
| [`@kwkevinchan/ai-chat-harness`](packages/ai-chat-harness/README.md)                                                                           | Backend            | Shared   | Pure TypeScript run loop, policy engine, and `ItemLog`.                                                                  |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`](plugins/ai-chat-backend-module-a2a/README.md)                                     | Backend            | Optional | Optional `a2a` external `AgentRuntime` module (`@a2a-js/sdk`).                                                           |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`](plugins/ai-chat-backend-module-workflow/README.md)                           | Backend            | Optional | Optional `workflow-webhook` external `AgentRuntime` module.                                                              |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`](plugins/ai-chat-backend-module-dify/README.md)                                   | Backend            | Optional | Optional `dify` external `AgentRuntime` module.                                                                          |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge`](plugins/ai-chat-backend-module-knowledge/README.md)                         | Backend            | Optional | Optional TechDocs and Catalog full-text knowledge retrieval module (Postgres).                                           |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory`](plugins/ai-chat-backend-module-memory/README.md)                               | Backend            | Optional | Optional per-user personal memory storage and extraction module (Postgres).                                              |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation`](plugins/ai-chat-backend-module-temporal-delegation/README.md)     | Backend            | Optional | Optional Temporal client that starts and updates delegation workflows. The backend does not depend on Temporal directly. |
| [`@kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider`](plugins/auth-backend-module-keycloak-bearer-provider/README.md) | Backend (auth)     | Optional | Optional Keycloak Bearer JWT proxy auth provider for Backstage user tokens.                                              |
| [`@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway`](plugins/backend-module-action-scope-gateway/README.md)                   | Backend (root)     | Optional | Root HTTP router scope gateway for Actions Invoke API (v1/v2) and MCP Actions.                                           |

## Install in your Backstage app

1. Add the backend plugin and register it in `packages/backend/src/index.ts`:

   ```bash
   yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend
   ```

   ```ts
   backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
   ```

2. Add the frontend plugin to `packages/app`:

   ```bash
   yarn --cwd packages/app add @kwkevinchan/backstage-plugin-ai-chat
   ```

3. Set `aiChat.llm` and `backend.actions.pluginSources` in `app-config.yaml`.

The full steps, with the frontend wiring for both frontend systems, are in [01 — Install and Connect a Model](docs/user-guide/01-install-and-connect.md).

## Try it in this repository

Run the example app with a fake model server. This flow needs no API key and no external network access. The steps are in [00 — Try Locally](docs/user-guide/00-try-locally.md).

## Documentation

- [Documentation Index](docs/README.md): documents by reader, with a suggested reading order.
- [Token exchange for long tasks](docs/reference/configuration.md#token-exchange-off-by-default) is off by default. Turn it on only when the orchestrator should receive an encrypted user ticket.
- [User Guide](docs/user-guide/README.md)
- [Reference](docs/reference/README.md)
- [Glossary](docs/glossary.md)
- [Public Interfaces](docs/public-interfaces.md)
- [Behavior Specification](docs/spec.md)
- [Architecture](docs/architecture.md)
- [Observability](docs/observability.md)
- [Code Tour](docs/code-tour/README.md)

## License

Apache-2.0. See [LICENSE](LICENSE).
