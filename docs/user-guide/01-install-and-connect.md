English | [繁體中文](../zh-TW/user-guide/01-install-and-connect.md)

# 01 — Install and Connect a Model

## Goal

Install the AI Chat backend and frontend plugins in your Backstage app, connect a model server, and send your first message.

**When to use**

- You want users in your Backstage app to chat and let the model call Backstage actions.
- Your model server uses OpenAI, Anthropic, Azure OpenAI, Google Gemini, or any OpenAI-compatible Chat Completions API.

**When not to use**

- You only want to see how AI Chat works: read [00 — Try Locally](00-try-locally.md) with no changes to your app.
- Your model server is not one of the five built-in providers (`openai-compatible`, `openai`, `anthropic`, `azure`, `google`). To use another provider (such as Amazon Bedrock or a custom gateway), register it in a backend module with `addModelProvider` (see [Connect a Model Provider That Is Not Built In](../extend/model-provider.md)).
- You want an external platform to run the full Run (A2A, Dify, and similar): finish this guide first, then read [11 — Connect External AgentRuntimes](11-external-runtimes.md).

## Prerequisites

- Backstage 1.56. The example app in this repository uses Backstage 1.56.2 (`backstage.json`).
- Node.js 22 or 24.
- The backend has the auth plugin (so users can sign in) and the catalog backend plugin installed. AI Chat calls actions with the user's identity and reads entities through the catalog.
- A model server URL (when required by the provider), a model name, and an API key if required.
- For the full list of config keys, see the [Configuration Reference](../reference/configuration.md). For terms, see the [Glossary](../glossary.md).

## Steps

1. Install the backend plugin in the backend package:

   ```sh
   yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend
   ```

2. Register the backend plugin in `packages/backend/src/index.ts`:

   ```ts
   backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
   ```

   The plugin id is `ai-chat`, so its HTTP routes live at `/api/ai-chat`.

3. Configure the model in `app-config.yaml`:

   ```yaml
   aiChat:
     llm:
       baseUrl: https://api.openai.com/v1
       model: gpt-4o-mini
       apiKey: ${AI_CHAT_API_KEY}
   ```

   - If you omit `provider`, it defaults to `openai-compatible` (requires `baseUrl` without `/chat/completions`).
   - Native built-in providers work out of the box with no extra backend module: set `provider` to `openai`, `anthropic`, `google`, or `azure` (`azure` requires `baseUrl` set to the Azure OpenAI `/openai` endpoint and uses `model` as the deployment name).
   - Do not hardcode the API key in the config file. Use an environment variable substitution, or omit `apiKey` to use the provider SDK's default environment variable (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `AZURE_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`).
   - To use OAuth 2.0 client credentials instead of a static key, omit `apiKey` and set `auth`. The two cannot both be set. `auth.refreshSkewSeconds` defaults to 60. The same `auth` block is available on `aiChat.models.<id>` and on a managed embedding.

   ```yaml
   aiChat:
     llm:
       baseUrl: https://api.openai.com/v1
       model: gpt-4o-mini
       auth:
         type: oauth2-client-credentials
         tokenUrl: https://idp.example.com/oauth/token
         clientId: ai-chat
         clientSecret: ${AI_CHAT_CLIENT_SECRET}
   ```

   - Set `reasoning: true` on a model that accepts a reasoning effort of `low`, `medium`, or `high`. The default is false. The chat page then shows **Reasoning effort**, and the backend accepts `reasoningEffort` for that model.
   - Set `contextWindow` to the model's context size in tokens. The chat page uses it for the context gauge of that model. When it is omitted, the gauge uses `aiChat.context.tokenBudget`.

   ```yaml
   aiChat:
     llm:
       baseUrl: https://api.openai.com/v1
       model: gpt-4o-mini
       apiKey: ${AI_CHAT_API_KEY}
       reasoning: true
       contextWindow: 128000
   ```

4. Expose actions to AI Chat. List the backend plugins that provide actions in `app-config.yaml`:

   ```yaml
   backend:
     actions:
       pluginSources:
         - catalog
   ```

   Without `backend.actions.pluginSources`, the Backstage actions service lists no actions and the model has no tools. To add more action sources, see [03 — Add Backstage Actions as Toolsets](03-add-backstage-actions.md).

5. Install the frontend plugin in the frontend package:

   ```sh
   yarn --cwd packages/app add @kwkevinchan/backstage-plugin-ai-chat
   ```

