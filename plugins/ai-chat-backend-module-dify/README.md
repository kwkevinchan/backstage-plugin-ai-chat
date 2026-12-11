# `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`

[![npm version](https://img.shields.io/npm/v/@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify.svg)](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/LICENSE)

Optional Backstage AI Chat backend module that registers the `dify` external `AgentRuntime` backed by Dify's `/v1/chat-messages` API.

## Installation

```bash
yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend-module-dify
```

Register the module in `packages/backend/src/index.ts`:

```ts
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
backend.add(
  import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify'),
);
```

## Configuration

```yaml
aiChat:
  agents:
    dify-assistant:
      title: Dify Assistant
      runtime: dify
      runtimeOptions:
        baseUrl: https://api.dify.ai
        apiKey: ${DIFY_APP_API_KEY}
        # 'streaming' (default) or 'blocking'
        responseMode: streaming
        # Injected into Dify `inputs` on the first turn only
        entityContextInputKey: backstage_context
```

### Behavior & Security Notes

- **First-turn `inputs`**: Because Dify only reads `inputs` on the first turn of a conversation, `entityContextInputKey` and `defaultInputs` are populated when `isFirstTurn` is `true`, and follow-up turns send the persisted `conversation_id` from `ai_chat_external_threads`.
- **Cancellation**: Aborting a run triggers a best-effort `POST /v1/chat-messages/{task_id}/stop` request.
- **Security**: Authentication uses `Authorization: Bearer ${apiKey}` from `runtimeOptions.apiKey` (never the Backstage user's token), `baseUrl` is validated against SSRF, and upstream errors are redacted before logging.

## Documentation

- [Connect external AgentRuntimes](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/user-guide/11-external-runtimes.md)
- [Configuration reference](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/reference/configuration.md)
- [Security reference](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/reference/security.md)
- [Code tour: the Dify module](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/code-tour/08-module-dify.md)
