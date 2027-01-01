---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway': patch
---

An MCP client can list, read and continue your own chat sessions through the
actions `ai-chat:list-sessions`, `get-session`, `ask-session`, `get-run` and
`cancel-run`, off until `aiChat.conversations.mcpActions.enabled` is true. A
call that changes something waits for you in the chat page. The new
`actionScopeGateway.delegatedMcpDeniedActions` blocks these actions for
delegated and scoped tokens by default.
