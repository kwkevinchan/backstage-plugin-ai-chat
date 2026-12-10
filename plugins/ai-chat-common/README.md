# @kwkevinchan/backstage-plugin-ai-chat-common

Types and definitions shared by the frontend and the backend of the unofficial
[AI chat for Backstage](https://github.com/kwkevinchan/backstage-plugin-ai-chat).

It provides:

- HTTP API request/response types, page context, message references, and AI SDK
  UI message stream helpers.
- Route path builders and shared message ID helpers.
- Permission definitions: `aiChatSessionReadPermission`,
  `aiChatRunCancelPermission`, and `aiChatToolsetUsePermission`.
- Async task contracts (`AsyncTaskDispatchResult`, `AsyncTaskStatusResult`,
  `AsyncTaskProgress`, `AsyncTaskArtifact`, status helpers, and polling
  constants) and HMAC human-identity grant verification helpers
  (`verifyAsyncTaskGrant`, `verifyAsyncTaskGrantAsync`).

## Documentation

- [Public interfaces](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/public-interfaces.md)
- [Permissions reference](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/reference/permissions.md)
- [HTTP API reference](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/reference/http-api.md)
- [Documentation index](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/README.md)
