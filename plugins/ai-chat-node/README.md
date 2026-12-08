# @kwkevinchan/backstage-plugin-ai-chat-node

Extension point for backend modules of the unofficial
[AI chat for Backstage](https://github.com/kwkevinchan/backstage-plugin-ai-chat).

A module depends on this package, and not on the backend plugin or the
harness. It receives `aiChatHarnessExtensionPoint` and can call `addAgent`
to register an agent (a system prompt, toolsets, skills, a model, limits and
`planning: required`, which gives the agent only `update_plan` in the first
step of a run; `limits` are recorded on the agent and are not applied yet) and
`addSkill` to register a skill whose full
instructions are loaded lazily when the model calls `load_skill`.

An id that the configuration also defines, or that another module already
registered, stops the backend. The system prompt of an extension agent is
wrapped with the same built-in rules as a configured agent.

`addHook` registers a lifecycle hook: `beforeModelCall`, `beforeToolCall`,
`afterToolCall` or `onRunEnd`. `beforeToolCall` can deny a call or make it
wait for an approval, and never lets a call run that the policy asks an
approval for. A hook that throws fails closed. `onRunEnd` gets the stored
status of a run once it ended, and the user ref without credentials.

`addModelProvider(name, factory)` registers a named factory used when
`aiChat.llm.provider` or `aiChat.models.<id>.provider` is that name. The
factory receives `{ model, apiKey, baseUrl, reportUsage,
parallelToolCalls }` and returns a Vercel AI SDK language model
(`streamText({ model })`). The return value is typed as `unknown` so this
package does not depend on `@ai-sdk/provider`. The built-in name
`openai-compatible` is registered by the backend plugin; a module cannot
reuse it. Other providers (Anthropic, OpenAI, Gemini, Bedrock, Azure OpenAI)
are attached this way so the main package does not pull every cloud SDK.

```ts
import { createAnthropic } from '@ai-sdk/anthropic';
import { aiChatHarnessExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';

// in registerInit:
harness.addModelProvider('anthropic', settings =>
  createAnthropic({ apiKey: settings.apiKey }).languageModel(settings.model),
);
```

```yaml
aiChat:
  llm:
    provider: anthropic
    model: ${ANTHROPIC_MODEL}
    apiKey: ${ANTHROPIC_API_KEY}
    baseUrl: https://api.anthropic.com # still required by the config shape
```

`addModelClient(id, client)` adds a model, which an agent names with `model`.
The client declares what the model can do in `capabilities`
(`parallelToolCalls`, `images`); the loop gives images only to a model that
reads them. The images of a message carry no bytes: `opts.readImage(image)`
of `stream` returns `{ mediaType, bytes }` from the attachments of the
session, or `undefined` for an image that was deleted. It only adds a model:
an id of the configuration (`default`, or a key of `aiChat.models`) or of
another module stops the backend. The rate limit of `requestsPerMinute`
applies to the models of the configuration only.

`addAgentRuntime(runtime)` registers an external agent or workflow runtime used
when `aiChat.agents.<id>.runtime` matches `runtime.id`. The built-in id
`harness` cannot be overridden. The runtime implements `runTurn(input)` yielding
`ExternalRuntimeEvent` items (`text.delta`, `reasoning.delta`, `tool.progress`,
`artifact`, `thread.state`, or `async.task` handoff) and an optional best-effort
`cancel(input)` hook. The host still enforces permissions, concurrency limits,
rate limits, auditing, PostgreSQL `ItemLog` persistence, `toolOutput` redaction,
and safe error boundaries.

`addContextProvider` registers a context provider: before every model call,
`provide(ctx)` returns text for the context of that step, or `undefined`. The
model gets the text as untrusted data, not as instructions, after the text of
the built-in providers `user`, `entity` and `plan`, in the order the modules
registered theirs. Each text is cut to 8000 characters, and all of them
together to 16000. The loop waits at most 5 seconds for a provider; when it
throws or does not answer in time, the model is told that this context is not
available and the run goes on. `ctx.sessionEntityRef` is the entity the
session is bound to. A repeated id, or one of the built-in ids, stops the
backend.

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
        harness.addContextProvider({
          id: 'docs-site',
          provide: async () =>
            'The documentation is at https://example.com/docs.',
        });
      },
    });
  },
});
```

`plugins/ai-chat-backend-module-example` in this repository is a private
example of that module, to copy from. Agents can also be written in
`aiChat.agents`; see the
[README of the repository](https://github.com/kwkevinchan/backstage-plugin-ai-chat#readme).
