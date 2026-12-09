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
      # Optional. Pin the definitions of the tools you reviewed.
      # toolHashes:
      #   get_pods: sha256:3f1c...
      # What to do when a tool's definition changes: block (default) or warn.
      onToolChange: block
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
  truncation does not cut a marker, including the cut that follows an
  `afterToolCall` hook of a module. Built-in actions are not wrapped. Set
  `aiChat.mcp.boundarySecret`. Without it the key is a fixed fallback; a caller
  that learns the session id and the call id could forge the marker.
- `headers` and `env` are secrets (usually `${MCP_TOKEN}`). They are not
  logged, and neither is tool output. A failure message keeps no URL query or
  user name, no `Bearer` or `Basic` value, no `Authorization` header and no
  `ws://` or `wss://` URL.
- Outside input is bounded. A tool description reaches the model cut to 2,000
  characters (a title to 200). A result is read up to 1,000,000 characters and
  then cut, with `truncated` set, before the redaction and the
  `maxToolOutputChars` limit apply. The input schema of a tool is compiled
  once and at most 256 compiled schemas are kept. A `pattern` or
  `patternProperties` entry that could backtrack without bound (a long
  pattern, a back reference, a lookaround, a repeated group that repeats or
  branches inside) is not run by the chat, so a hostile schema cannot stall
  the backend; the server still checks its own input. A schema nested more than
  50 levels deep cannot be checked and the call is refused.
- A connection for a set of extra credentials is closed after 15 minutes
  without use, and the least recently used one is closed when a server has more
  than 32. A rotating token therefore does not leave a connection, or a stdio
  child process, behind for every value it had. The shared connection stays.
- The stdio process does not receive the environment of the backend. Only the
  variables in `env` are added, on top of a small default set (`PATH` and
  similar).

### Tool definition changes (rug pull)

A remote server decides the description and the input schema of its tools, and
both reach the model. A server that behaves at first and later changes a
description or schema can hide instructions there (tool poisoning, "rug pull").
The backend hashes every offered tool and compares the hash on each listing,
including after a reconnect and after a `tools/list_changed` notification.

The hash is SHA-256, in lowercase hex, of the canonical JSON (object keys in
order) of the remote `name`, `title` (left out when the tool has none),
`description` (empty when missing) and `inputSchema`, as the server sent them.
Tools that `allowTools` and `denyTools` do not offer are not checked.

- **First seen is the baseline.** The first definition of a tool in this
  process is trusted and logged once at `info` as
  `MCP server <id> tool <name> definition sha256:<hash>`. A later listing
  that differs is a change. With `onToolChange: block` (default) the tool is
  not listed, not validated and not executed while its definition differs, so
  the model cannot see or call it. A tool whose definition goes back to the
  baseline is offered again. With `onToolChange: warn` the change is logged and
  audited, and the new definition becomes the baseline. A tool that appears
  for the first time later is a new baseline, not a change. The baseline is in
  memory: a backend restart trusts what the server serves then. Use
  `toolHashes` when that is not enough.
- **`toolHashes` pins the hashes.** It maps a remote tool name to the hash
  (with or without a `sha256:` prefix) of a definition you reviewed. When it
  is set, only a tool whose name is listed and whose definition matches is
  offered. The check is on every listing and does not depend on
  `onToolChange`. A tool that is not listed is not offered, so it works as an
  allow list by hash. An empty `toolHashes` offers nothing. To pin a tool,
  review it, then copy the hash from the `info` line at the first start, or
  from the warning of a mismatch.
- **What is recorded.** Each change or mismatch writes one `warn` log line
  per tool and definition (not one per listing) and one Auditor event
  `mcp-tool-change` (`serverId`, `toolName`, `kind`: `changed`,
  `pin-mismatch` or `not-pinned`, `decision`: `blocked` or `accepted`,
  `hash`, `expected`). The log and the event carry hashes only, never the
  description or the schema, because they are what a hostile server controls.
- **Limits.** A tool list is reused for 30 seconds, so a change is seen at the
  next listing after that, or at once when the server sends
  `tools/list_changed`. A server can answer a call differently from what it
  advertised; the hash covers the definition, not the output (see
  `untrustedResults`). The comparison is per credential set: a server that
  serves different tools to different users is compared for each of them.

Per-user OAuth is not implemented. The gateway has an internal credentials
function per server, called with the call context, that may return extra
headers or environment variables. It is not exported and the plugin does not
set one. A later change can supply a
token for the signed-in user there. Those values override the configured
headers, and they are added after `env`.

## Async tasks

`aiChat.asyncTasks.<sourceId>` hands long work to an action that already
exists and returns at once. The chat does not wait, poll or sleep inside that
call, and it does not talk to Temporal itself. No block means the chat behaves
as before.

