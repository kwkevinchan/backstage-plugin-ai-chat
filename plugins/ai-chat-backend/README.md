# @kwkevinchan/backstage-plugin-ai-chat-backend

Backend plugin (`ai-chat`) of the unofficial
[AI chat for Backstage](https://github.com/kwkevinchan/backstage-plugin-ai-chat).
The model calls the actions of the actions registry as the signed-in user; an
action that is not read-only waits for the approval of the user.

```sh
yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend
```

```ts
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
```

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
chat should offer to `backend.actions.pluginSources`. The settings (`llm`,
`toolsets`, `policy`, `agents`, the limits of a run and the context budget),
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
