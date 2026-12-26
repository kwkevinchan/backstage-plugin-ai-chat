# @kwkevinchan/backstage-plugin-ai-chat-node

[![npm version](https://img.shields.io/npm/v/@kwkevinchan/backstage-plugin-ai-chat-node.svg)](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-ai-chat-node)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/LICENSE)

Extension point for backend modules of the unofficial
[AI chat for Backstage](https://github.com/kwkevinchan/backstage-plugin-ai-chat).
A module depends on this package, not on the backend plugin or the harness.

## Install

```sh
yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-node
```

## Register an agent and a skill

```ts
import { createBackendModule } from '@backstage/backend-plugin-api';
import { aiChatHarnessExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';

export default createBackendModule({
  pluginId: 'ai-chat',
  moduleId: 'example',
  register(env) {
    env.registerInit({
      deps: { harness: aiChatHarnessExtensionPoint },
      async init({ harness }) {
        harness.addAgent({
          id: 'guide',
          systemPrompt: 'You help people find documentation on example.com.',
          skills: ['getting-started'],
        });
        harness.addSkill({
          id: 'getting-started',
          description: 'Walks new readers through docs on example.com.',
          load: async () => 'Start with the docs index on example.com.',
        });
      },
    });
  },
});
```

An id that the configuration or another module already defines stops the
backend.

## What the extension point offers

- `addAgent`, `addSkill`: agents and skills that the model loads on demand. A
  non-empty `systemPrompt` on a registered agent replaces the built-in system
  prompt in full (the built-in rules are not prepended).
- `addSkillProvider`: a dynamic source of skills.
- `addHook`: `beforeModelCall`, `beforeToolCall`, `afterToolCall`, `onRunEnd`.
  A hook that throws fails closed.
- `addModelProvider`, `addModelClient`: another model provider or a model
  client.
- `addEmbeddingProvider`: another embedding provider for `aiChat.embedding` and
  `aiChat.embeddings.<id>`.
- `setModelFetch`: optional custom `fetch` used for LLM, embedding, and OAuth
  2.0 token requests.
- `addAgentRuntime`: an external agent or workflow runtime. The host still
  enforces permissions, limits, auditing, and redaction.
- `addContextProvider`: extra text for the model context before each call.

A second extension point, `aiChatRunItemsExtensionPoint`, is read-only.
`getRunItemsReader()` gives a reader with `readRunItems({ runId, userRef })`. It
returns the Session Items that the run wrote, in the order of `seq`, or
`undefined` when the run does not exist or its session belongs to another user
(the two cases look the same). A module uses it to see what a run said, for
example from an `onRunEnd` hook, instead of reading the tables of the chat. The
reader never writes. Modules start before the plugin opens its database, so
keep the reader from the module init and use it later: a call made before the
database is ready waits for it.

A third extension point, `aiChatModelsExtensionPoint`, gives backend modules
runtime access to the LLMs and embedding clients managed by `ai-chat-backend`
(including built-in providers, custom providers, OAuth 2.0 `client_credentials`,
and custom `fetch`). Keep the lazy handle returned by `getModelsHandle()` during
module init and invoke `generateText(...)` or `getEmbeddingClient(id?)` at
runtime; calls made before the plugin finishes startup wait for it.

## Documentation

- [Add a model provider](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/extend/model-provider.md)
- [Write an AgentRuntime](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/extend/agent-runtime.md)
- [Connect external AgentRuntimes](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/user-guide/11-external-runtimes.md)
- [Public interfaces](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/public-interfaces.md)
- [Documentation index](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/README.md)
