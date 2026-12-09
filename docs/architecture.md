English | [繁體中文](zh-TW/architecture.md)

# Architecture

Backstage AI Chat separates pure domain logic, Backstage backend integration, frontend state, and optional external `AgentRuntime` modules across nine public packages.

## Package Layer Map

![Package Architecture](images/package-map.excalidraw.svg)

## Layer Responsibilities

### Pure Harness (`packages/ai-chat-harness`)

- Runs the deterministic step loop without Backstage runtime dependencies:
  `packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun`
- Enforces write-tool approval rules before executing any non-read-only tool.
- Assembles budgeted model inputs from the session `ItemLog`.

### Shared Contracts (`plugins/ai-chat-common`, `plugins/ai-chat-node`)

- Defines HTTP DTOs and Backstage permissions (`plugins/ai-chat-common`).
- Exposes the backend extension point and `AgentRuntime` seam:
  `plugins/ai-chat-node/src/extensionPoint.ts#aiChatHarnessExtensionPoint`
- Provides shared SSRF validation and log redaction utilities:
  `plugins/ai-chat-node/src/safeExternalUrl.ts#isBlockedIpAddress`

### Core Backend (`plugins/ai-chat-backend`)

- Hosts Express routes bound 1:1 to shared DTOs and OpenAPI:
  `plugins/ai-chat-backend/src/adapters/http/requestSchemas.ts#REQUEST_BODY_CONTRACTS`
- Manages Knex/PostgreSQL persistence and fenced run leases:
  `plugins/ai-chat-backend/src/application/RunSupervisor.ts#RunSupervisor`
- Converges session sharing and message queueing into dedicated domain services:
  - `plugins/ai-chat-backend/src/application/usecases/ShareService.ts#ShareService`
  - `plugins/ai-chat-backend/src/application/usecases/QueueService.ts#QueueService`
- Handles SSE replay and cross-replica stream resume:
  `plugins/ai-chat-backend/src/application/usecases/FollowSession.ts#FollowSession`
- Connects remote MCP tool servers and polls long-running `AsyncTask` jobs.

### Frontend (`plugins/ai-chat-react`, `plugins/ai-chat`)

- Decomposes session chat state into focused internal hooks:
  - `plugins/ai-chat/src/application/useStreamReconnect.ts#useStreamReconnect`
  - `plugins/ai-chat/src/application/useCrossTabSync.ts#useCrossTabSync`
  - `plugins/ai-chat/src/application/useQueueActions.ts#useQueueActions`
- Renders streaming replies, write-tool approval cards, and `AsyncTask` status cards.
- Mounts three UI entry points: `AiChatPage`, `AiChatFloatingPanel`, and `EntityAiChatContent`.

### Optional External Runtime Modules (`module-a2a`, `module-workflow`, `module-dify`)

- Depend only on `plugins/ai-chat-node` (never on `plugins/ai-chat-backend` or `packages/ai-chat-harness`).
- Register external `AgentRuntime` implementations (`a2a`, `workflow-webhook`, `dify`) through `aiChatHarnessExtensionPoint`.

## Further Reading

- [Public Interfaces](public-interfaces.md)
- [Code Tour](code-tour/README.md)