6. Add the frontend plugin in `packages/app/src/App.tsx`. Choose the option that matches your frontend system:

   **New Frontend System**: add the plugin to `features`. The page lives at `/ai-chat`, and the plugin adds a sidebar link and mounts the floating panel at the app root.

   ```ts
   import { createApp } from '@backstage/frontend-defaults';
   import aiChatPlugin from '@kwkevinchan/backstage-plugin-ai-chat/alpha';

   export default createApp({
     features: [aiChatPlugin],
   });
   ```

   **Legacy Frontend System**: register the plugin, add the `/ai-chat` route, and place `AiChatPanel` outside the routes so the panel stays open across page navigation.

   ```tsx
   import { Route } from 'react-router-dom';
   import { createApp } from '@backstage/app-defaults';
   import { AppRouter, FlatRoutes } from '@backstage/core-app-api';
   import {
     AiChatPage,
     AiChatPanel,
     aiChatPlugin,
   } from '@kwkevinchan/backstage-plugin-ai-chat';
   import { Root } from './components/Root';

   const app = createApp({
     plugins: [aiChatPlugin],
   });

   const routes = (
     <FlatRoutes>
       <Route path="/ai-chat" element={<AiChatPage />} />
     </FlatRoutes>
   );

   export default app.createRoot(
     <AppRouter>
       <AiChatPanel />
       <Root>{routes}</Root>
     </AppRouter>,
   );
   ```

   `Root` is your app's sidebar component. Add a `SidebarItem` inside it that links to `ai-chat`.

7. Restart the backend and frontend. The backend logs a line with your configured model:

   ```text
   AI chat uses the model gpt-4o-mini (openai-compatible) at https://api.openai.com/v1
   ```

8. (Optional) Add a second model. Keys under `aiChat.models` are model ids and take the same fields as `llm`. The id `default` is reserved for `llm` and cannot be used here:

   ```yaml
   aiChat:
     models:
       small:
         baseUrl: https://api.openai.com/v1
         model: gpt-4o-mini
         apiKey: ${AI_CHAT_API_KEY}
   ```

   An Agent selects it with `model: small`. See [02 — Configure Agents](02-configure-agents.md).

9. Sign in to Backstage, open `/ai-chat`, type a question in the message box, and press Enter.

## Result

- The backend serves Session, Run, approval, and stream routes under `/api/ai-chat`. On the first start, the backend creates its database tables automatically.
- The frontend serves `/ai-chat`. Each Session has its own URL `/ai-chat/<session id>`.
- Model replies stream word by word.
- By default, only the `default` toolset exists and includes all actions. Read-only actions run immediately; all other actions require the user to select **Allow**.
- Backstage Signals is optional: without `@backstage/plugin-signals` and `@backstage/plugin-signals-backend`, the chat page and floating panel start cleanly and fall back to polling for session activity updates. Add `aiChatSignalsModule` together with the Backstage Signals plugins only if you want live push updates.
- A single model call waits at most `llm.timeoutSeconds` (default 120 seconds).
- When `llm.requestsPerMinute` is unset, there is no per-minute rate limit.

`aiChat.llm` keys used in this guide:

| Key                           | Default             | Description                                                                                    |
| ----------------------------- | ------------------- | ---------------------------------------------------------------------------------------------- |
| `llm.baseUrl`                 | None                | Required for `openai-compatible` and `azure`; optional for `openai`, `anthropic`, and `google` |
| `llm.model`                   | None (required)     | Model name (or Azure deployment name for `azure`) sent with each request                       |
| `llm.apiKey`                  | None                | API key (falls back to SDK env var for built-in native providers). Secret field                |
| `llm.provider`                | `openai-compatible` | Built-in: `openai-compatible`, `openai`, `anthropic`, `azure`, `google`; others via module     |
| `llm.timeoutSeconds`          | 120                 | Seconds to wait for one model answer                                                           |
| `llm.requestsPerMinute`       | Unlimited           | Maximum calls per minute to this model across all backends sharing the DB                      |
| `llm.auth.type`               | None                | `oauth2-client-credentials`. Cannot be combined with `apiKey`                                  |
| `llm.auth.refreshSkewSeconds` | 60                  | Seconds before expiry when the cached access token is refreshed                                |
| `llm.reasoning`               | `false`             | Shows the reasoning-effort selector and accepts `reasoningEffort` for this model               |
| `llm.contextWindow`           | None                | Context size in tokens used by the context gauge when set                                      |

For other keys (`images`, `parallelToolCalls`, `reportUsage`), see the [Configuration Reference](../reference/configuration.md).

