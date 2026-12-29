English | [繁體中文](zh-TW/architecture.md)

# Architecture

Backstage AI Chat is fourteen public packages. The packages with real rules inside use the same few layers: `domain`, `application`, and `adapters`, connected by plain functions at startup. Dependencies point inward only. For what the software does, read the [Behavior Specification](spec.md).

## Packages

![The public packages and their dependencies](images/package-map.excalidraw.svg)

- The frontend and the backend share only types, paths, and permissions (`ai-chat-common`). They talk over HTTP and SSE.
- A backend module depends on `ai-chat-node`, not on the backend plugin or the harness.
- `ai-chat-harness` depends on no Backstage package.
- Another frontend plugin depends on `ai-chat-react`, not on `ai-chat`.
- `yarn constraints` checks these directions.

## Layers

![The layers and the direction of the dependencies](images/architecture-layers.excalidraw.svg)

| Layer         | Holds                                                                          | May depend on                   |
| ------------- | ------------------------------------------------------------------------------ | ------------------------------- |
| `domain`      | Types and pure rules. No I/O                                                   | `domain`                        |
| `application` | Use cases, the ports that they need, and (in the frontend) hooks               | `domain`, `application`         |
| `adapters`    | HTTP, database, Backstage services, models, MCP, object storage, assistant-ui  | `application`, `domain`         |
| Assembly      | Reads the configuration, creates the adapters, and gives them to the use cases | Every layer of the same package |

Compared with web MVC: `adapters/http` is the controller layer, `application` is the service layer, and `adapters/persistence` is the model layer. The difference is that a use case knows only a port, not Knex or Express.

Rules for all packages with layers:

- One file has one responsibility. A state machine that shares its state stays in one file, even when it is long.
- A rule or a constant has one home. Other files import it from there.
- A new interface needs a real boundary: a port to the outside, or a contract that another package implements. There is no container, no command bus, and no layer of mappers.
- Public exports go through the `index.ts` (and `alpha.tsx`) of the package. Files can move behind them.

ESLint (`import/no-restricted-paths`) checks the direction for `domain` and `application`. Both the harness and the backend also forbid framework (`@backstage/*`, `express`, `knex`) and `fetch` in these two folders. For Node.js built-in modules, the backend forbids all of them in both `domain` and `application`, while the harness forbids all of them in `domain` and forbids execution, file-system, and network modules (`fs`, `child_process`, `vm`, `worker_threads`, `cluster`, `module`, `net`, `http`, `https`, `dgram`) in `application`.

## Main flow

![From a sent message to the end of the answer, with an approval](images/architecture-message-flow.excalidraw.svg)

1. The route identifies the user and gives the request to the use case.
2. The use case checks the owner, reserves a slot, prepares the content, creates the Run, and stores the message.
3. The supervisor runs the loop of the harness in the background. The HTTP response is one reader of its events.
4. Each round reads the records and decides the next action: call the model, run tools, wait for approval, or end.
5. A call that needs approval ends the round. The Run releases its lease and its slot. The decision of the owner starts the loop again, on any backend.
6. When the Run ends, the backend decides about the queue, tells the readers, and names the Session when it has no title.

[How One Message Runs](how-it-works.md) describes each step in detail.

## Folders by package

### `packages/ai-chat-harness`

The loop of the Agent, without Backstage and without I/O.

| Folder                         | Responsibility                                                                                       |
| ------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `src/domain/`                  | Records, the next action, the tool policy, plans, and errors                                         |
| `src/domain/modelInput/`       | Records to model messages: segments, page text, tool results, references, trimming, and fixed text   |
| `src/application/`             | `AdvanceRun`, the events, and the ids of the built-in tools                                          |
| `src/application/ports/`       | What the loop needs from outside: log, model, tools, clock, and extensions                           |
| `src/application/steps/`       | One Step: which tools are offered, the model stream, the classification of calls, and running a call |
| `src/application/toolLoading/` | `load_tools`, the tool directory, and the tools that are revealed                                    |
| `src/testing/`                 | The public test doubles and the contract test of the log                                             |

### `plugins/ai-chat-backend`

