English | [繁體中文](../zh-TW/code-tour/01-map.md)

# 01 — Code Map

- **Covered paths**:
  - `packages/ai-chat-harness/src/`
  - `plugins/ai-chat-backend/src/`
  - `plugins/ai-chat/src/`
  - `plugins/ai-chat-node/src/`, `plugins/ai-chat-common/src/`, `plugins/ai-chat-react/src/`
  - `yarn.config.cjs`, `scripts/workspace-deps.cjs`
- **Reference commit**: `0cd9dd1`
- **Reading depth**: Core flow

## Question

Which packages does this repository have? How is each package layered? In which direction can dependencies go?

## Summary

This repository publishes 14 packages. The core (`ai-chat-harness`) is the Agent loop, and it depends on no `@backstage/*` package. The backend plugin connects the core to Backstage, the database and HTTP. The frontend plugin talks to the backend only over HTTP, and the types that both sides use are in `ai-chat-common`. The backend and the core use clean architecture layers: `domain/` is the inner circle, `application/` is the middle circle, and `adapters/` is the outer circle. Dependencies point only inward. `yarn constraints` and the lint rules stop imports in the other direction.

## Narrative

Compared with web MVC: the routes and controllers in `adapters/http/` are the controller layer, the use cases in `application/` are the service layer, and the `Knex*` classes in `adapters/persistence/` are the model layer. The difference is that the service layer does not use Knex directly. It knows only the interfaces in `application/ports/`. At startup, `createHost()` connects the implementations to these interfaces.

The core loop does not know that Backstage exists. It reads and writes items, calls the model and runs tools through ports. Thus a backend module can add Agents and AgentRuntimes without changes to the backend plugin. A backend module depends only on `ai-chat-node`, and `ai-chat-node` depends on the core.

The frontend also has four layers. A lint rule guards `domain/` and `application/`; only the convention keeps the other two: `domain/` holds pure functions, `application/` holds React hooks, `adapters/` wraps HTTP and assistant-ui, and `ui/` holds the components. Other frontend plugins depend only on `ai-chat-react`, and use it to open the chat panel.

## Diagram

![Packages and dependency directions](../images/code-tour-01-map.excalidraw.svg)

## Step-by-step

1. **The 14 published packages.**
   - **What**: the core `@kwkevinchan/ai-chat-harness`; the shared types `-common`; the extension point `-node`; the frontend `ai-chat`; `-react` for other frontend plugins; the backend `-backend`; the external AgentRuntime modules `-backend-module-a2a`, `-workflow`, and `-dify`; the knowledge and memory modules `-backend-module-knowledge` and `-backend-module-memory`; the Temporal delegation module `-backend-module-temporal-delegation`; the Keycloak bearer auth module `-auth-backend-module-keycloak-bearer-provider`; and the action scope gateway `-backend-module-action-scope-gateway`.
   - **Why**: Backstage does not let a frontend plugin import a backend plugin. What both sides need (API types, route paths, permissions) must be in a third package.
   - **Where**:
     - `plugins/ai-chat-common/src/paths.ts#chatPaths`
     - `plugins/ai-chat-common/src/permissions.ts#aiChatSessionReadPermission`
     - `scripts/check-docs.mjs#PUBLIC_PACKAGES`
2. **The two circles of the core: `domain/` and `application/`.**
   - **What**: `domain/` holds the types of the items and the pure rules, for example how the next action is decided and how the tool policy is calculated. `application/` holds the loop and the ports that it needs.
   - **Why**: The pure rules can be tested without a database. The loop touches the outside world only through ports, so any backend can continue the same Run.
   - **Where**:
     - `packages/ai-chat-harness/src/domain/nextAction.ts#decideNextAction`
     - `packages/ai-chat-harness/src/domain/policy.ts#decidePolicy`
     - `packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun`
     - `packages/ai-chat-harness/src/application/ports/ItemLog.ts#ItemLog`
