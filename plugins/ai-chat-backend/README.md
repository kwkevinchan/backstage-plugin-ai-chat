# @kwkevinchan/backstage-plugin-ai-chat-backend

Backend plugin (`ai-chat`) of the unofficial
[AI chat for Backstage](https://github.com/kwkevinchan/backstage-plugin-ai-chat).
The model calls the actions of the actions registry as the signed-in user, and
the tools of the MCP servers in `aiChat.mcpServers`. An action or MCP tool that
is not read-only waits for the approval of the user.

```sh
yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend
```

```ts
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
```

## MCP servers

`aiChat.mcpServers` offers the tools of external MCP servers beside the actions
of the actions registry. The same toolset, policy, approval, output redaction,
write quota and audit checks apply. A server that is down, slow or disconnected
contributes no tools and does not block the actions or the other servers.

```yaml
aiChat:
  mcp:
    # Recommended. Used to derive the boundary around MCP output.
    boundarySecret: ${MCP_BOUNDARY_SECRET}
  mcpServers:
    k8s:
      url: https://mcp.example.com/mcp
      headers:
        Authorization: Bearer ${MCP_TOKEN}
      timeoutSeconds: 30
      prefix: k8s
      allowTools: ['get_*']
      denyTools: ['delete_*']
      readOnlyTools: ['get_*']
      untrustedResults: true
    local:
      # Development only. The process is this command, never model input.
      command: npx
      args: ['-y', 'some-mcp-server']
      env:
        TOKEN: ${MCP_TOKEN}
```

A server is either a remote URL or a stdio `command`, not both. The URL uses
Streamable HTTP, and the client tries SSE on the same URL when the server
rejects it. `prefix` defaults to the server id. A tool id is
`<prefix>:<remote name>` (for example `k8s:get_pods`). Toolset patterns use
`*`, which matches `:`. A policy key is the full id and cannot contain `*`.
The model adapter turns `:` into `_` and shortens a name longer than 64
characters, so keep the prefix short.

Security defaults:

- An MCP tool is not read-only, so the default policy is `ask`, unless its
  remote name matches `readOnlyTools`. A remote `readOnlyHint` or
  `destructiveHint` is shown and logged, and never makes the tool read-only.
- `denyTools` wins over `allowTools`. A tool outside the allow list is not
  listed, validated or executed. Omitting `allowTools` offers every tool that
  is not denied. An empty `allowTools` offers nothing.
- `untrustedResults` defaults to true. The output is redacted and truncated
  first, then wrapped in markers that carry a nonce. The nonce is an HMAC of
  the session id and the call id, so the same history is byte-identical on a
  later model call. Marker text inside the output is neutralised, and
  truncation does not cut a marker. Built-in actions are not wrapped. Set
  `aiChat.mcp.boundarySecret`. Without it the key is a fixed fallback; a caller
  that learns the session id and the call id could forge the marker.
- `headers` and `env` are secrets (usually `${MCP_TOKEN}`). They are not
  logged, and neither is tool output.
- The stdio process does not receive the environment of the backend. Only the
  variables in `env` are added, on top of a small default set (`PATH` and
  similar).

Per-user OAuth is not implemented. The gateway has a credentials function per
server, called with the call context, that may return extra headers or
environment variables. The plugin does not set one. A later change can supply a
token for the signed-in user there. Those values override the configured
headers, and they are added after `env`.

Optional modules exported by this package:

- `aiChatSignalsModule`: pushes session activity changes over Backstage Signals (requires `@backstage/plugin-signals-backend`).
- `aiChatNotificationsModule`: notifies the session owner via Backstage Notifications when a run ends as `expired` (its lease expired, or the backend shut down), with a link to `/ai-chat/<session id>` (`aiChat.notifications.linkPath` changes the path) and no conversation content (requires `@backstage/plugin-notifications-backend`).

The plugin keeps its state in its own database (tables `sessions`, `runs` and
`items`), so you can run more than one backend. On PostgreSQL a cancel reaches
the replica that runs the loop within milliseconds: that replica `LISTEN`s,
and the replica that stored the request sends `NOTIFY` with the run id only.
The 10 second heartbeat remains the fallback, so a cancel is still found when
the listener is down or reconnecting. SQLite, used for local development, does
not use `LISTEN` / `NOTIFY`. It lists the actions through the
actions service of Backstage (`@alpha`), so add the plugins whose actions the
chat should offer to `backend.actions.pluginSources`. MCP servers are separate:
their tools are not registered as actions. The settings (`llm`, `toolsets`,
`policy`, `agents`, `mcpServers`, the limits of a run and the context budget),
the approval model, the security notes and the HTTP API are in the
[README of the repository](https://github.com/kwkevinchan/backstage-plugin-ai-chat#readme).
Who may use which toolset is the permission `ai-chat.toolset.use`; a
permission policy narrows it with `aiChatToolsetConditions.isToolset`, which
this package exports.
To search TechDocs, offer the `search:query` action of the Backstage search
backend; the setup is in the README of the repository.
Each model call, tool result and run that ends is logged, and measured with
the metrics service of Backstage (OpenTelemetry); the log lines and metrics are
listed in the README of the repository.
A backend module registers further agents through
`@kwkevinchan/backstage-plugin-ai-chat-node`.
`plugins/ai-chat-backend-module-example` in this repository is a private
example of such a module, to copy from.
The routes are described in `src/schema/openapi.yaml`; the shared types and
paths are in `@kwkevinchan/backstage-plugin-ai-chat-common`.
