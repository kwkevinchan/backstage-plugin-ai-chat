English | [繁體中文](zh-TW/architecture.md)

# Architecture

Backstage AI Chat separates pure domain logic, Backstage backend integration, frontend state, and optional external `AgentRuntime` modules across fourteen public packages.

## Package Layer Map

![Package Architecture](images/package-map.excalidraw.svg)

## Layer Responsibilities

- **Pure harness (`packages/ai-chat-harness`)**: Runs the deterministic step loop (`packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun`), enforces tool approval rules, and assembles budgeted model inputs without Backstage dependencies.
- **Shared contracts (`plugins/ai-chat-common`, `plugins/ai-chat-node`)**: Define HTTP DTOs, Backstage permissions, `plugins/ai-chat-node/src/extensionPoint.ts#aiChatHarnessExtensionPoint`, the `AgentRuntime` seam, and shared SSRF utilities (`plugins/ai-chat-node/src/safeExternalUrl.ts#isBlockedIpAddress`).
- **Core backend (`plugins/ai-chat-backend`)**: Hosts OpenAPI-validated Express routes bound to shared DTOs (`plugins/ai-chat-backend/src/adapters/http/requestSchemas.ts#REQUEST_BODY_CONTRACTS`), Knex/PostgreSQL persistence with fenced run leases (`plugins/ai-chat-backend/src/application/RunSupervisor.ts#RunSupervisor`), converged domain services (`plugins/ai-chat-backend/src/application/usecases/ShareService.ts#ShareService`, `plugins/ai-chat-backend/src/application/usecases/QueueService.ts#QueueService`), SSE resume (`plugins/ai-chat-backend/src/application/usecases/FollowSession.ts#FollowSession`), MCP client adapters, and `AsyncTask` polling.
- **Frontend (`plugins/ai-chat-react`, `plugins/ai-chat`)**: Decompose session chat state into focused hooks (`plugins/ai-chat/src/application/useStreamReconnect.ts#useStreamReconnect`, `plugins/ai-chat/src/application/useCrossTabSync.ts#useCrossTabSync`, `plugins/ai-chat/src/application/useQueueActions.ts#useQueueActions`), render approval and AsyncTask cards, and mount `AiChatPage`, `AiChatFloatingPanel`, and `EntityAiChatContent`.
- **Optional external runtime modules (`module-a2a`, `module-workflow`, `module-dify`)**: Depend only on `ai-chat-node` and register external runtimes through `aiChatHarnessExtensionPoint`.
- **Optional knowledge, memory, delegation, and gateway modules**: `module-knowledge` and `module-memory` add retrieval and personal memory. `module-temporal-delegation` connects delegation plans to Temporal. `auth-backend-module-keycloak-bearer-provider` exchanges a Keycloak access token for a Backstage user token. `backend-module-action-scope-gateway` checks OAuth scopes on Backstage actions and MCP actions.

## Further Reading

- [Public Interfaces](public-interfaces.md)
- [Code Tour](code-tour/README.md)
