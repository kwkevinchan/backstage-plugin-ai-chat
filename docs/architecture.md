English | [繁體中文](zh-TW/architecture.md)

# Architecture

Backstage AI Chat separates pure domain logic, Backstage backend integration, frontend state, and optional external `AgentRuntime` modules across nine public packages.

## Package Layer Map

![Package Architecture](images/package-map.excalidraw.svg)

## Layer Responsibilities

- **Pure harness (`packages/ai-chat-harness`)**: Runs the deterministic step loop (`packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun`), enforces tool approval rules, and assembles budgeted model inputs without Backstage dependencies.
- **Shared contracts (`plugins/ai-chat-common`, `plugins/ai-chat-node`)**: Define HTTP DTOs, Backstage permissions, `plugins/ai-chat-node/src/extensionPoint.ts#aiChatHarnessExtensionPoint`, the `AgentRuntime` seam, and shared SSRF utilities (`plugins/ai-chat-node/src/safeExternalUrl.ts#isBlockedIpAddress`).
- **Core backend (`plugins/ai-chat-backend`)**: Hosts OpenAPI-validated Express routes, Knex/PostgreSQL persistence with fenced run leases (`plugins/ai-chat-backend/src/application/RunSupervisor.ts#RunSupervisor`), SSE resume (`plugins/ai-chat-backend/src/application/usecases/FollowSession.ts#FollowSession`), MCP client adapters, and `AsyncTask` polling.
- **Frontend (`plugins/ai-chat-react`, `plugins/ai-chat`)**: Manage SSE reconnection, composer queues, approval cards, AsyncTask status cards, and mount `AiChatPage`, `AiChatFloatingPanel`, and `EntityAiChatContent`.
- **Optional external runtime modules (`module-a2a`, `module-workflow`, `module-dify`)**: Depend only on `ai-chat-node` and register external runtimes through `aiChatHarnessExtensionPoint`.

## Further Reading

- [Public Interfaces](public-interfaces.md)
- [Code Tour](code-tour/README.md)
