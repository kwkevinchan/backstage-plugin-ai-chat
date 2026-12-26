English | [繁體中文](../zh-TW/extend/model-provider.md)

# Connect a Model Provider That Is Not Built In

- **Main interfaces**: `AiChatModelProviders`, `ModelProviderFactory` (`@kwkevinchan/backstage-plugin-ai-chat-node`)
- **Code location**: `plugins/ai-chat-node/src/modelProvider.ts#ModelProviderFactory`, `plugins/ai-chat-backend/src/adapters/backstage/AiChatHarnessRegistry.ts#addModelProvider`, `plugins/ai-chat-backend/src/wiring/models.ts#asLanguageModel`

The AI Chat backend ships with five built-in model providers: `openai-compatible` (default), `openai`, `anthropic`, `azure`, and `google`. This page writes a backend module that registers another model provider (such as Amazon Bedrock or a custom gateway). A model in the configuration names it in `provider`.

## When to Use, When Not to Use

**When to use**

- The model server is not covered by the built-in providers (`openai-compatible`, `openai`, `anthropic`, `azure`, `google`), and the Vercel AI SDK has a provider package for it. Example A uses `@ai-sdk/amazon-bedrock`.
- The model server has an OpenAI-compatible API, but each request must also carry a fixed header, or needs another setting that `openai-compatible` does not have. Example B uses `@ai-sdk/openai-compatible` with one header.

**When not to use**

- The model server is OpenAI, Anthropic, Azure OpenAI, Google Gemini, or any OpenAI-compatible server that needs only `baseUrl` and `apiKey`: use the built-in providers directly in `app-config.yaml`. See [01 — Install and Connect a Model](../user-guide/01-install-and-connect.md).
- The other side is a complete Agent with its own tools and conversations: use an external runtime. See [Write an External AgentRuntime Module](agent-runtime.md).
- The model has no AI SDK provider package: in a module, register a `ModelClient` with `addModelClient`. `plugins/ai-chat-backend-module-example/src/module.ts#aiChatExampleModule` has an example.

## Complete Example

### Example A: Amazon Bedrock

The `dependencies` of the package: `@backstage/backend-plugin-api`, `@kwkevinchan/backstage-plugin-ai-chat-node`, `@ai-sdk/amazon-bedrock` (4.x).

`src/module.ts`:

```ts
import { createBackendModule } from '@backstage/backend-plugin-api';
import { createAmazonBedrock } from '@ai-sdk/amazon-bedrock';
import { aiChatHarnessExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';

/** Registers the model provider `amazon-bedrock`. */
export const aiChatBedrockModule = createBackendModule({
  pluginId: 'ai-chat',
  moduleId: 'amazon-bedrock',
  register(env) {
    env.registerInit({
      deps: { harness: aiChatHarnessExtensionPoint },
      async init({ harness }) {
        harness.addModelProvider('amazon-bedrock', settings =>
          createAmazonBedrock({
            ...(settings.apiKey !== undefined && { apiKey: settings.apiKey }),
            ...(settings.baseUrl !== undefined && {
              baseURL: settings.baseUrl,
            }),
          }).languageModel(settings.model),
        );
      },
    });
  },
});
```

Configuration:

```yaml
aiChat:
  llm:
    provider: amazon-bedrock
    model: anthropic.claude-sonnet-4-5-20250929-v1:0
    apiKey: ${AWS_BEARER_TOKEN_BEDROCK}
```

The `model` value is an example. Use a model name from the documentation of the provider.

### Example B: A Gateway That Needs One More Header

The `dependencies` of the package: `@backstage/backend-plugin-api`, `@kwkevinchan/backstage-plugin-ai-chat-node`, `@ai-sdk/openai-compatible`.

`src/module.ts`:

```ts
import {
  coreServices,
  createBackendModule,
} from '@backstage/backend-plugin-api';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { aiChatHarnessExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';

/**
 * Registers the model provider `team-gateway`: an OpenAI-compatible gateway
 * that also needs the header `x-team`.
 */
export const aiChatTeamGatewayModule = createBackendModule({
  pluginId: 'ai-chat',
  moduleId: 'team-gateway',
  register(env) {
    env.registerInit({
      deps: {
        harness: aiChatHarnessExtensionPoint,
        config: coreServices.rootConfig,
      },
      async init({ harness, config }) {
        const team = config.getString('teamGateway.team');
        harness.addModelProvider('team-gateway', settings => {
          if (!settings.baseUrl) {
            throw new Error('team-gateway needs baseUrl');
          }
          return createOpenAICompatible({
            name: 'team-gateway',
            baseURL: settings.baseUrl,
            ...(settings.apiKey !== undefined && { apiKey: settings.apiKey }),
            headers: { 'x-team': team },
            includeUsage: settings.reportUsage !== false,
          }).chatModel(settings.model);
        });
      },
    });
  },
});
```

Configuration:

<!-- check-docs: skip-config -->

```yaml
teamGateway:
  team: platform
aiChat:
  llm:
    provider: team-gateway
    baseUrl: https://llm-gateway.example.com/v1
    model: team-model
    apiKey: ${LLM_GATEWAY_KEY}
```

`teamGateway.team` is a config key of the example module. It is not in the AI Chat config schema. Your module must declare it in the `config.d.ts` of its own package.

For both examples, add the module after the AI Chat backend in `packages/backend/src/index.ts`, the same as in [Write an External AgentRuntime Module](agent-runtime.md).

## Step-by-Step Explanation

### Registration

`addModelProvider(name, factory)` checks when the backend starts. In each of these cases, the backend stops at startup:

