English | [繁體中文](../zh-TW/user-guide/21-continue-from-a-local-ai.md)

# 21 — Continue a Chat From a Local AI

An MCP client, such as a coding assistant on your machine, can list your chat sessions, read one and continue it. It cannot start a new session, approve a call, start a long task or delegate.

## Turn it on

Install `@backstage/plugin-mcp-actions-backend` in the backend, then:

```yaml
app:
  baseUrl: https://backstage.example.com
aiChat:
  conversations:
    mcpActions:
      enabled: true
backend:
  actions:
    pluginSources:
      - ai-chat
```

The client signs in with Backstage's own OAuth: set `auth.experimentalDynamicClientRegistration.enabled: true` (or `auth.clientIdMetadataDocuments.enabled`), and with it `auth.omitIdentityTokenOwnershipClaim: false`. Add `ai-chat` to your own `pluginSources`, and to `backend.actions.filter` if you use one. Point the client at `/api/mcp-actions/v1` of the backend.

Keep `omitIdentityTokenOwnershipClaim: false`: only then AI Chat can tell the token of a client from a sign-in in the browser. The trade-off is a larger sign-in token for users in many groups.

## What the client gets

| Tool                    | What it does                                               |
| ----------------------- | ---------------------------------------------------------- |
| `ai-chat.list-sessions` | Your sessions, the newest first; `query` filters by title. |
| `ai-chat.get-session`   | The words of one session, without reasoning or tool data.  |
| `ai-chat.ask-session`   | Sends a message to one session and waits for a while.      |
| `ai-chat.get-run`       | Where a run stands; waits until that changes.              |
| `ai-chat.cancel-run`    | Stops a run.                                               |

The session keeps its own tools and your personal memory. A message to a busy session is queued.

## Wait and approve

`waitSeconds` says how long a call waits: `0` returns at once. Without it the server waits `defaultWaitSeconds` (20), and never longer than `maxWaitSeconds` (50). Keep that below the request timeout of your proxy.

A call that changes something stops the run with `waiting_approval` and an `approvalUrl`. Open it, allow or deny the call in the chat page, then ask the client to read the run again.

## Delegation sandboxes and subagents

With the [action scope gateway](19-delegate-work.md), delegated and scoped tokens cannot call these five tools by default. To let a subagent read and continue your sessions, shorten the list:

```yaml
actionScopeGateway:
  delegatedMcpDeniedActions:
    - 'ai-chat:cancel-run'
```

An empty list opens all five. The scopes still apply: `ask-session` and `cancel-run` need `backstage-actions:write`. Without the gateway nothing blocks such a token, so install it before you turn the actions on where delegated runs are used.

## Reference

[Configuration](../reference/configuration.md) lists every setting.