3. **The three circles of the backend.**
   - **What**: `domain/` holds the pure rules of Sessions, Runs and shares. `application/` holds the use cases, `RunSupervisor` and the ports of the backend. `adapters/` holds the implementations for HTTP, Knex, Backstage services, MCP, S3 and the model.
   - **Why**: The use cases do not import `express`, `knex` or any `@backstage/*` package. A change of database or framework changes only `adapters/`.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/run/SendMessage.ts#SendMessage`
     - `plugins/ai-chat-backend/src/application/ports/RunRepository.ts#RunRepository`
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexRunRepository.ts#KnexRunRepository`
4. **Where the parts are connected.**
   - **What**: `createHost()` takes the implementations of all ports and builds the loop, `RunSupervisor` and each use case. At Backstage startup, `aiChatPlugin` reads the configuration, builds the adapters and calls `createHost()`.
   - **Why**: Only these two places know all the implementations. The integration tests use the same `createHost()` with fake adapters.
   - **Where**:
     - `plugins/ai-chat-backend/src/host.ts#createHost`
     - `plugins/ai-chat-backend/src/plugin.ts#aiChatPlugin`
5. **The extension point.**
   - **What**: `aiChatHarnessExtensionPoint` lets a backend module add Agents, Skills, hooks, context providers, model providers and AgentRuntimes.
   - **Why**: A module does not import the backend plugin. When the backend plugin changes its internal structure, the modules do not change.
   - **Where**:
     - `plugins/ai-chat-node/src/extensionPoint.ts#aiChatHarnessExtensionPoint`
     - `plugins/ai-chat-backend/src/adapters/backstage/AiChatHarnessRegistry.ts#AiChatHarnessRegistry`
6. **The four layers of the frontend.**
   - **What**: The components in `ui/` use the hooks in `application/`. The hooks use the HTTP client and the transport in `adapters/`. `domain/` turns items into the messages that the screen needs, and imports no other layer.
   - **Why**: assistant-ui appears only in `adapters/assistantUi/` and `ui/`. A change of that library has a limited effect.
   - **Where**:
     - `plugins/ai-chat/src/domain/itemsToMessages.ts#itemsToMessages`
     - `plugins/ai-chat/src/application/useSessionChat.ts#useSessionChat`
     - `plugins/ai-chat/src/adapters/AiChatTransport.ts#AiChatTransport`
     - `plugins/ai-chat/src/adapters/AiChatClient.ts#AiChatClient`
7. **The entry point for other plugins to open the chat.**
   - **What**: `ai-chat-react` provides `aiChatPanelApiRef` and `AiChatLauncher`. Other frontend plugins depend only on this package.
   - **Why**: Other plugins can open the chat from their own pages without a dependency on the full frontend plugin and assistant-ui.
   - **Where**:
     - `plugins/ai-chat-react/src/api.ts#aiChatPanelApiRef`
     - `plugins/ai-chat-react/src/ui/AiChatLauncher.tsx#AiChatLauncher`
8. **What checks the dependency directions.**
   - **What**: `yarn constraints` reads `yarn.config.cjs` and checks the dependencies between packages. Three `.eslintrc.js` files check the imports of `domain/` and `application/`.
   - **Why**: If the direction turns around, Backstage gets tied into the core. Rules written as checks do not depend on the memory of a reviewer.
   - **Where**:
     - `scripts/workspace-deps.cjs#workspaceDependencyError`
     - `packages/ai-chat-harness/.eslintrc.js`
     - `plugins/ai-chat-backend/.eslintrc.js`
     - `plugins/ai-chat/.eslintrc.js`

## Rules

| Rule                                                                                                             | Test that guards it                                          |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Frontend packages do not depend on backend packages or Node-only packages, and the other way round               | `scripts/workspace-deps.test.mjs`                            |
| The `domain/` of the core does not import `application/`; neither circle uses the file system, network or `eval` | `packages/ai-chat-harness/src/lintRules.test.ts`             |
| The backend `domain/` and `application/` do not import `@backstage/*`, `express` or `knex`                       | `plugins/ai-chat-backend/src/lintRules.test.ts`              |
| A backend module does not import the backend plugin or the core                                                  | `plugins/ai-chat-backend-module-example/src/imports.test.ts` |
| `ai-chat-react` depends only on `ai-chat-common`, not on assistant-ui                                            | `plugins/ai-chat-react/src/packageBoundary.test.ts`          |
| assistant-ui appears only in `adapters/assistantUi/` and `ui/`                                                   | `plugins/ai-chat/src/assistantUiImports.test.ts`             |
| The OpenAPI spec matches the routes one to one                                                                   | `plugins/ai-chat-backend/src/schema/openapi.test.ts`         |

## Related

- [Glossary](../glossary.md)
- [Package architecture](../architecture.md)
- [How one message runs](../how-it-works.md)
- [02 — The Loop of a Run](02-run-loop.md)
- [07 — External Runtime Modules](07-modules.md)
- [11 — Tests and CI](11-tests-and-ci.md)
