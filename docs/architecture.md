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

## Acknowledgements and Design References

Backstage AI Chat is an independent implementation that draws architectural and design inspiration from the following open-source projects and SDKs. Thanks to their authors and maintainers:

| Project                    | Repository / Reference                                                                                                                     | Design Concepts Adopted                                                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backstage-assistants`     | [drewswiredin/backstage-assistants](https://github.com/drewswiredin/backstage-assistants)                                                  | Backstage plugin integration patterns, floating side panel, page context, and pairing Vercel AI SDK with `assistant-ui`                                                                              |
| `assistant-ui`             | [assistant-ui/assistant-ui](https://github.com/assistant-ui/assistant-ui)                                                                  | Unstyled chat UI primitives, `useExternalStoreRuntime`, queue/list/attachment adapter interfaces, and `MarkdownTextPrimitive` with `remark-gfm`                                                      |
| `Vercel AI SDK`            | [vercel/ai](https://github.com/vercel/ai)                                                                                                  | UI message streaming protocol                                                                                                                                                                        |
| `Codex`                    | [openai/codex](https://github.com/openai/codex)                                                                                            | Three-tier data model (session, run, item) and treating approvals as first-class inputs alongside messages                                                                                           |
| `opencode`                 | [anomalyco/opencode](https://github.com/anomalyco/opencode)                                                                                | Sequential item numbering and replay, keeping transient stream deltas unpersisted, reconstructing history from the log on each step, and recording non-read-only tool start markers before execution |
| `Goose`                    | [aaif-goose/goose](https://github.com/aaif-goose/goose)                                                                                    | Deriving the next step deterministically from persisted state on every turn                                                                                                                          |
| `Pi`                       | [earendil-works/pi](https://github.com/earendil-works/pi)                                                                                  | Keeping the run loop core small and injecting context through pluggable providers                                                                                                                    |
| `OpenHands`                | [OpenHands/software-agent-sdk](https://github.com/OpenHands/software-agent-sdk)                                                            | Resuming runs after approval by scanning for approved tool calls that still lack results, protected by run leases                                                                                    |
| `LangGraph` / `deepagents` | [langchain-ai/langgraph](https://github.com/langchain-ai/langgraph), [langchain-ai/deepagents](https://github.com/langchain-ai/deepagents) | Modeling runs as first-class database resources                                                                                                                                                      |
| `LibreChat` / `agents`     | [danny-avila/LibreChat](https://github.com/danny-avila/LibreChat), [LibreChat-AI/agents](https://github.com/LibreChat-AI/agents)           | Separating the host application from the loop core and continuing generation independently of client connections                                                                                     |
| `Claude Agent SDK`         | [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview)                                                                     | Permission evaluation ordering (hooks, policy rules, approval) and running read-only tool calls in parallel                                                                                          |

## Further Reading

- [Public Interfaces](public-interfaces.md)
- [Code Tour](code-tour/README.md)