| Folder or file                     | Responsibility                                                                                                             |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `src/plugin.ts`                    | Registers the plugin and the extension points, and calls the wiring in order                                               |
| `src/host.ts`                      | `createHost()`: connects the ports, the loop, and the use cases. Tests use it with fake adapters                           |
| `src/wiring/`                      | Plain functions that build models, tools, delegation, schedules, and use cases                                             |
| `src/config/`                      | Reads and checks `aiChat.*`. One file for each section                                                                     |
| `src/domain/`                      | Pure rules of Sessions, Runs, queue, shares, toolsets, and pages. `delegation/` and `errors/` are folders                  |
| `src/application/ports/`           | The interfaces to the database, Backstage, and other services                                                              |
| `src/application/run/`             | The supervisor, starting and continuing a Run, following it, and the approval                                              |
| `src/application/delegation/`      | Draft, authorize, start, sync, and operate a delegation                                                                    |
| `src/application/externalRuntime/` | A Run of an external `AgentRuntime`                                                                                        |
| `src/application/asyncTasks/`      | Start, read, and sign in again for a long task                                                                             |
| `src/application/<feature>/`       | `session`, `queue`, `share`, `attachments`, `page`, and `models`                                                           |
| `src/adapters/http/`               | `routes/`, `schemas/`, `controllers/`, `presenters/`, the SSE writer, and the mapping of errors                            |
| `src/adapters/persistence/`        | The Knex implementations and the shared steps of transactions. The migrations are in `migrations/` of the package          |
| `src/adapters/<service>/`          | `backstage`, `model`, `mcp`, `tools`, `skills`, `asyncTasks`, `tokenExchange`, `delegation`, `objectStorage`, and `system` |
| `src/schema/openapi.yaml`          | The HTTP contract                                                                                                          |

`adapters/http` and `adapters/persistence` do not import each other. `adapters/` may import configuration types and helpers (such as `isMcpToolOffered`) from `config/`; `config/` does not import `adapters/`.

### `plugins/ai-chat`

| Folder or file                   | Responsibility                                                                                                    |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `src/plugin.ts`, `src/alpha.tsx` | The entry points of the legacy and the new frontend system                                                        |
| `src/api/`                       | The public API contract of the plugin. It is the port of the frontend                                             |
| `src/ui/`                        | Components. They connect hooks and draw; they hold no rules                                                       |
| `src/application/`               | Hooks and stores: the chat of a Session, queue, delegations, shares, settings, drafts, memories, and page context |
| `src/domain/`                    | Pure functions: records to messages, the state of a Session, and the text of tool calls                           |
| `src/adapters/`                  | The HTTP client, the stream transport, the page snapshot from the DOM, and the diagram layout                     |
| `src/adapters/assistantUi/`      | The connection to assistant-ui. Only this folder and `ui/` import that library                                    |

In the frontend, `application` may import `src/api/` and `src/routes.ts`, and both `domain` and `application` may import `src/translation.ts`. There is one exception to the direction: the hook of the chat creates the stream transport itself.

### Contracts

| Package                  | Responsibility                                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `plugins/ai-chat-common` | HTTP and stream types by topic (`src/types/`), route paths, permissions, page matching, long task snapshot and grant      |
| `plugins/ai-chat-node`   | The extension points, the `AgentRuntime` and provider contracts, provider authentication, and the checks of external URLs |
| `plugins/ai-chat-react`  | The panel API, the page hook, the types of result views and reference sources, and the long task card                     |

### Optional modules

| Package                                                | Structure                                                                                                                                 |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `plugins/ai-chat-backend-module-memory`                | Layers. `domain`: retention, trust, organizing. `application`: extraction, preview, injection. `adapters`: database, model, HTTP, actions |
| `plugins/ai-chat-backend-module-knowledge`             | Layers. `domain`: chunks, ranking, drafts. `application`: the sync. `adapters`: database, embedding, actions                              |
| `plugins/ai-chat-backend-module-a2a`                   | Flat files: the runtime, the actions, and one shared client                                                                               |
| `plugins/ai-chat-backend-module-dify`, `-workflow`     | Flat files: one runtime and its configuration                                                                                             |
| `plugins/ai-chat-backend-module-temporal-delegation`   | Flat files: the Temporal client of delegation                                                                                             |
| `plugins/auth-backend-module-keycloak-bearer-provider` | Exchanges a Keycloak access token for a Backstage user token                                                                              |
| `plugins/backend-module-action-scope-gateway`          | Checks OAuth scopes on Backstage actions and MCP actions                                                                                  |

A small package stays flat. It gets layers only when it has rules that are worth testing without the outside world.

## Where a change goes

| Change                                   | Start in                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------- |
| A rule that needs no I/O                 | `domain` of the package                                                   |
| A new action of the user                 | A use case in `application`, then a route in `adapters/http`              |
| A new database or service                | A class in `adapters` that implements the existing port                   |
| A new configuration key                  | `src/config/`, `config.d.ts`, and the configuration reference             |
| A new model provider or external runtime | A backend module that uses `ai-chat-node`, not the backend plugin         |
| A new screen state                       | `domain` for the calculation, `application` for the hook, `ui` to draw it |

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

- [Behavior Specification](spec.md)
- [Public Interfaces](public-interfaces.md)
- [Code Tour](code-tour/README.md)
