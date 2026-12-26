English | [繁體中文](../zh-TW/extend/agent-runtime.md)

# Write an External AgentRuntime Module

- **Main interfaces**: `aiChatHarnessExtensionPoint`, `AgentRuntime` (`@kwkevinchan/backstage-plugin-ai-chat-node`)
- **Code location**: `plugins/ai-chat-node/src/agentRuntime.ts#AgentRuntime`, `plugins/ai-chat-backend/src/application/externalRuntime/ExternalRuntimeRunner.ts#ExternalRuntimeRunner`
- **Reference module**: `plugins/ai-chat-backend-module-example/src/module.ts#aiChatExampleModule`

This page writes a backend module that registers a new AgentRuntime. The example runtime is `helpdesk`. It sends each user message to the HTTP API of a helpdesk system, and puts the answer back into the Session.

## When to Use, When Not to Use

**When to use**

- Your organization has an Agent or a service with its own model and tools. None of the built-in `a2a`, `workflow-webhook` and `dify` runtimes fits its API.
- You want the Sessions to stay in Backstage. The AI Chat backend manages the Sessions, Runs, records, permissions, sharing and retention.

**When not to use**

- The other side implements the A2A protocol, is a webhook that accepts HTTP POST, or is a Dify App: use an existing module. See [11 — Connect External AgentRuntimes](../user-guide/11-external-runtimes.md).
- You only want another model: use a model provider. See [Connect a Model Provider That Is Not Built In](model-provider.md).
- You want Backstage actions, MCP tools, tool policies or approvals: an Agent with an external runtime cannot set `toolsets`, `skills`, `model` or `planning`. Use the built-in loop.
- You only want to hand out one long job: use a long task. See [Let an External Worker Verify the Grant and Report Progress](async-task-worker.md).

## Complete Example

The example has two files in a new backend module package. The `dependencies` of the package are only `@backstage/backend-plugin-api` and `@kwkevinchan/backstage-plugin-ai-chat-node`. To create the package, run `yarn new` in the repository root, select `backend-plugin-module`, and enter `ai-chat` as the plugin id.

`src/helpdeskRuntime.ts`:

```ts
import {
  safeExternalFetch,
  type AgentRuntime,
  type DnsLookupFn,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';

/** The id that `aiChat.agents.<id>.runtime` names. */
export const HELPDESK_RUNTIME_ID = 'helpdesk';

type HelpdeskOptions = {
  baseUrl: string;
  apiKey: string;
  allowHttp: boolean;
  allowPrivateNetwork: boolean;
};

function readOptions(
  raw: Readonly<Record<string, unknown>> | undefined,
): HelpdeskOptions {
  const baseUrl = raw?.baseUrl;
  const apiKey = raw?.apiKey;
  if (typeof baseUrl !== 'string' || baseUrl.trim() === '') {
    throw new Error('helpdesk runtimeOptions.baseUrl must be a URL');
  }
  if (typeof apiKey !== 'string' || apiKey === '') {
    throw new Error('helpdesk runtimeOptions.apiKey must be set');
  }
  return {
    baseUrl: baseUrl.replace(/\/+$/, ''),
    apiKey,
    allowHttp: raw?.allowHttp === true,
    allowPrivateNetwork: raw?.allowPrivateNetwork === true,
  };
}

/**
 * Sends each user message to a helpdesk service and gives its answer back.
 * The helpdesk keeps the conversation; the chat stores only its id.
 */
export function createHelpdeskRuntime(
  deps: { fetch?: typeof fetch; dnsLookup?: DnsLookupFn } = {},
): AgentRuntime {
  const baseFetch = deps.fetch ?? fetch;
  return {
    id: HELPDESK_RUNTIME_ID,
    capabilities: { images: false, insertMessage: false },
    async *runTurn(input) {
      const options = readOptions(input.options);
      const response = await safeExternalFetch(
        baseFetch,
        `${options.baseUrl}/v1/answers`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            conversationId: input.thread?.externalConversationId,
            user: input.context.userEntityRef,
            question: input.message.text,
            ...(input.isFirstTurn &&
              input.context.entitySummary !== undefined && {
                about: input.context.entitySummary,
              }),
          }),
          signal: input.signal,
        },
        {
          label: 'Helpdesk endpoint',
          authHeaders: { authorization: `Bearer ${options.apiKey}` },
          allowHttp: options.allowHttp,
          allowPrivateNetwork: options.allowPrivateNetwork,
          dnsLookup: deps.dnsLookup,
        },
      );
      if (!response.ok) {
        throw new Error(`Helpdesk endpoint answered ${response.status}`);
      }
      const body = (await response.json()) as {
        conversationId?: unknown;
        answer?: unknown;
      };
      if (typeof body.answer !== 'string') {
        throw new Error('Helpdesk endpoint sent no answer');
      }
      if (typeof body.conversationId === 'string') {
        yield {
          type: 'thread.state',
          externalConversationId: body.conversationId,
        };
      }
      yield { type: 'text.delta', text: body.answer };
    },
  };
}
```

