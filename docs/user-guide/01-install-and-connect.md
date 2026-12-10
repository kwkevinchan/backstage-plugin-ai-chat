English | [繁體中文](../zh-TW/user-guide/01-install-and-connect.md)

# 01 — Install and Connect a Model

## Goal

Install the AI Chat backend and frontend plugins in your Backstage app, connect a model server, and send your first message.

**When to use**

- You want users in your Backstage app to chat and let the model call Backstage actions.
- Your model server exposes an OpenAI-compatible Chat Completions API.

**When not to use**

- You only want to see how AI Chat works: read [00 — Try Locally](00-try-locally.md) with no changes to your app.
- Your model server has no OpenAI-compatible API. The built-in `openai-compatible` provider cannot connect to it. To use another provider, a backend module must register it with `addModelProvider` (see [Public Interfaces](../public-interfaces.md)).
- You want an external platform to run the full Run (A2A, Dify, and similar): finish this guide first, then read [06 — Connect External Agent Runtimes](06-connect-external-agent-runtimes.md).

## Prerequisites

- Backstage 1.56. The example app in this repository uses Backstage 1.56.2 (`backstage.json`).
- Node.js 22 or 24.
- The backend has the auth plugin (so users can sign in) and the catalog backend plugin installed. AI Chat calls actions with the user's identity and reads entities through the catalog.
- A model server URL, a model name, and an API key if required.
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

   - Do not add a trailing `/chat/completions` to `baseUrl`. The backend appends it.
   - The backend sends `apiKey` as `Authorization: Bearer <apiKey>`. Omit this line if the server needs no key.
   - Do not hardcode the API key in the config file. Use an environment variable substitution.
   - If you omit `provider`, it defaults to `openai-compatible`, which is the only built-in provider.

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
- A single model call waits at most `llm.timeoutSeconds` (default 120 seconds).
- When `llm.requestsPerMinute` is unset, there is no per-minute rate limit.

`aiChat.llm` keys used in this guide:

| Key                     | Default             | Description                                                               |
| ----------------------- | ------------------- | ------------------------------------------------------------------------- |
| `llm.baseUrl`           | None (required)     | API base URL for `openai-compatible`, without `/chat/completions`         |
| `llm.model`             | None (required)     | Model name sent with each request                                         |
| `llm.apiKey`            | None                | Sent as `Bearer`. Secret field                                            |
| `llm.provider`          | `openai-compatible` | Other provider names must be registered by a backend module               |
| `llm.timeoutSeconds`    | 120                 | Seconds to wait for one model answer                                      |
| `llm.requestsPerMinute` | Unlimited           | Maximum calls per minute to this model across all backends sharing the DB |

For other keys (`images`, `parallelToolCalls`, `reportUsage`), see the [Configuration Reference](../reference/configuration.md).

## Troubleshooting

| Symptom                                                                                         | Cause and action                                                                                                         |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Backend fails to start with `Missing required config value at 'aiChat'`                         | The `aiChat` block is missing from config. Add the config from Step 3                                                    |
| Backend fails to start with `Missing required config value at 'aiChat.llm.baseUrl'`             | `openai-compatible` requires `baseUrl`. Add this key                                                                     |
| Backend fails to start with `model default: unknown provider openai`                            | Only `openai-compatible` is built in for `llm.provider`. Remove `provider` or register that provider in a backend module |
| Backend fails to start with `aiChat.models.default: the model default is aiChat.llm`            | `aiChat.models` cannot use `default` as an id. Use another id                                                            |
| The model answers, but no tools are available                                                   | Check that `backend.actions.pluginSources` in Step 4 lists the plugins that provide actions                              |
| Run fails after sending a message; logs show `A run failed` and `errorName="ModelRequestError"` | The backend cannot reach the model server or received an error. Check `errorStatus` in logs, plus `baseUrl` and `apiKey` |
| Calls to `/api/ai-chat` return HTTP 401                                                         | The request has no Backstage user token. Check that the user is signed in and the auth plugin is installed               |
| New Frontend System fails to start with an `apiRef{plugin.signal.service}` error                | The app has `app.packages: all`. Install both `@backstage/plugin-signals` and `@backstage/plugin-signals-backend`        |

---

Previous: [00 — Try Locally](00-try-locally.md) | Next: [02 — Configure Agents](02-configure-agents.md) | Back to [User Guide](README.md)