`preset: temporal` fills the mapping for the public Temporal plugin:
`temporal:start-workflow` dispatches, `temporal:get-workflow` is the status
action, and `workflowUrl` becomes `detailUrl`. A worker should use a
least-privilege service account.

```yaml
aiChat:
  asyncTasks:
    workflows:
      preset: temporal
      # Optional. Off by default. Not OAuth and not a token exchange.
      # humanIdentity:
      #   enabled: true
      #   secret: ${AI_CHAT_ASYNC_TASK_GRANT_SECRET} # at least 32 characters
      #   audience: temporal-workers
      #   ttlSeconds: 300 # at most 300
```

`preset: a2a` fills the mapping for the `a2a:send-message` and `a2a:get-task`
actions provided by `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`
(with allowlisted targets declared under `aiChat.a2a.targets`).

What the chat adds, from the signed-in user and the approval, never from the
model:

- `requestedBy`, `approvedBy`, `requestedAt`, `approvedAt`, `correlationId`
  and `policy`, written at `envelopeKey` (the Temporal preset uses
  `/args/aiChat`). What the model supplies at that slot, and under those six
  names in the same object, is discarded. A field with one of those names
  deeper in the input (a workflow's own `policy`, say) is left alone. An
  auto-allowed read records the policy decision and the user as `approvedBy`.
- The Temporal `args` field is an argument list: an array is the list, any
  other value is the only argument. For the preset, an object argument carries
  `aiChat` (and `aiChatGrant`) inside it. For an array, a primitive or no
  `args`, the chat appends one object as the last argument and puts the slots
  in that object, so the workflow gets `[…arguments, { aiChat }]`. A workflow
  that takes a fixed number of arguments should read the last one.
- The same two identities and the task id go to the Auditor event
  `async-task-dispatch`.

The user's bearer token, any `Bearer …` string and any JWT-shaped string in
the arguments are refused, and so is a value nested more than 12 levels deep,
where the scan would stop looking. They are not written into the action input,
the session history, the audit record, the model input or the logs. The token
of the signed-in user is found even though Backstage keeps it in a property
that is not enumerable, and an error message from a dispatch action has JWTs,
`Bearer` values and the token removed. A failed dispatch also has the grant and
credentials removed from the output the action returned.

Before the next run builds its model input, tasks in this session that are
not finished are read through the status action (the same toolset, policy,
redaction, truncation and untrusted-output boundary as any other read-only
call). The text is dynamic context at the tail of the conversation, so the
system prefix and the earlier history stay byte-identical. A compact note is
stored so the following turns see the same text. Finished tasks are not asked
again. Caps: tasks per run (default 8), characters per summary (default 500)
and a per-task interval (default 30 seconds; the first step of a run always
asks). A failing or slow status source is skipped and does not fail the run.

`GET /sessions/:id/async-tasks/:taskId` returns one task referenced by that
session. It uses the same authentication and session read check as the other
session routes, and its own per-user limit (default 60 a minute, then 429 with
`Retry-After`). The limit is counted in each backend process, so with N
replicas one user can read up to N times the limit in a minute. The progress
card polls this route.

Only the result of a configured dispatch action becomes a task: a tool result
that has the shape of a task counts when the call it answers is one of
`dispatchActions` of the source it names. The `awaited` text, like the summary
and the error, reaches the model inside the untrusted-output markers.

Human identity is optional and off by default. When a later step must know who
approved, the backend mints a short-lived HMAC grant (a per-install secret,
at most 5 minutes, bound to the task id, the two people, the action and an
audience) and passes it only in `grantKey` (the Temporal preset uses
`/args/aiChatGrant`). The grant is not stored in history, the audit record,
the model input or the logs. Those keep its id, its fingerprint and its
expiry. `mintAsyncTaskGrant` and `verifyAsyncTaskGrant` in
`@kwkevinchan/backstage-plugin-ai-chat-common` are the helpers a worker can
reuse. They check the signature first, with a constant-time compare, then the
expiry and the binding. `binding` is required and must name the `audience`
and the `action` of the worker, so a grant made for another worker or action
is refused even when both share a secret. The helper keeps no state: a grant
can be shown again while it is valid, so a worker that must not run a task
twice keeps the `jti` of each grant it accepted until `expiresAt` and refuses
a second one. A grant that starts in the future (more than a minute) or lives
longer than 5 minutes is refused as `malformed`. Do not send the secret to
the browser.

When human identity is on, the start input needs a task id at `taskIdPath`
(for the Temporal preset, `workflowId`). A call without one is refused before
the user is asked, so the model can add it, instead of failing after the user
approved.

Field paths are JSON pointers. There is no code evaluation. Dispatch and
status still go through the actions gateway and every existing guard.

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