`src/module.ts`:

```ts
import { createBackendModule } from '@backstage/backend-plugin-api';
import { aiChatHarnessExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { createHelpdeskRuntime } from './helpdeskRuntime';

/** Registers the external runtime `helpdesk`. */
export const aiChatHelpdeskModule = createBackendModule({
  pluginId: 'ai-chat',
  moduleId: 'helpdesk',
  register(env) {
    env.registerInit({
      deps: { harness: aiChatHarnessExtensionPoint },
      async init({ harness }) {
        harness.addAgentRuntime(createHelpdeskRuntime());
      },
    });
  },
});
```

In `src/index.ts`, export the module with `export { aiChatHelpdeskModule as default } from './module';`. In `packages/backend/src/index.ts`, add the module after the AI Chat backend:

```ts
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
backend.add(import('backstage-plugin-ai-chat-backend-module-helpdesk'));
```

The package name `backstage-plugin-ai-chat-backend-module-helpdesk` is an example. Use the name that `yarn new` gives.

In `app-config.yaml`, let one Agent use this runtime:

```yaml
aiChat:
  agents:
    default:
      runtime: helpdesk
      runtimeOptions:
        baseUrl: https://helpdesk.example.com
        apiKey: ${HELPDESK_API_KEY}
```

## Step-by-Step Explanation

### Registration

- Only modules with `pluginId: 'ai-chat'` can use `aiChatHarnessExtensionPoint`. The module declares it in `deps`, and `init` receives the registration object.
- `addAgentRuntime` checks the runtime when the backend starts. In each of these cases, the backend stops at startup:
  - The `id` does not match `^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$` (case-insensitive).
  - The `id` is `harness`. This name is the built-in loop.
  - Another module registered the same `id` already.
  - `runTurn` is not a function, or `cancel` is set but is not a function.
- An Agent in the configuration names the runtime `id` in `runtime`. If no module registers this `id`, the backend stops at startup.
- An Agent with `runtime` cannot set `toolsets`, `skills`, `model` or `planning`. If it sets them, the backend stops at startup.

### What `runTurn` Receives

The backend calls `runTurn` one time for each Run. The fields of `input`:

| Field                                                         | Content                                                                                                                    |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `sessionId`, `runId`, `agentId`                               | The ids of the Session, the Run and the Agent                                                                              |
| `message.text`                                                | The message that the user sent this time                                                                                   |
| `message.attachments`                                         | Image attachments. If `capabilities.images` is not `true`, the backend refuses a message with images before the Run starts |
| `isFirstTurn`                                                 | `true` when there is no earlier answer and no stored external conversation                                                 |
| `context.userEntityRef`                                       | The user who sent the message                                                                                              |
| `context.page`, `context.entitySummary`, `context.references` | The page, the entity summary and the references. The backend checked the permissions as the user already                   |
| `thread`                                                      | What an earlier Run stored with `thread.state`                                                                             |
| `options`                                                     | The `runtimeOptions` of the Agent, as they are                                                                             |
| `signal`                                                      | Aborts when the user stops the Run. Give it to `fetch`                                                                     |

`options` is `Readonly<Record<string, unknown>>`. The backend does not know its fields, so the runtime must check them. The example checks them in `readOptions`. If a field is wrong, `runTurn` throws, and that Run fails. The backend starts as usual.

### What `runTurn` Gives Back

`runTurn` is an async generator. The events that it yields:

| Event             | What the backend does                                                                                                                                      |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text.delta`      | Streams it to the screen. When the Run ends, all `text.delta` events become one Agent message                                                              |
| `reasoning.delta` | Streams it to the screen, and stores it as a reasoning record                                                                                              |
| `thread.state`    | Keeps the external conversation id, the task id, `awaitingInput` and `state`. Writes them to the database only when the Run ends successfully              |
| `tool.progress`   | Stores one tool call record. It is only for display: the backend does not run this tool and does not ask for approval                                      |
| `artifact`        | Hides sensitive fields, then stores it as a note                                                                                                           |
| `async.task`      | Stores a long task, and the Run stops reading the events after it. See [Let an External Worker Verify the Grant and Report Progress](async-task-worker.md) |

The external service of the example answers in one piece, so the example yields only one `text.delta`. A service that streams can yield many.

### Errors

- An error that `runTurn` throws does not go to the browser. The screen shows only `The external agent could not complete the request.`
- The backend log records only the name of the error, not its message. So the error message cannot be the only clue for troubleshooting. Put the response codes of the external service in your own log or metrics.

### Outgoing Connections

- Use `safeExternalFetch` to connect to the external service. It checks the URL before each request:
  - By default, it allows only `https:`. It allows `http:` only with `allowHttp: true`.
  - If the host name resolves to a private, loopback or reserved network range, it refuses the request. It allows this only with `allowPrivateNetwork: true`.
  - It follows at most 3 redirects (`maxRedirects`). It checks the URL again at each redirect.
- `authHeaders` go only to the same origin as the first URL. If a redirect goes to another origin, these headers are not sent.
- The example puts `allowHttp` and `allowPrivateNetwork` in `runtimeOptions`, with the default `false`. Turn them on only for local tests.

### Capabilities

- If `capabilities.images` is not `true`, messages with images are refused.
- If `capabilities.insertMessage` is not `true`, messages that the user inserts during a Run are refused.
- When the user stops the Run, `signal` aborts. If the runtime has a `cancel` function, the backend also calls it, so that the external service stops its work.

## How to Test

`runTurn` is a normal function. You can test it directly, without a backend. The example takes `fetch` and `dnsLookup` as parameters, so the test does not use the network:

```ts
import { createHelpdeskRuntime } from './helpdeskRuntime';

it('answers and keeps the conversation id', async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(
      JSON.stringify({ conversationId: 'conv-1', answer: 'Restart it.' }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as unknown as typeof fetch;
  const runtime = createHelpdeskRuntime({
    fetch: fakeFetch,
    dnsLookup: async () => [{ address: '93.184.215.14', family: 4 }],
  });
  const events = [];
  for await (const event of runtime.runTurn({
    sessionId: 's1',
    runId: 'r1',
    agentId: 'helpdesk',
    message: { text: 'My laptop does not boot' },
    isFirstTurn: true,
    context: { userEntityRef: 'user:default/alice' },
    options: {
      baseUrl: 'https://helpdesk.example.com',
      apiKey: 'test-key',
    },
    signal: new AbortController().signal,
  })) {
    events.push(event);
  }
  expect(events).toEqual([
    { type: 'thread.state', externalConversationId: 'conv-1' },
    { type: 'text.delta', text: 'Restart it.' },
  ]);
  expect(calls[0].url).toBe('https://helpdesk.example.com/v1/answers');
});
```

- `dnsLookup` returns a public address. If it returns a private or reserved address, `safeExternalFetch` refuses the request.
- Run it with `CI=true yarn test`.
- To test the registration, use `startTestBackend` from `@backstage/backend-test-utils`. Put the AI Chat backend and your module in `features`. Give an Agent in the configuration `runtime: helpdesk`. If the backend starts, the runtime is registered and its `id` is valid.

## Common Mistakes

| Situation                                                                                                | Cause and fix                                                                                                                             |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| The backend does not start, with the message `... .runtime: unknown runtime helpdesk`                    | The module is not in `packages/backend/src/index.ts`, or the `runtime` value is not the same as the `id`                                  |
| The backend does not start, with a message that starts with `agent runtime helpdesk`                     | The `id` is `harness`, is a duplicate of another module, does not match the id format, or `runTurn` is not a function                     |
| The backend does not start, with the message `... external runtime helpdesk cannot be combined with ...` | The Agent with `runtime` sets `toolsets`, `skills`, `model` or `planning`. Remove these fields                                            |
| Each Run fails, and the screen shows the generic error message                                           | `runtimeOptions` is wrong, or the external service returned an error. Log the response code in `runTurn`                                  |
| In a local test, the request is refused with a message about a blocked network address                   | The external service is on the local machine or on a private network. Set `allowPrivateNetwork: true` only in the test configuration      |
| The second message starts a new external conversation                                                    | The runtime does not yield `thread.state`, or the Run failed. `thread.state` is stored only when the Run ends successfully                |
| A credential is in the configuration file                                                                | Read it from an environment variable with `${HELPDESK_API_KEY}`. `runtimeOptions.apiKey` is a secret field and does not go to the browser |

## Related

- [11 — Connect External AgentRuntimes](../user-guide/11-external-runtimes.md)
- [Configuration reference: External AgentRuntime `runtimeOptions`](../reference/configuration.md#external-agentruntime-runtimeoptions)
- [Public Interfaces](../public-interfaces.md)
- [Glossary](../glossary.md)