## Show the chat in Traditional Chinese (optional)

The plugin brings its sentences in English and in Traditional Chinese (`zh-TW`), so there is nothing to register. Descriptions, empty states, messages, and questions are translated. Buttons, column headers, statuses, and other short labels stay in English.

An app is in English until it offers another language. Set the languages of the app for your frontend system:

**New Frontend System**, in `app-config.yaml`:

```yaml
app:
  extensions:
    - api:app/app-language:
        config:
          availableLanguages: [en, zh-TW]
          defaultLanguage: zh-TW
```

**Legacy Frontend System**, in `packages/app/src/App.tsx`:

```ts
const app = createApp({
  __experimentalTranslations: {
    availableLanguages: ['en', 'zh-TW'],
    defaultLanguage: 'zh-TW',
  },
  // ...
});
```

`defaultLanguage` is the language for a user who has not selected one. A user selects a language on the Settings page of Backstage.

To change texts or to add a language, register messages for `aiChatTranslationRef` from `@kwkevinchan/backstage-plugin-ai-chat/alpha`, and for `aiChatReactTranslationRef` from `@kwkevinchan/backstage-plugin-ai-chat-react/alpha`. Messages that you register for `zh-TW` replace the built-in ones as a whole and are not merged with them: a text that you leave out is in English.

## Change the message typography (optional)

The chat messages read these CSS custom properties. No other `@backstage/ui` component reads them.

| Property                                   | Default                  | Applies to                                                                |
| ------------------------------------------ | ------------------------ | ------------------------------------------------------------------------- |
| `--ai-chat-message-font-size`              | `var(--bui-font-size-3)` | Text size of the messages                                                 |
| `--ai-chat-message-line-height`            | `1.75`                   | Line height of the messages; your own messages use `1.55` until it is set |
| `--ai-chat-message-letter-spacing`         | `normal`                 | Letter spacing of the messages                                            |
| `--ai-chat-markdown-paragraph-gap`         | `0.8em`                  | Space above and below paragraphs, lists, quotes, and code blocks          |
| `--ai-chat-markdown-inline-code-font-size` | `0.88em`                 | Text size of inline code; code blocks do not use it                       |

Put the overrides in a stylesheet of your app, on `:root` or on an element around the chat:

```css
:root {
  --ai-chat-message-line-height: 1.9;
  --ai-chat-message-letter-spacing: 0.02em;
}
```

## Troubleshooting

| Symptom                                                                                         | Cause and action                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend fails to start with `Missing required config value at 'aiChat'`                         | The `aiChat` block is missing from config. Add the config from Step 3                                                                                                                                                                         |
| Backend fails to start with `Missing required config value at 'aiChat.llm.baseUrl'`             | `openai-compatible` requires `baseUrl`. Add this key                                                                                                                                                                                          |
| Backend fails to start with `azure models need aiChat.llm.baseUrl`                              | `azure` requires `baseUrl` pointing to the Azure OpenAI `/openai` endpoint                                                                                                                                                                    |
| Backend fails to start with `model default: unknown provider amazon-bedrock`                    | Only `openai-compatible`, `openai`, `anthropic`, `azure`, and `google` are built in; register other providers in a backend module                                                                                                             |
| Backend fails to start with `aiChat.models.default: the model default is aiChat.llm`            | `aiChat.models` cannot use `default` as an id. Use another id                                                                                                                                                                                 |
| The model answers, but no tools are available                                                   | Check that `backend.actions.pluginSources` in Step 4 lists the plugins that provide actions                                                                                                                                                   |
| Run fails after sending a message; logs show `A run failed` and `errorName="ModelRequestError"` | The backend cannot reach the model server or received an error. Check `errorStatus` in logs, plus `baseUrl` and `apiKey`                                                                                                                      |
| Calls to `/api/ai-chat` return HTTP 401                                                         | The request has no Backstage user token. Check that the user is signed in and the auth plugin is installed                                                                                                                                    |
| New Frontend System fails to start with an `apiRef{plugin.signal.service}` error                | `@backstage/plugin-app-module-user-settings` (auto-loaded by `app.packages: all`) requires `plugin.signal.service` for `core.storage`. Install `@backstage/plugin-signals` and `@backstage/plugin-signals-backend`, or remove that app module |

---

Previous: [00 — Try Locally](00-try-locally.md) | Next: [02 — Configure Agents](02-configure-agents.md) | Back to [User Guide](README.md)