- The `name` does not match `^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$` (case-insensitive).
- The `name` is one of the built-in providers (`openai-compatible`, `openai`, `anthropic`, `azure`, `google`).
- Another module registered the same `name` already.
- `factory` is not a function.

### When the Factory Is Called

- When the backend starts, it calls the factory one time for each configured model: one time for `aiChat.llm`, and one time for each model in `aiChat.models`. It does not call it again for each Run.
- If a configured model uses a `provider` that is not registered, the backend stops at startup. The message is `model <id>: unknown provider <name>`.
- An error that the factory throws also stops the backend at startup. Example B throws when there is no `baseUrl`, so a configuration error shows at startup.
- `baseUrl` is required in config parsing for `openai-compatible` and by the built-in `azure` factory. For other providers, `baseUrl` is optional, and the factory decides how to use it.

### What the Factory Receives

`settings` is `ModelProviderSettings`:

| Field               | Source                                                         |
| ------------------- | -------------------------------------------------------------- |
| `model`             | `model` of the model configuration                             |
| `apiKey`            | `apiKey` of the model configuration. `undefined` when not set  |
| `baseUrl`           | `baseUrl` of the model configuration, without the trailing `/` |
| `reportUsage`       | `reportUsage` of the model configuration                       |
| `parallelToolCalls` | `parallelToolCalls` of the model configuration                 |

`timeoutSeconds`, `images` and `requestsPerMinute` do not go to the factory. The backend handles these three fields itself, for all providers.

### What the Factory Returns

- The factory must return an AI SDK language model, for example the return value of `createAmazonBedrock(...).languageModel(...)` or `createOpenAICompatible(...).chatModel(...)`.
- The backend checks that the return value has a `doStream` function. If not, the backend stops at startup. The message is `model provider <name> must return an AI SDK language model`.
- The version of the provider package must be compatible with the `ai` package of the backend. The backend uses `ai` 7 and `@ai-sdk/openai-compatible` 3. They implement the language model specification `v4`. `@ai-sdk/amazon-bedrock` 4.x in Example A also implements `v4`.

### Security

- The backend does not check the `baseUrl` of a model against private network ranges. The administrator is responsible for configuring trusted endpoints.
- `apiKey` is a secret field and does not go to the browser. Read it from an environment variable.
- In Example B, the header value comes from the configuration. Do not write credentials in the code.

### Finish of a stream

The built-in clients (`openai-compatible`, `openai`, `azure`, `google`, and `anthropic`) read the provider's finish reason and emit one `finish` chunk: `stop`, `length`, `content_filter`, `tool_calls`, or `other`. `requestId` on that chunk is the `x-request-id` response header, when the server sent one.

A stream that closes before the provider reports a finish fails the Run. The stored end reason is `model_interrupted`. This includes the built-in OpenAI, Azure, Google, and Anthropic clients, and `openai-compatible`. A custom `ModelClient` that never emits a `finish` chunk is unchanged: a missing finish is not a failure and not a cut-off answer.

An answer the provider cuts off with `length` or `content-filter` is kept when it has text. The Run completes with `output_limit` or `content_filter`. Tool calls in that answer are written and then closed as invalid. They are not run.

When a call of a custom `ModelClient` fails, throw an error. To record why, put one value of `ModelFailureReason` in the `reason` property of the error, for example `rate_limited`. The Run then stores `model_rate_limited`, and the page shows the fixed sentence for that reason. With any other error, the stored end reason is `error`. The message of the error does not go to the browser.

## How to Test

Use `startTestBackend` from `@backstage/backend-test-utils`. Put the AI Chat backend and your module in `features`. Set `aiChat.llm.provider` to the name of your provider, and set `baseUrl` to a test HTTP server. Then:

1. Create a Session with `POST /api/ai-chat/sessions`.
2. Send a message with `POST /api/ai-chat/sessions/<session id>/runs`.
3. Check the request that the test server received. For Example B, check that the header `x-team` is `platform`, `authorization` is `Bearer <apiKey>`, and the `model` in the body is the configured `model`.
4. Check that the response stream has the text that the test server answered.

Also test the failure case: configure a `provider` that is not registered, and make sure that `startTestBackend` fails with a message that has `unknown provider`.

## Common Mistakes

| Situation                                                                                               | Cause and fix                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| The backend does not start, with the message `model default: unknown provider amazon-bedrock`           | The module is not in `packages/backend/src/index.ts`, or the `provider` value is not the same as the registered name                                |
| The backend does not start, with the message `... must return an AI SDK language model`                 | The factory returned the provider object, not a model. Call `.languageModel(settings.model)` or `.chatModel(settings.model)`                        |
| The backend does not start, with the message `model provider <name> is a built-in provider` / `default` | Use a name that is not one of the five built-in providers (`openai-compatible`, `openai`, `anthropic`, `azure`, `google`)                           |
| The type check fails, or the first model call fails                                                     | The version of the provider package is not compatible with the `ai` package of the backend. Select a version that implements the specification `v4` |
| The answers have no token usage                                                                         | The provider does not report usage, or the factory does not follow `reportUsage`. Example B gives it as `includeUsage`                              |
| A credential is in the configuration file                                                               | Read it from an environment variable, for example `${AWS_BEARER_TOKEN_BEDROCK}`                                                                     |

## Related

- [01 — Install and Connect a Model](../user-guide/01-install-and-connect.md)
- [Configuration reference: Models](../reference/configuration.md#models)
- [Public Interfaces](../public-interfaces.md)
- [Glossary](../glossary.md)
