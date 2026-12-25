# @kwkevinchan/ai-chat-harness

[![npm version](https://img.shields.io/npm/v/@kwkevinchan/ai-chat-harness.svg)](https://www.npmjs.com/package/@kwkevinchan/ai-chat-harness)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/LICENSE)

Core of the AI chat harness: the agent loop, the tool policy and the model
input. It has no dependency on Backstage, HTTP or a database, and it is tested
with a scripted model and an in-memory log.

> **Acknowledgement:** The design of this pure harness draws inspiration from several open-source agent projects, including [`openai/codex`](https://github.com/openai/codex), [`anomalyco/opencode`](https://github.com/anomalyco/opencode), [`aaif-goose/goose`](https://github.com/aaif-goose/goose), [`earendil-works/pi`](https://github.com/earendil-works/pi), [`OpenHands/software-agent-sdk`](https://github.com/OpenHands/software-agent-sdk), [`langchain-ai/langgraph`](https://github.com/langchain-ai/langgraph), [`danny-avila/LibreChat`](https://github.com/danny-avila/LibreChat), and [`Claude Agent SDK`](https://code.claude.com/docs/en/agent-sdk/overview). See [Acknowledgements and Design References](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/architecture.md#acknowledgements-and-design-references) for details.

The code has two circles, and the dependencies point inward:

| Folder            | Holds                                                 |
| ----------------- | ----------------------------------------------------- |
| `src/domain`      | Types and pure functions. No `async`, no I/O          |
| `src/application` | Use cases and the ports they need                     |
| `src/testing`     | The `/testing` entry point: fakes and in-memory ports |

`yarn lint` enforces this (see `.eslintrc.js` and `src/lintRules.test.ts`):
`domain` does not import `application`, neither imports `@backstage/*`,
`express` or `knex`, and the whole package never imports `@backstage/*`.
Neither circle can run code, reach the file system or open a network: no
import of `fs`, `child_process`, `vm`, `worker_threads`, `cluster`, `module`,
`net`, `http`, `https` or `dgram`, no `eval` or `new Function`, and no
`require`, `process`, `globalThis`, `global` or dynamic `import()` in the
source (test files may use the globals of the test runner).
The only way to act is a tool, behind the `ToolGateway` port.

Part of the unofficial
[AI chat for Backstage](https://github.com/kwkevinchan/backstage-plugin-ai-chat).

## Documentation

- [Architecture](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/architecture.md)
- [Code tour: run loop and harness](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/code-tour/02-run-loop.md)
- [Documentation index](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/README.md)
