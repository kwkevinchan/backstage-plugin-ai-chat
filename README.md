# Backstage plugin: AI chat

> **Unofficial.** This project is a community plugin. It is not affiliated with,
> endorsed by, or supported by the Backstage project.

**Status: pre-release.** The first release will be `0.1.0`. Until `1.0.0`,
minor versions may change the API.

A chat for [Backstage](https://backstage.io). A signed-in user talks to a
language model. The model can call the actions of the Backstage
[actions registry](https://backstage.io/docs/backend-system/core-services/actions-registry),
**as that user**:

- An action that only reads (`readOnly: true`) runs at once.
- **Every other action stops and waits until the user approves it in the chat.**
  The approval card shows the exact input; **Allow** runs that input, nothing
  else.

The chat does not know about any action source. Whatever registers actions in
the backend can be used: the catalog, the
[Temporal plugin](https://github.com/kwkevinchan/backstage-plugin-temporal),
your own plugins. Work that runs for a long time is started through an action;
the chat shows the link that the action returns.

The backend can also offer tools from MCP servers named in
`aiChat.mcpServers`, beside those actions. An MCP tool asks for approval unless
an administrator lists it in `readOnlyTools`. It does not run with the user's
Backstage credentials. An MCP tool whose description or input schema changes
after it was first seen is not offered, and an administrator can pin the
hashes of the tools they reviewed. The configuration and the defaults are in the
[backend README](plugins/ai-chat-backend/README.md#mcp-servers).

| Package                                                                                                    | Role                                                                                    |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend`](plugins/ai-chat-backend)                                 | Backend plugin (`ai-chat`): sessions, the loop, approvals, SSE, Signals, Notifications  |
| [`@kwkevinchan/backstage-plugin-ai-chat`](plugins/ai-chat)                                                 | Frontend plugin: the chat page and side panel, for the new and legacy frontend systems  |
| [`@kwkevinchan/backstage-plugin-ai-chat-common`](plugins/ai-chat-common)                                   | Shared HTTP API types, route paths, permissions, async task contracts, and grant checks |
| [`@kwkevinchan/backstage-plugin-ai-chat-node`](plugins/ai-chat-node)                                       | Backend module extension point (`aiChatHarnessExtensionPoint`) and model provider types |
| [`@kwkevinchan/backstage-plugin-ai-chat-react`](plugins/ai-chat-react)                                     | Frontend extension APIs, launcher, tool result components, and reference source APIs    |
| [`@kwkevinchan/ai-chat-harness`](packages/ai-chat-harness)                                                 | Standalone agent loop, tool policy, context budgeting, and model input builder          |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`](plugins/ai-chat-backend-module-a2a)           | Optional backend module registering the `a2a` external `AgentRuntime` (v0.3 & v1.0)     |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`](plugins/ai-chat-backend-module-workflow) | Optional backend module registering the `workflow-webhook` Sync-first + Async runtime   |
| [`@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`](plugins/ai-chat-backend-module-dify)         | Optional backend module registering the `dify` external `AgentRuntime`                  |

## How it works

```
browser ── POST /api/ai-chat/sessions/:id/runs ───▶ ai-chat backend
   ▲                                                 │ 1. start a run, store the message
   │  text/event-stream                              │ 2. list the actions and MCP tools of the user
   │  (AI SDK UI message stream: text, tool calls,   │ 3. call the model (streamed)
   │   approval requests)                            │ 4. for each tool call the model asks for:
   │                                                 │      readOnly  → invoke now, as the user
   │                                                 │      otherwise → store it, stop the run,
   │                                                 │                  ask for approval
   └── POST …/tool-calls/:callId/decision ─────────▶ │ 5. the decision is stored; the last one
                                                     │    carries the run on with the STORED input,
                                                     │    on whichever backend gets it
```

The default model is any server with an OpenAI-compatible Chat Completions API
(`/chat/completions` with streaming and `tools`), through the Vercel AI SDK
(`@ai-sdk/openai-compatible`). Other providers (Anthropic, OpenAI, Gemini,
Bedrock, Azure OpenAI) register a named factory on
`aiChatHarnessExtensionPoint.addModelProvider` and set `aiChat.llm.provider`.
The loop is written by hand, with no agent framework. It lives in its own
package without any dependency on Backstage,
[`@kwkevinchan/ai-chat-harness`](packages/ai-chat-harness); the backend plugin
connects it to the database, the actions service and HTTP. The harness still
applies tool policy and approval: the SDK is not given `execute` and does not
run multi-step tool loops.

A **run** is one user message and the approvals that follow it. It is stored
as an append-only log of items, so a closed tab does not lose the answer, and
it has limits: at most `aiChat.maxSteps` model calls, at most
`aiChat.maxToolCallsPerRun` tool calls, and at most `aiChat.runTimeoutSeconds`
of work (the time spent waiting for an approval does not count). A session has
one run at a time. A session can be searched by title, pinned, renamed or
archived, and after its first round ends normally it gets a short title. A
title you set is kept.

## Install

Requires Backstage 1.56 (see [Compatibility](#compatibility)).

### Backend

```sh
yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend
```

```ts
// packages/backend/src/index.ts
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
```

`GET /sessions` and `GET /expired-sessions` return one page at a time: `limit`
(1 to 200, default 50) sets the page size, and `nextCursor` in the answer is
the `cursor` query parameter of the next page. A page can hold fewer than
`limit` sessions, or none (for example when the policy leaves sessions out), and
still carry a `nextCursor`; keep reading until there is none. An unknown or damaged `cursor` is answered with `400`. The
conversation list of the page has a **Load more** button for this. Before this
release, `GET /sessions` returned every session of the user, so a client that
reads the list itself must follow `nextCursor` to get them all.

`GET /sessions` includes `activity` (`running` or `waiting_approval`) while a
run has not ended, and `previewTitle` (the truncated opening of the first user
message) while `title` is still unset. To push activity changes (`running`,
`waiting_approval`, `replied`, `idle`) to the session owner on the `ai-chat`
Signals channel, install `@backstage/plugin-signals-backend` the way this
Backstage version documents and add the module:

```ts
import { aiChatSignalsModule } from '@kwkevinchan/backstage-plugin-ai-chat-backend';

backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
backend.add(aiChatSignalsModule);
backend.add(import('@backstage/plugin-signals-backend'));
```

On the new frontend system with `app.packages: all`, Backstage auto-discovers
`@backstage/plugin-app-module-user-settings`, whose storage API depends on
`plugin.signal.service`. Install `@backstage/plugin-signals` in `packages/app`
and `@backstage/plugin-signals-backend` in `packages/backend` at the versions
listed in the Backstage 1.56 release manifest (for example `0.0.36` and
`0.3.20`); otherwise the app fails to start with
`No API factory available for dependency apiRef{plugin.signal.service} of dependent apiRef{core.storage}`.

To notify the session owner through Backstage Notifications when a run ends
as `expired` (its lease expired, or the backend shut down before the run
finished), so they know the response was interrupted and can be sent again,
install `@backstage/plugin-notifications-backend` and add the optional module:

```ts
import { aiChatNotificationsModule } from '@kwkevinchan/backstage-plugin-ai-chat-backend';

backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
backend.add(aiChatNotificationsModule);
backend.add(import('@backstage/plugin-notifications-backend'));
```

The owner gets one notification per session. It includes only the session
title (when set) and a link to `/ai-chat/<session id>`, never conversation
content. When the app mounts the chat page at another path, set
`aiChat.notifications.linkPath`. Without this module, no notification is sent.

The plugin keeps its state in its own database (`ai-chat`; tables
`sessions`, `runs`, `items`), with migrations that it runs when
it starts. On SQLite it allows one connection: the pool maximum must be 1,
which is what Knex uses for SQLite unless the configuration says otherwise.
A deployment that needs more than one connection uses PostgreSQL. The migration
of the images and the one of the expired sessions refuse to go down while
`attachment_object_deletions` or `expired_sessions` still has rows, because
going down would lose them: empty the table first. The plugin uses the
actions service and the metrics service of Backstage (`actionsServiceRef` and
`metricsServiceRef`, `@alpha` in `@backstage/backend-plugin-api/alpha`), which
`createBackend()` provides. A backend that is not made with `createBackend()`
must install both (`actionsServiceFactory` and `metricsServiceFactory` of
`@backstage/backend-defaults/alpha`), or the plugin does not start.

### Frontend: new frontend system

```sh
yarn --cwd packages/app add @kwkevinchan/backstage-plugin-ai-chat
```

```ts
// packages/app/src/App.tsx
import aiChatPlugin from '@kwkevinchan/backstage-plugin-ai-chat/alpha';

export default createApp({ features: [/* … */ aiChatPlugin] });
```

The page is on `/ai-chat`, and the app lists it in the sidebar. Move it with
`app.extensions` (`page:ai-chat: { config: { path: /assistant } }`). Each
session has its own URL, `/ai-chat/<session id>`. A link to
`/ai-chat?entityRef=component:default/my-service` opens the chat for that
entity: every message of it carries the entity (and the path of the page) to
the backend, which stores it with the message and tells the model in one line
before the text ("The user is on the page of "component:default/my-service"
("/ai-chat/…").").

A session can be bound to one entity. `POST /sessions` with an `entityRef`
binds the new session to it; otherwise the first message of a session binds it
to the entity of its page. The ref needs a kind, is stored in lower case
(`component:default/my-service`), and the user must be able to read the entity
in the catalog, with their own credentials. The binding never changes.
`GET /sessions?entityRef=component:default/my-service` lists the sessions of the
user bound to that entity.

To open the chat from an entity page, add a link there that names the entity,
for example in a card or a context menu of the entity page:

```tsx
import { useEntity } from '@backstage/plugin-catalog-react';
import { stringifyEntityRef } from '@backstage/catalog-model';
import { Link } from '@backstage/core-components';

function AskAboutThis() {
  const { entity } = useEntity();
  const entityRef = stringifyEntityRef(entity);
  return (
    <Link to={`/ai-chat?entityRef=${encodeURIComponent(entityRef)}`}>
      Ask the AI chat
    </Link>
  );
}
```

Another plugin opens the same chat in a side panel through the
`aiChatPanelApiRef` Utility API, without linking to the page. The panel waits
until sign-in completes before rendering and stays mounted when the page
changes. A `prompt` starts a new conversation and is sent at once as the
signed-in user (pass fixed text or values your plugin controls, not URL query
parameters or other untrusted input). An `entityRef` is sent with the messages
of that conversation. `AiChatLauncher` accepts `className` and renders nothing
when the chat plugin is not installed in the app.

```tsx
import { AiChatLauncher } from '@kwkevinchan/backstage-plugin-ai-chat-react';

<AiChatLauncher
  prompt="where is this component?"
  entityRef="component:default/example.com"
>
  Ask about example.com
</AiChatLauncher>;
```

`useAiChatPanel()` from the same package reads `isOpen` and exposes `open()`
and `close()` through `aiChatPanelApiRef`. `open()` with no prompt and no
entity reference does not replace the conversation. `close()` hides the panel
and leaves the conversation mounted.

On the legacy frontend system, render `<AiChatPanel>` once inside the router
and outside the routes. The new frontend system mounts the same panel with
the plugin, so the app does not render it again.

The new frontend system plugin also registers an **AI chat** tab on entity
pages (`entity-content:ai-chat/entity-ai-chat`), listing the signed-in user's
conversations bound to that entity with a **New chat** button. The tab is on
by default and shows on every kind, users and groups too. Turn it off in
`app.extensions` (`- entity-content:ai-chat/entity-ai-chat: false`), or show
it on some kinds only with an entity predicate in `filter`
(`- entity-content:ai-chat/entity-ai-chat: { config: { filter: { kind: { $in: [component, api] } } } }`).

### Frontend: legacy frontend system

```tsx
// packages/app/src/App.tsx
import {
  AiChatPage,
  AiChatPanel,
  aiChatPlugin,
  EntityAiChatContent,
} from '@kwkevinchan/backstage-plugin-ai-chat';

const app = createApp({ plugins: [aiChatPlugin /* … */] });
// in the routes: the page needs the `/*`, because each session has its own
// URL (`/ai-chat/<session id>`); `FlatRoutes` adds it itself.
<Route path="/ai-chat/*" element={<AiChatPage />} />;
// once, inside the router and outside the routes:
<AiChatPanel />;
```

To add the **AI chat** tab to entity pages, mount `EntityAiChatContent` inside
your `EntityLayout`:

```tsx
<EntityLayout.Route path="/ai-chat" title="AI chat">
  <EntityAiChatContent />
</EntityLayout.Route>
```

### What a message carries

Above the input box, a row of tags shows what the next message carries
besides its text and its images:

- **The page.** On by default: the path and the entity of the page the user
  is on (the line "The user is on the page of …" of the model). The × on its
  tag leaves the page out: the tag becomes a faint **＋ Current page**, which
  adds it back, and so does **Current page** in **Add reference**. The page
  stays out until the user is on another page; then it is sent again. While
  it is out, no message, insert, queued message, decision or resume sends
  `page`.
- **References.** Entities of the catalog and text snippets, each with a ×.
  **Add reference** has **Catalog entity**, a search of the catalog by name
  and title like the `EntityPicker` of the Scaffolder, and the reference
  sources of other plugins (below). A message carries at most 5 references, or
  the lower number of `aiChat.input.references.maxPerMessage`; the box takes
  no more. A text over 4,000 characters is cut and marked **Truncated**.
  Images do not count. After the message is sent, its references leave the
  box.

The backend reads an entity with the credentials of the user who sends the
message, and an entity that user cannot read reaches the model as "not
provided". A text snippet goes to the model provider as it is: a plugin must
not put secrets in it. The message shows its references above its text, also
to a user it is shared with.

Another plugin puts references in the box of the side panel with
`useAiChatPanel().open({ references })` or `<AiChatLauncher references={…}>`
(`@kwkevinchan/backstage-plugin-ai-chat-react`). The user sees them and can
remove them before sending. With `references`, a `prompt` is not sent: it goes
into the input of a new conversation, and the user sends it.

```tsx
import { useAiChatPanel } from '@kwkevinchan/backstage-plugin-ai-chat-react';

const { open } = useAiChatPanel();
open({
  references: [
    { kind: 'entity', entityRef: 'component:default/payments' },
    { kind: 'text', text: selection, title: 'Runbook', url: '/docs/runbook' },
  ],
});
```

A plugin adds an item to **Add reference** with a reference source: a title
and a component that lets the user choose and returns references. On the new
frontend system the plugin adds an extension of
`AiChatReferenceSourceBlueprint` (`@kwkevinchan/backstage-plugin-ai-chat-react/alpha`);
on the legacy frontend system the app replaces `aiChatReferenceSourcesApiRef`
with `createAiChatReferenceSourcesApi([...])`. The details are in the
[README of `ai-chat-react`](plugins/ai-chat-react/README.md#reference-sources).

The two development apps (`packages/app` for the legacy frontend system,
`packages/app-next` for the new one) show all three:

- **Ask AI on selected text.** On the overview of an entity, a "Runbook" card
  shows **Ask AI** under the text the user selects. The button calls
  `open({ references: [{ kind: 'text', text, title, url }] })` with the title
  and the path of the page, so the selected text appears in the box as a
  snippet. A plugin puts such a button on the pages it owns, for example the
  pages of the documentation; the chat adds nothing to other pages.
  (`AskAiOnSelection.tsx`)
- **A button that asks about the entity.** The same card has an
  `<AiChatLauncher references={[{ kind: 'entity', … }]} prompt="…" />`. It
  opens the panel with the entity in the box and the prompt in the input;
  nothing is sent until the user sends it. (`RunbookCard.tsx`)
- **A reference source.** **Example snippets** in **Add reference** lists
  three fixed texts. (`exampleSnippetsSource.tsx`)

The development apps do not install TechDocs, so the selection example uses a
card of the entity page; a TechDocs addon would call `open()` the same way.

### Result components of actions

A plugin can show the result of an action with its own component, for
example a table, under the row of the call. The chat keeps that row and the
approval card. On the new frontend system the plugin adds an extension of
`AiChatToolResultBlueprint` (`@kwkevinchan/backstage-plugin-ai-chat-react/alpha`);
on the legacy frontend system the app replaces `aiChatToolResultsApiRef` with
`createAiChatToolResultsApi([...])`. The output is untrusted data: a component
never uses `dangerouslySetInnerHTML` and links only `http:`, `https:` and
`mailto:` addresses (`AiChatSafeLink`). The details and the rules are in the
[README of `ai-chat-react`](plugins/ai-chat-react/README.md#result-components-of-actions).
The development apps show `dev-actions:list-services` as a table.

## Configure

```yaml
# app-config.yaml
aiChat:
  llm:
    provider: openai-compatible # default; other names come from addModelProvider
    baseUrl: https://api.openai.com/v1 # any OpenAI-compatible server
    apiKey: ${AI_CHAT_API_KEY} # secret; leave it out for a server without a key
    model: gpt-4o-mini
    timeoutSeconds: 120 # per model answer; default 120
    images: false # global image-attachment switch & default model capability; default false. See "Images"
    parallelToolCalls: false # ask the server for parallel tool calls; default false
    requestsPerMinute: 60 # optional; calls per minute over all backends
    reportUsage: true # ask for the tokens of each answer (stream_options); default true
  models: # optional; more models that an agent names with `model`
    small:
      baseUrl: https://llm.example.com/v1
      apiKey: ${AI_CHAT_SMALL_API_KEY}
      model: some-small-model
  systemPrompt: | # optional, added to the built-in rules
    You help the platform team of example.com.
  toolsets: # groups of actions; see "Toolsets and policy"
    catalog:
      title: Catalog
      actions: ['catalog:*'] # * matches any characters
      exclude: ['catalog:unregister-*'] # optional; not part of the toolset
      default: true # on in a new session; default false
    temporal:
      actions: ['temporal:*']
      default: true
    web:
      actions: ['web:*']
      egress: true # sends data out of the organization: always asks
  policy: # by complete action ID: allow, ask or deny
    'catalog:get-entity': allow
    'temporal:terminate-workflow': deny
  agents: # optional; without this block the only agent is default
    default:
      title: Backstage Agent
      toolsets: [catalog]
    sre:
      title: SRE Agent
      systemPrompt: You help the on-call engineer of example.com. Write a plan first, and cite the source.
      toolsets: [catalog, temporal]
      # skills: [deploy-failure, rollback] # uncomment after registering matching skills via aiChat.skills.directories or a module
      model: default
      planning: required
  # Limits of one run (a message and the approvals after it)
  maxSteps: 10 # model calls; default 10
  maxToolCallsPerRun: 30 # tool calls the model may ask for; default 30
  runTimeoutSeconds: 300 # work time without the wait for approvals; default 300, at most 600
  maxToolCallsPerStep: 8 # tool calls in one answer of the model; default 8
  readConcurrency: 4 # read-only calls that run at the same time; default 4
  toolTimeoutSeconds: 60 # one tool call; default 60, at most 600
  runsPerUser: 3 # runs one user may have going on; default 3
  concurrentRunsLimit: 10 # runs this backend runs at the same time; 0 runs none; default 10 (provisional)
  # How much of a long session the model gets
  context:
    tokenBudget: 100000 # estimated tokens of the model input; default 100000
    keepRecentSteps: 6 # newest steps that are never shortened; default 6
  maxToolOutputChars: 20000 # output stored and sent to the model, also of load_skill; default 20000, at least 100
  toolOutput: # optional; by action ID pattern (* matches any characters)
    '*':
      redact: [password, token] # field names hidden at any depth
    'catalog:get-entity':
      maxOutputChars: 4000 # lower than maxToolOutputChars for this action
  writesPerMinute: 20 # optional; changes one user may make per minute, over all backends
  # What the user may add while a run goes on
  input:
    insert:
      maxPerRun: 5 # messages inserted into one run; default 5
    queue:
      maxMessages: 5 # queued messages in one session; default 5
    images: # needs llm.images: true
      maxPerMessage: 4 # images in one message; default 4
      maxBytes: 5242880 # largest image; default 5 MB
      maxBytesPerInput: 20971520 # image bytes in one run and in one model call; default 20 MB, at least maxPerMessage times maxBytes
      maxPendingPerSession: 12 # uploaded images that are in no message yet; default 12
      tokensPerImage: 1600 # estimated tokens per image in the budget; default 1600
  sharing: # read at startup
    live:
      enabled: true # a share may keep updating; default true
      defaultHours: 24 # life of a live share when nobody picks one; default 24
      maxHours: 72 # longest life, in hours; default 72
  retention:
    days: 90 # delete a session this many days after its last change; 0 keeps every session; default 90
    expired: # read at startup
      store: none # keep a session before it is deleted: none or s3; default none
      s3: # used when store is s3; the same settings as attachments.s3
        bucket: ai-chat-sessions # required with s3
        prefix: expired/ # put before every key; default none
  notifications:
    linkPath: /ai-chat # path of the chat page that the notifications link to; default /ai-chat
  attachments: # read at startup
    store: database # where the bytes of images are kept: database or s3; default database
    s3: # used when store is s3; the AWS SDK finds the credentials
      bucket: ai-chat-images # required with s3
      prefix: ai-chat/ # put before every key; default none
      endpoint: https://minio.example.com # an S3-compatible store; leave it out for AWS S3
      region: us-east-1 # default: the region the SDK finds
      forcePathStyle: true # the bucket in the path, as MinIO needs; default false

backend:
  actions:
    # The actions service lists the actions of these plugins. Add the plugins
    # whose actions the chat should offer.
    pluginSources:
      - catalog
      - temporal
```

`aiChat.llm` is the only required block. The backend reads and checks the
whole `aiChat` section at startup, and a wrong value stops it.
`backend.actions.pluginSources` is the setting of Backstage itself; the chat
sees only the actions that the actions service lists for the user. The
`backend.actions.filter` rules of Backstage apply first, then the toolsets of
the chat. An action that declares `secrets` is not offered: a chat cannot
supply them.

**Sharing limits.** `aiChat.sharing.live` is read at startup. `enabled`
(default true) is whether a share may keep updating. `defaultHours` (default 24) is how long a live share lasts when nobody picks a life, and `maxHours`
(default 72) is the longest life. Leave `sharing` or `live` out and these
defaults are used. With `enabled: false` the owner can still share a
snapshot, but not make a live share or give one a new life. Both hour values
must be positive integers, and `defaultHours` must not be greater than
`maxHours`; otherwise the backend does not start.

**Sharing.** The owner of a session shares it, read-only, with a user or a
group from the Share dialog or through the routes `/sessions/{id}/shares`. A
**snapshot** (the default) shows the session up to the moment of the share; the
owner refreshes it to move it on. A **live** share shows what comes next too,
until it expires, and then stays as it was at that moment. The sharee sees the
messages, the plan, the tools that were called with their input, the images of
the messages they see, and the tool output, unless the owner leaves it out; in a
live share the tool output written after the share is left out until the owner
shows it. A tool result that is left out keeps its status with the text "not
shared". The bound of the tool output also applies to what is derived from
tool output: a summary that covers output past the bound, and the note of an
async task past it (its summary, error and link), are left out of the answer
whole, not only hidden in the page. Leaving the tool output out does not leave
out what the messages carry: the sharee still sees their references, with the
entity data read with the owner's permissions, their page and their images.
A sharee does get the summaries inside the bound through the API, which the
page does not show; the usage of the runs is only for the owner. **The sharee sees tool
output that was read with the owner's permissions**, and a group share is seen by whoever is in the group when they
open it. The sharee cannot send a message, decide an approval or change
anything: every such request answers like a session that does not exist. Anyone
who can read a session can copy it into their own session (`POST /sessions/{id}/fork`,
or "Copy to my sessions" in the read-only banner); copying brings the visible
messages, plans, and images in scope as new attachments, together with the
references of those messages (with the entity data that was read with the
owner's permissions) and the page they were sent from, without tool calls or
tool outputs. The copy belongs to the person who made it, and what it holds
cannot be taken back. When the agent of the session is no longer defined, the
copy goes to the default agent. Making, changing, cancelling and copying a share are written to
the auditor (`session-share`, `session-share-update`, `session-share-revoke`,
`session-fork`). A cancel stops every read at once, and a live stream that is
open ends within one poll interval after a cancel or an expiry.

**Images.** `aiChat.llm.images` is the global switch for image attachments:
when `true`, the UI shows the attach button (`GET /input-config`), the backend
accepts PNG, JPEG, WebP and GIF uploads and messages with images (returning 400
when `false`), and images are sent to the default model. Per-model
`aiChat.models.<id>.images` (default `false`) only controls whether images are
sent to that model or replaced with a one-line text placeholder; if an agent
uses a model with `images: false` while `aiChat.llm.images` is `true`, the
attach button is still shown but images are not sent to that model. **When a
model has `images: true`, attached images are sent to its server** as part of
the message, so they leave your organization when the server is outside it.
Leave `images` off (the default) when they must not. The backend stores the
images per session, in its database or a bucket (see below); the owner of the session reads them, and
so does a sharee who sees the message that has the image. Removing an attached
image before sending deletes the pending upload (`DELETE /sessions/{id}/attachments/{attachmentId}`,
audited as `attachment-delete`); any unused image that remains is deleted after
24 hours.

`input.images.tokensPerImage` (default 1600) is how many tokens one image
counts in the context budget. It is an estimate, and it has not been measured
against a real model. Set it for the model you use. Too low, and the input can
pass the context limit of the model; too high, and older images are left out
sooner.

**Where the images are kept.** By default the bytes of the images are in the
database of the plugin. With `aiChat.attachments.store: s3` the backend puts the
bytes of each new image in a bucket of S3 or of an S3-compatible store (MinIO,
the S3 API of Google Cloud Storage); the meta of the image (size, type,
SHA-256, which message uses it) stays in the database. The key of an object is
`<prefix><session id>/<image id>`. The configuration holds no secret: the AWS
SDK finds the credentials (`AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, the
shared files, or the role of the instance or the pod). The role needs
`s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on the keys under the
prefix. The backend still reads the bytes and sends them itself, after the
same checks; the browser never gets a link to the bucket. Images stored before
the change keep their bytes in the database and are read from there; they are
not moved. Requests to the bucket do not wait for ever: a connection that does
not open in 10 seconds, a socket that stays silent for 30 seconds, and a request
that takes more than 120 seconds in all fail, and reading an image for the
model stops as soon as the run is stopped. Going back from `s3` to `database` is not supported: the images in
the bucket can then not be read. An object is written before its row, and
deleted only after its row is deleted: when an image is removed, when an
unused image is cleaned after 24 hours, and when its session is deleted or
expires. An object that cannot be deleted then is logged as a warning and
tried again by the hourly cleaning of the images.

**Use `s3` in production.** The default `database` is for development and
trials, like the `local` builder and publisher of TechDocs; for production, use
`s3`, as TechDocs uses S3 or GCS there. Images make the database and its
backups larger, and in PostgreSQL large values add to the work of vacuum and
of replication. An estimate: 100 users who each send 2 images of 3 MB a day,
with the default `retention.days` of 90, add about 54 GB to the database
(100 × 2 × 3 MB × 90 days). At the default largest image, `maxBytes` of 5 MB,
the same use adds up to 90 GB. Unused uploads are deleted after 24 hours and
do not add to this; a copied session adds its own copies of the images.

**Retention.** A task runs every hour and deletes a session whose last change
is older than `aiChat.retention.days` (default 90; one day is 24 hours),
together with its runs, messages, queued messages and images. The audit log
is kept. A session with a run that has not ended is kept until that run ends.
Pinning or archiving a session does not keep it past the limit; a rename, a
pin, an archive or a change of toolsets does count as a change, and so does a
new message. Set `days` to `0` to keep every session. A session changed
exactly `days` ago is kept.

**Expired sessions.** With `aiChat.retention.expired.store: s3`, the task
first writes each session it deletes to a bucket, as one JSON object with
its runs, messages and queued messages, and deletes the session only once
the object is written. When the write fails, the session stays and the next
hour tries it again. Each write is recorded in the audit log
(`session-expire`). The owner finds these sessions in the **Expired** tab of
the conversation list and reads them, read-only; nothing can be sent to
them, and **Copy to my sessions** makes a new session to go on with. Only
the owner sees them: a share does not carry over. The bytes of the images
are not kept, so an image shows as no longer there. The key of an object is
`<prefix><session id>.json`; the bucket settings and the credentials work as
for `attachments.s3`, and the backend needs `s3:PutObject` and
`s3:GetObject` on the keys. The objects are not deleted by the plugin: use a
lifecycle rule of the bucket for that. An expired session whose object is
gone stays in the list and can no longer be opened. With the default `none`,
nothing is kept.

The write of an object is cancelled when it takes longer than the task allows,
and the session stays for the next hour. An object that the bucket had already
accepted, or one written just before the database refused the delete, can stay
behind; the next run writes the same key again, and the lifecycle rule of the
bucket removes what is left. SQLite has one connection, and the task holds it
while it writes to the bucket, so other requests wait for the writes; a
deployment with traffic uses PostgreSQL for this.

| Setting                                                  | Meaning                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `llm.images`                                             | Global switch for image attachments (`false` by default): controls the attach button, image uploads, and messages with images (rejected with 400 when `false`), and whether the default model reads images. `models.<id>.images` only controls whether images are sent to that model or replaced with a text description. When sent, attached images leave your organization if the model server is outside it. |
| `maxSteps`                                               | Most model calls in one run.                                                                                                                                                                                                                                                                                                                                                                                    |
| `maxToolCallsPerRun`                                     | Most tool calls the model may ask for in one run. A call beyond the limit is answered with "tool call limit" and does not run.                                                                                                                                                                                                                                                                                  |
| `maxToolCallsPerStep`                                    | Most tool calls in one answer of the model. A call beyond it is answered with "tool call limit per step", does not run, and counts toward `maxToolCallsPerRun`.                                                                                                                                                                                                                                                 |
| `readConcurrency`                                        | Read-only calls of one answer that run at the same time. A call that is not read-only runs alone, after the calls before it, and still needs an approval. The results reach the model in the order it asked for them. A read-only call does not wait for an earlier call that went over `toolTimeoutSeconds`.                                                                                                   |
| `toolTimeoutSeconds`                                     | Most seconds of one tool call, at most 600. A call that takes longer gets a timeout result and the run goes on, but the action may still be running. After an action that is not read-only went over its time, the later actions of that answer that are not read-only do not run. `runTimeoutSeconds` still ends the whole run, also during a call.                                                            |
| `runsPerUser`                                            | Runs one user may have going on at the same time (running or waiting for an approval), over all sessions and backends. A message beyond it is refused with 429, and a queue waits.                                                                                                                                                                                                                              |
| `concurrentRunsLimit`                                    | Runs this backend runs at the same time. A message, the last decision, a resume or a continue of the queue that would start one more is refused with 503 `BackendBusy` and `Retry-After` before the run is created, and the page sends it again; a queue that would send its next message waits. `0` runs no run on this backend. Default 10, a provisional value: see "Runs per backend".                      |
| `llm.requestsPerMinute`, `models.<id>.requestsPerMinute` | Most calls of the model per minute, over all backends that share the database (steps, summaries and titles). A call over the limit waits for the next minute.                                                                                                                                                                                                                                                   |
| `llm.reportUsage`, `models.<id>.reportUsage`             | Whether a streamed request asks the server for its token usage. The tokens go to the logs and metrics (see "Observability"). Set it to `false` for a server that refuses the field.                                                                                                                                                                                                                             |
| `llm.provider`, `models.<id>.provider`                   | Named AI SDK factory. Default `openai-compatible`. Other names must be registered with `addModelProvider`.                                                                                                                                                                                                                                                                                                      |
| `models`                                                 | More models by id, with the fields of `llm`. `llm` is the model `default`. An agent names one with `model`; a backend module can add a model with `addModelClient`.                                                                                                                                                                                                                                             |
| `runTimeoutSeconds`                                      | Most seconds of work in one run, at most 600. The tools run with the token of the user, so a run also ends before that token expires (the shortest life that Backstage allows is 10 minutes).                                                                                                                                                                                                                   |
| `context.tokenBudget`                                    | Size of the model input in estimated tokens (one token is a quarter of an ASCII character or one other character). Set it well below the context window of the model.                                                                                                                                                                                                                                           |
| `context.keepRecentSteps`                                | The newest steps that are never shortened or left out.                                                                                                                                                                                                                                                                                                                                                          |
| `input.insert.maxPerRun`                                 | Most messages the user may insert into one run that is going on (at most 20). The model reads an inserted message in its next call, and a run that is about to end reads it first. A run that stops without reading it (a limit, an error, Stop) leaves it marked as not read.                                                                                                                                  |
| `input.queue.maxMessages`                                | Most messages in the queue of one session. A queued message waits for the run to end; when the run ends the normal way (the model answered, no limit stopped it) and the credentials of the user last for another run, the first message starts a new run. After any other end the queue waits until the user continues it.                                                                                     |
| `input.images.maxPerMessage`                             | Most images in one message (`4` by default). Needs `llm.images: true`.                                                                                                                                                                                                                                                                                                                                          |
| `input.images.maxBytes`                                  | Largest image in bytes (`5242880` / 5 MB by default).                                                                                                                                                                                                                                                                                                                                                           |
| `input.images.maxBytesPerInput`                          | Most image bytes sent to the model in one call and across one run (`20971520` / 20 MB by default). Must be at least `maxPerMessage * maxBytes`.                                                                                                                                                                                                                                                                 |
| `input.images.maxPendingPerSession`                      | Most uploaded images in one session not yet in any message (`12` by default). Unused images are deleted after 24 hours.                                                                                                                                                                                                                                                                                         |
| `input.images.tokensPerImage`                            | Estimated tokens one image uses in `context.tokenBudget` (`1600` by default). Set it for the model you use.                                                                                                                                                                                                                                                                                                     |
| `maxToolOutputChars`                                     | The output of an action, and the output of `load_skill`, is cut here, and the cut is stated.                                                                                                                                                                                                                                                                                                                    |
| `toolOutput.<pattern>.redact`                            | Field names whose values become `"[redacted]"` in the output of the matching actions, at any depth, before the output is cut. The hidden values are not stored, streamed or sent to the model. An output nested deeper than 100 levels is not kept: the result is an error.                                                                                                                                     |
| `toolOutput.<pattern>.maxOutputChars`                    | A lower limit than `maxToolOutputChars` for the matching actions (at least 100). When patterns overlap, the smallest limit and every field apply. `update_plan` and `load_skill` are not actions and keep `maxToolOutputChars`.                                                                                                                                                                                 |
| `writesPerMinute`                                        | Most actions that are not read-only one user may run per minute, over all sessions and backends (1 to 10000; no limit when not set). A change over the limit does not run, even after the approval: the result is an error that says so, and the run goes on. Up to twice the limit can run around the turn of a minute.                                                                                        |
| `sharing.live.enabled`                                   | Whether a share may keep updating. Default true. `false` refuses a new live share and a new life for one.                                                                                                                                                                                                                                                                                                       |
| `sharing.live.defaultHours`                              | Hours a live share lasts when nobody picks a life. Default 24. A positive integer, at most `maxHours`.                                                                                                                                                                                                                                                                                                          |
| `sharing.live.maxHours`                                  | Longest life of a live share, in hours. Default 72. A positive integer, at least `defaultHours`.                                                                                                                                                                                                                                                                                                                |
| `retention.days`                                         | Days after the last change of a session before it is deleted, with its runs, messages, queued messages and images. Default 90. `0` keeps every session. A session with a run that has not ended is kept until the run ends. The audit log is kept.                                                                                                                                                              |
| `notifications.linkPath`                                 | The path of the chat page in the app, for the link of the notifications of `aiChatNotificationsModule` (the session id is added to it). Default `/ai-chat`. Starts with `/`; a trailing `/` is dropped.                                                                                                                                                                                                         |
| `retention.expired.store`                                | Where a session goes before the retention deletes it: `none` (default, nothing is kept) or `s3`. With `s3`, the session is written to `retention.expired.s3.bucket` first and deleted only once it is written; its owner reads it in the **Expired** tab.                                                                                                                                                       |
| `retention.expired.s3.*`                                 | `bucket` (required with `s3`), `prefix`, `endpoint`, `region` and `forcePathStyle`, with the same meaning and checks as `attachments.s3.*`. The key is `<prefix><session id>.json`.                                                                                                                                                                                                                             |
| `attachments.store`                                      | Where the bytes of the images are kept: `database` (default) or `s3`. With `s3`, the bytes of new images go to `attachments.s3.bucket` and the meta stays in the database; older images are still read from the database. The credentials come from the AWS SDK, not from the configuration.                                                                                                                    |
| `attachments.s3.bucket`                                  | The bucket of the images. Required when `attachments.store` is `s3`.                                                                                                                                                                                                                                                                                                                                            |
| `attachments.s3.prefix`                                  | Put before the key of every object, as it is (`<prefix><session id>/<image id>`). Default none. Must not start with `/`; at most 512 characters.                                                                                                                                                                                                                                                                |
| `attachments.s3.endpoint`                                | The http or https URL of an S3-compatible store. Leave it out for AWS S3.                                                                                                                                                                                                                                                                                                                                       |
| `attachments.s3.region`                                  | The region of the bucket. Default: the region the AWS SDK finds.                                                                                                                                                                                                                                                                                                                                                |
| `attachments.s3.forcePathStyle`                          | Addresses the bucket in the path instead of the host name, as MinIO needs. Default false.                                                                                                                                                                                                                                                                                                                       |
| `skills.directories`                                     | Directories read at startup; each subdirectory with a `SKILL.md` is a skill whose body `load_skill` reads when called. A relative path starts at the working directory. A missing directory, bad frontmatter, a link out of the directory, or a duplicate id stops the backend.                                                                                                                                 |

When the input is over `tokenBudget`, the old outputs of tools are shortened
to one line first. If that is not enough, the old steps are replaced by a
summary that the model writes, and the page says that earlier content was left
out. The log itself never changes.

### Toolsets and policy

A session offers the actions of the toolsets that are switched on for it. A
new session starts with the toolsets that have `default: true`. The user
switches toolsets on and off in their own session (the **Toolsets** list at the top
of the chat, above the messages), only the ones that you define.

- An action in no toolset is never offered. Without `aiChat.toolsets`, one
  toolset with every action and every MCP tool is on in every session. A
  toolset pattern also matches an MCP tool id (`<prefix>:<name>`). `*` matches
  `:`.
- `policy` takes complete action IDs only; a key with `*` is refused. `deny`
  never runs an action and never offers it. `ask` asks every time. `allow`
  takes effect only for an action that has `readOnly: true` and is not in an
  `egress` toolset; any other action asks for approval, and the backend logs a
  warning when the policy sets such an action to `allow`. An action that is not
  listed runs at once when it only reads, and asks otherwise.
- An action without the `readOnly` attribute counts as not read-only. An MCP
  tool counts as not read-only unless `readOnlyTools` matches its remote name.
- `egress: true` is for actions that send data out of the organization. They
  ask even when they only read.
- Who may use a toolset is the permission `ai-chat.toolset.use` (resource type
  `ai-chat-toolset`, the toolset id). The tools of a toolset the user may not
  use are not offered, the toolset is not listed, and a session cannot switch
  it on. Without the permission framework (`permission.enabled: false`, the
  default of Backstage) everyone may use every toolset.
- **Before you upgrade** with the permission framework on and a default-deny
  policy: allow `ai-chat.toolset.use` (or return CONDITIONAL). Otherwise the
  chat has no tools after the upgrade, and a session made in that time stores
  an empty list of toolsets; the user has to switch them on again.

A permission policy narrows the toolsets with the `isToolset` condition:

```ts
import {
  AuthorizeResult,
  isResourcePermission,
} from '@backstage/plugin-permission-common';
import {
  aiChatToolsetConditions,
  createAiChatToolsetConditionalDecision,
} from '@kwkevinchan/backstage-plugin-ai-chat-backend';

// in handle(request, user) of your PermissionPolicy. `user.info` is
// deprecated; `this.userInfo` is `coreServices.userInfo`, which the module of
// the policy passes to it.
if (isResourcePermission(request.permission, 'ai-chat-toolset')) {
  const info = user && (await this.userInfo.getUserInfo(user.credentials));
  if (info?.ownershipEntityRefs.includes('group:default/sre')) {
    return { result: AuthorizeResult.ALLOW };
  }
  return createAiChatToolsetConditionalDecision(
    request.permission,
    aiChatToolsetConditions.isToolset({ toolsetIds: ['catalog'] }),
  );
}
```

### Agents

Without `aiChat.agents` there is one agent, `default`: the built-in rules plus
`aiChat.systemPrompt`. An entry in `aiChat.agents` is another agent. An entry
whose id is `default` replaces the built-in one. An agent id has at most 64
characters; a longer one stops the backend at startup, and a longer id from a
backend module is refused.

The system prompt of a configured agent is the built-in rules plus that
agent's `systemPrompt`. When the agent omits `systemPrompt`, the installation
`aiChat.systemPrompt` is used instead. The two extra texts are not combined.
`toolsets` names toolsets from `aiChat.toolsets` (or `default`, when no
toolsets are configured); only their tools go to the model, `[]` gives none,
and an agent without `toolsets` has them all. A session may still have
another toolset switched on; it gives no tools to that agent. `skills` chooses the skills the agent offers (see
below); an id that no skill has stops the backend. `planning: required`
gives the agent only the `update_plan` tool in the first step of every run, so
it writes a plan before it does anything else. `model` chooses the model of the
agent's runs and titles: `default` (`aiChat.llm`), a key of `aiChat.models`,
or a model client a module added; an unknown id stops the backend. A wrong
value stops the backend at startup.

Every agent has the read-only built-in `update_plan` tool (`allow` by default;
`policy: { update_plan: deny }` turns it off). Each call replaces the whole plan
(at most 20 steps, each `pending`, `in_progress` or `completed`), the current
plan is in the context of every step, and the chat shows each update as a
checklist.

When skills are registered through `aiChat.skills.directories` (`SKILL.md`) or
`addSkill`,
the prompt lists only each allowed skill's `id` and short `description`; the
full instructions are loaded on demand by the read-only built-in `load_skill`
tool (`allow` by default; `agent.skills` restricts which skills that agent sees,
and omitted means all registered skills).

A backend module can register agents, lifecycle hooks, skills and model
clients (`addModelClient`) through
`@kwkevinchan/backstage-plugin-ai-chat-node`. It depends only on that package.
An agent a module registers receives the same built-in prompt rules as a
configured agent. An id that both the configuration and a module define stops
the backend. `addHook` registers `beforeModelCall`, `beforeToolCall`,
`afterToolCall`, and `onRunEnd` hooks. `beforeToolCall` can tighten the
policy to `ask` or `deny` and never relaxes `ask` to `continue`. A hook that
throws fails closed: `beforeModelCall` fails the run, `beforeToolCall` denies
the call, `afterToolCall` turns the result into an error without the output,
and `onRunEnd` is only logged. `onRunEnd` runs once after the run ended,
with the stored status, and the run does not wait for it. `addModelClient`
adds a model only; an id of the configuration stops the backend. The client
reads the bytes of an image with `opts.readImage`, and the rate limit of
`requestsPerMinute` applies only to the models of the configuration.

`addAgentRuntime(runtime)` registers a pluggable external agent or workflow
runtime referenced by `aiChat.agents.<id>.runtime` (default `harness`) with
optional `runtimeOptions`. An agent using an external runtime cannot set
`toolsets`, `skills`, `model`, or `planning` (fail-fast at startup). External
runtimes reuse permissions, concurrency limits, rate limits, auditing,
`toolOutput` redaction, PostgreSQL `ItemLog` persistence, and safe error
boundaries, and store remote conversation/task pointers in
`ai_chat_external_threads` (not copied on session fork). `GET /sessions/:id/tools`
returns `{ items: [], externalRuntime: true }`, `GET /sessions/:id/runs/:runId/model-inputs`
returns an empty list, and `InsertMessage` (`409 InsertNotSupported`) / image
attachments (`400 ImagesNotSupported`) are rejected unless the runtime declares
those capabilities.

Optional external runtime modules included in this repository:

- **`@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`** (`runtime: a2a`):
  Connects to [Agent2Agent (A2A) Protocol](https://a2a-protocol.org/) servers
  (v0.3 and v1.0) with streaming, `input-required` continuation, cancellation,
  and SSRF protection, plus optional `a2a:send-message` / `a2a:get-task` actions
  (`aiChat.a2a.targets` + `aiChat.asyncTasks.<id>.preset: a2a`). See [plugins/ai-chat-backend-module-a2a/README.md](plugins/ai-chat-backend-module-a2a/README.md).
- **`@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`** (`runtime: workflow-webhook`):
  Sync-first + Async Fallback direct dispatch to HTTP workflow engines (no SSE;
  short runs reply immediately, slow runs hand off to `async.task` cards after
  `syncWaitSeconds`). See [plugins/ai-chat-backend-module-workflow/README.md](plugins/ai-chat-backend-module-workflow/README.md).
- **`@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`** (`runtime: dify`):
  Connects to Dify `/v1/chat-messages` with first-turn `inputs` injection,
  `conversation_id` persistence, blocking/streaming modes, and `/stop`
  cancellation. See [plugins/ai-chat-backend-module-dify/README.md](plugins/ai-chat-backend-module-dify/README.md).

```yaml
aiChat:
  agents:
    deploy-assistant:
      title: Deploy Assistant
      runtime: a2a
      runtimeOptions:
        agentCardUrl: https://agent.example.com
        auth:
          type: bearer
          token: ${A2A_AGENT_TOKEN}
    ops-workflow:
      title: Ops Workflow
      runtime: workflow-webhook
      runtimeOptions:
        endpoint: https://workflows.example.com/hooks/ops
        syncWaitSeconds: 10
        auth:
          type: bearer
          token: ${WORKFLOW_WEBHOOK_TOKEN}
    dify-assistant:
      title: Dify Assistant
      runtime: dify
      runtimeOptions:
        baseUrl: https://api.dify.ai
        apiKey: ${DIFY_APP_API_KEY}
        responseMode: streaming
        entityContextInputKey: backstage_context
```

`addContextProvider` registers a context provider. Before every model call,
each provider returns text for the context of that step, or nothing. The
model gets it after the newest messages, as untrusted data, not as
instructions, and not in the system prompt. The system prompt stays the
agent prompt, the notice about tool output, and the list of skills, so a
prefix cache of the system prompt and the earlier messages stays valid when
the page or the plan changes. The providers come after the built-in ones:
`user` (the entity ref of the user and the refs they own through), `entity`
(a few fields of the entity the session is bound to, read from the catalog as
the user) and `plan` (the current plan). Each
text is cut to 8000 characters, and all of them together to 16000. The loop
waits at most 5 seconds for a provider; when one throws or does not answer,
the model is told that this context is not available, and the run goes on.
The ids `user`, `entity` and `plan`, or a repeated id, stop the backend.

`plugins/ai-chat-backend-module-example` in this repository is a private
example of such a module, to copy from. It registers the agent `guide`, the
skill `getting-started`, the model client `example-echo`, which calls no
server and which no agent uses, and the context provider `docs-site`. It is
not a package to install. The example uses `guide`, so `aiChat.agents.guide`
would also stop the backend.

Any OpenAI-compatible server works, for example a local server: set `baseUrl`
to `http://localhost:11434/v1` and leave out `apiKey`.

When the server sends the reasoning of the model as text, the chat stores it
and shows it to the owner of the session as a closed "Reasoning" block before
the answer. Inside the consecutive tool-call loop of the same turn, that
reasoning is sent back to the model with any opaque `providerMetadata` the
server gave (D-33: native Anthropic Extended Thinking and Gemini Thinking
need the signature, or they answer HTTP 400). Across turns, in a summary, and
in sharing it is left out. A sharee does not see it. Opaque `providerMetadata`
is never sent to the browser. Reasoning that the server sends encrypted or as
an id only is left out.

### TechDocs search

The chat searches TechDocs with the `search:query` action of the Backstage
search backend (`@backstage/plugin-search-backend`). This plugin adds no
search action of its own. Install the search backend with its TechDocs
collator (`@backstage/plugin-search-backend-module-techdocs`), add `search` to
the list you already have in `backend.actions.pluginSources` (the setting
replaces the whole list), and offer the action in a toolset:

```yaml
backend:
  actions:
    pluginSources: [catalog, search] # your list, plus search
permission:
  enabled: true # without it, the search backend does not filter by permission
aiChat:
  toolsets:
    docs:
      title: Docs
      actions: ['search:query']
      default: true
  agents:
    docs:
      title: Docs
      systemPrompt: >-
        Answer from TechDocs. Search with the type techdocs and a pageLimit of
        5. Cite every result you use with a Markdown link to its location.
```

- The action runs as the user who sends the message. The search backend
  removes the documents that user may not read only when `permission.enabled`
  is `true`. A TechDocs document needs `catalog.entity.read` on its entity.
  Without the permission framework, every user finds every document.
- `permission.enabled: true` turns on the permission framework for the whole
  Backstage installation, not only for the search: every plugin then asks the
  permission backend (`@backstage/plugin-permission-backend`) for its
  decisions. Install that backend with a policy that decides
  `catalog.entity.read`.
- `search:query` is read-only, so it runs without approval unless `policy`
  says otherwise. The model sees it as `search_query` (a tool name cannot hold
  `:`).
- The text of a result is the text of one section of a page; the chat reads
  documents from the results. The TechDocs backend has
  `techdocs:get-techdocs-metadata`, which gives the structure of a site, not
  its text. To offer it, add `techdocs` to `backend.actions.pluginSources` and
  the action to a toolset.
- Every result has `document.title` and `document.location`. The location is
  a path (`/docs/...`), and the chat resolves single-`/` Markdown links against
  `app.baseUrl` (same-origin only), so the model can cite `document.location`
  directly. Keep the default `search.collators.techdocs.locationTemplate`:
  it applies to the whole search index, and the search box of the TechDocs
  reader goes to the location as a path inside the app.
- The input schema of the action has recursive `$ref` entries (in `filters`).
  A model server that does not accept `$ref` in a tool schema refuses the
  request.
- An error of the search comes back to the model as
  `Request failed with <status> <text>`, without the error of the search
  engine. A search that does not answer gets a timeout result after
  `toolTimeoutSeconds`, or ends the run at `runTimeoutSeconds` if that comes
  first.
- The output counts against `maxToolOutputChars`. The action returns 10
  results by default (`pageLimit`); when the output is cut, the last results
  and their links are lost, so ask for fewer results, as above.

## The approval model

| The action…                                                                            | The chat…                                                                               |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| has `readOnly: true`, is not in an `egress` toolset, and the policy does not say `ask` | runs it at once, with the credentials of the user, and gives the result to the model    |
| is anything else                                                                       | stores the call, ends the run as waiting, and shows the approval card; **nothing runs** |
| is set to `deny` in the policy                                                         | never offers it, and answers a call of it with "denied"                                 |

The approval card shows the title of the action and its ID, its description,
why it asks (it changes something, or the policy of the administrator asks),
the **exact input** as formatted JSON, and the **Allow** and **Deny** buttons.
Invisible characters in the input are written as `\uXXXX`, with a warning.
After the decision the card shows who decided and when.

Rules that the backend enforces, whatever the model or the browser sends:

- **Approval runs the stored input.** The backend stores the input when the
  model asks for the call. The `decision` route takes no input from the
  request and the run uses the stored one, so the input the user saw is the
  input that runs. Before it runs, the input is checked again against the
  schema the action has now, and the policy is read again: an action that
  changed or that is now denied does not run.
- **A decision is accepted once, and only from the owner.** A unique index of
  the database allows one decision for a call, so two clicks, two tabs or two
  backends cannot run the action twice; the second request gets the first
  answer. Anyone but the owner of the session gets `404`.
- **An action that is not read-only never runs without approval.** The
  attributes come from the actions service, never from the model. A tool result
  cannot cause such an invocation: the model can only ask, and a call that
  needs approval waits.
- **Deny** runs nothing and tells the model that the user refused.
- Several calls in one step are decided one by one. Once every call is
  decided, the allowed ones run in the order the model asked for them.
- A run that waits for a decision holds the session: a new message gets `409`.
  **Stop** ends the waiting run, and its calls do not run.
- A call that is not read-only is recorded as started before it runs. If a
  backend stops while it runs, nobody runs it again: the card shows
  "Result unknown".
- Every approval, denial and invocation of an action that is not read-only
  is recorded with the Backstage [auditor](https://backstage.io/docs/backend-system/core-services/auditor)
  (`tool-call-approve`, `tool-call-deny`, `tool-call-invoke`). The input of
  the call is not copied into the audit log.
- The auditor also records who starts and who stops a run: `run-start` when
  a message starts a run, `run-cancel` when the user stops a run, running or
  waiting for an approval. The meta has the user (`actor`), `sessionId` and
  `runId`, not the text of the message. A run whose start cannot be recorded
  does not start. A stop of a run that has ended already is recorded as
  failed. A message sent from the queue is `queued-message-send`. The end of
  a run is not recorded. Archiving a session also stops a run that waits for
  an approval, and deleting a session removes it: neither writes its own
  event (the retention writes `session-expire` before it removes a session).
- A record that ends as failed carries only the name of the error class, such
  as `Error`, never the message of the error: a database error holds the SQL
  with the text of the user, and the error of a tool holds what the tool wrote.
  The log of the backend may still show the message. The auditor takes the
  actor from an HTTP request, and these events do not run inside one, so the
  user is in the meta (`actor`) and the actor of the auditor is the identity of
  the plugin.
- A tool of an MCP server whose definition changed, or does not match
  `toolHashes`, is recorded as `mcp-tool-change`, with hashes only.

## Observability

The plugin writes one log line for each model call, each tool result and each
run that ends, and records OpenTelemetry metrics through the metrics service of
Backstage (`@alpha`). They hold numbers, ids and fixed words only: no message,
prompt, context, tool input or output, error text of a tool or of the model
server, or user. A failed model call is logged with the name and the HTTP status
of its error only, as its text may repeat what the conversation said.

| Log line     | Fields                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Model call` | `sessionId`, `runId`, `agentId`, `modelId`, `purpose` (`step`, `summary`, `title`), `step`, `durationMs`, `outcome` (`ok`, `empty`, `failed`, `cancelled` (the user stopped the run, the backend shut down or lost the lease), `timeout`), `errorStatus`, `inputTokens`, `outputTokens`, `toolCallsRequested`, `context` (the estimated tokens by part and the counts), `providers` (each context provider with its status and length) |
| `Tool call`  | `sessionId`, `runId`, `agentId`, `step`, `position`, `callId`, `toolId` (`unknown` when the model named a tool that is not offered), `readOnly`, `status`, `reason` (why it was denied: `policy`, `run_limit`, `step_limit`, `hook`, `user`, `earlier_write_timed_out`), `durationMs` (calls that ran), `truncated`                                                                                                                    |
| `Run ended`  | `sessionId`, `runId`, `agentId`, `status`, `endReason`, `stepsUsed`, `toolCallsUsed`, `elapsedSeconds`                                                                                                                                                                                                                                                                                                                                 |

| Metric                             | Type            | Unit             | Attributes                             |
| ---------------------------------- | --------------- | ---------------- | -------------------------------------- |
| `ai_chat.model.duration`           | histogram       | `s`              | `agent`, `model`, `purpose`, `outcome` |
| `ai_chat.model.tokens`             | histogram       | `{token}`        | `agent`, `model`, `purpose`, `type`    |
| `ai_chat.context.tokens`           | histogram       | `{token}`        | `agent`, `part`                        |
| `ai_chat.context_provider.results` | counter         | `{result}`       | `agent`, `provider`, `status`          |
| `ai_chat.tool.calls`               | counter         | `{call}`         | `agent`, `tool`, `status`, `reason`    |
| `ai_chat.tool.duration`            | histogram       | `s`              | `agent`, `tool`, `status`              |
| `ai_chat.model.rate_limit.wait`    | histogram       | `s`              | `model`, `outcome`                     |
| `ai_chat.run.duration`             | histogram       | `s`              | `agent`, `status`, `end_reason`        |
| `ai_chat.run.steps`                | histogram       | `{step}`         | `agent`, `status`                      |
| `ai_chat.run.tool_calls`           | histogram       | `{call}`         | `agent`, `status`                      |
| `ai_chat.run.active`               | up-down counter | `{run}`          | none                                   |
| `ai_chat.run.refused`              | counter         | `{run}`          | none                                   |
| `ai_chat.notification.sent`        | counter         | `{notification}` | `result`, `reason`                     |
| `ai_chat.storage.operations`       | counter         | `{operation}`    | `store`, `op`, `result`                |
| `ai_chat.session.expired`          | counter         | `{session}`      | `kept`, `result`                       |

- The tokens are the ones the model server reports (`reportUsage`); a server
  that reports none leaves them out. The size of the context is the estimate
  the plugin uses for its budget.
- The owner of a session sees one line of usage under the answer of each run
  that ended: the steps, the tool calls, the seconds and, when the server
  reported them, the input and output tokens (the summary call included). A
  sharee does not see it.
- Under that line, "What the model saw" opens what the model got in each step
  of the run: the messages after the summary and the budget, the text of the
  context providers, the tools, and what was left out or shortened. The
  system prompt of the agent is not shown, only its length. The backend
  stores, before each model call, only what the log cannot give again (the
  system prompt, the instructions and the tools once per session, the text
  of the context providers, and which items were left out or shortened), and
  makes the input again from the log when the owner opens it. A sharee does
  not get it.
- The metrics have no session, run, call or user attribute; the log lines do
  have the ids, so a run can be followed there and matched with the auditor
  records by `runId` and `callId`.
- `ai_chat.run.active` is the number of runs of this backend that hold one
  of the places of `concurrentRunsLimit`: starting or running. A run gives its
  place back when its status is written; a run that waits for an approval
  holds none. `ai_chat.run.refused` counts the runs refused with
  `BackendBusy`. Both are per backend: sum them over the backends for the
  cluster.
- `ai_chat.notification.sent` counts expired-run notifications sent by
  `aiChatNotificationsModule` (`result`: `ok`, `failed`, or `timeout`;
  `reason`: `lease_expired` or `shutdown`). `ai_chat.storage.operations`
  counts S3 object operations (`store: s3`, `op`: `put`, `get`, `delete`, or
  `copy`, `result`: `ok` or `failed`) for both images and expired sessions.
  `ai_chat.session.expired` counts sessions processed by retention (`kept`:
  `true` or `false`, `result`: `ok` or `failed`).
- The meter is `backstage-plugin-ai-chat`. Without an OpenTelemetry SDK in the
  backend, the meter does nothing with the metrics and sends nothing; to export them, set up
  OpenTelemetry as the Backstage documentation describes.

### Tracing

The plugin does not create custom OpenTelemetry spans. Following Backstage's
setup, enable OpenTelemetry auto-instrumentation (`instrumentation.js`) at the
backend app level — see the Backstage
[Setup OpenTelemetry](https://backstage.io/docs/tutorials/setup-opentelemetry/)
guide. With auto-instrumentation enabled, HTTP routes, database queries, and
outgoing requests to the model server (`fetch`) produce spans automatically.

## Running several backends

The state of a run is in the database, not in the process, so you can run more
than one backend and restart them.

- A closed tab or a lost connection does not stop a run. It works to the end
  and stores the result; the page shows it when it is opened again.
- Each running run holds a lease in the database, which its backend renews
  every 10 seconds. A run that waits for an approval holds none, so the backend
  that receives the last decision carries it on, also a different one from the
  backend that started it. The action runs once.
- On PostgreSQL, stopping a run reaches the backend that runs it within
  milliseconds (`LISTEN` / `NOTIFY`; the payload is the run id only). The 10
  second heartbeat remains the fallback. SQLite does not use it.
- When a backend shuts down, it takes no new run, gives the running ones up to
  20 seconds, and marks the rest `expired`. It touches only its own runs. This
  happens before the plugins of the backend stop taking requests, so the
  notifications of `aiChatNotificationsModule` can still be sent.
- When a backend dies without a shutdown, another backend marks its runs
  `expired` once the lease has lapsed (30 seconds, checked every 30 seconds).
  The session is free for a new message then.
- The page shows an `expired` run as "The last run stopped before it gave an
  answer." with a button that sends the message again.

The chat is for short conversations. A run does not outlast the token of the
user: its tools run with that token, which is kept in the memory of the
backend that received the request and is never stored, so a run ends within
`runTimeoutSeconds` (at most 600) and before the token expires. Work that
takes longer is an async task: `aiChat.asyncTasks` hands it to an existing
action and returns at once. A Temporal workflow is the usual target
(`preset: temporal`). The progress card follows the task, and the next run
learns the result without the user pressing a button. The user's bearer token
is not written into the task.

### Runs per backend

A run works in the backend that received its request, and it uses memory
there: at each step the backend reads the log of the session and builds the
input of the model, with every image as a base64 data URL. It uses little CPU;
most of the time it waits for the model server. `aiChat.concurrentRunsLimit`
caps the runs of one backend.

- A request that would start a run beyond the limit is refused with 503,
  `BackendBusy` in `error.name` and the header `Retry-After: 3`, before the
  run is created: nothing is written. This is checked for a message, for the
  last decision of a run that waits for an approval (the decision is stored),
  for a resume and for a continue of the queue. A queue that would send its
  next message by itself is paused instead.
- The page waits for `Retry-After` and up to half of it more, at random, and
  sends the same request again, at most three times. Meanwhile it shows "The
  server is busy. Trying again...". The load balancer may give the next try to
  another backend. After the last refusal the page shows "The server is busy.
  Try again in a moment."
- A backend that shuts down answers the same requests with 503 and
  `Retry-After: 1` as well (it takes no new run), and the page sends them again
  the same way. In a rolling deployment, a request that reached the backend
  that was stopping is taken by one that is up, as long as the load balancer
  takes the stopping one out of its rotation within those few seconds. The
  header is also listed in `Access-Control-Expose-Headers`, so a page on
  another origin can read it.
- The places are counted in the process, at the moment a request asks for
  one, so requests that come in at the same time never go over the limit.
  There is no queue across backends and no wait for a place inside one
  backend: another backend could not use the token of the user, and a client
  of a run on another backend gets its stream only by reading the log once a
  second.
- `0` runs no run on this backend; it answers the other routes.

The default of 10 is provisional. It comes from a measurement of the peak
memory of one run, and from the rule

```
concurrentRunsLimit = memory limit of the pod × 0.6 ÷ peak memory of one run
```

Measured on the development backend (Node.js 22, SQLite in memory), with an
OpenAI-compatible fake server that answers every call after a fixed 15 seconds.
For each case a fresh backend started, the sessions were prepared, and then N
runs were sent at the same time; the resident set size (RSS) of the backend
process was read every 50 ms. Peak memory of one run is (peak RSS − RSS before
the runs) ÷ N.

| Case                                    | N   | Peak memory of one run |
| --------------------------------------- | --- | ---------------------- |
| Short session, text only                | 10  | 1.5 MB                 |
| Short session, text only                | 20  | 0.5 MB                 |
| 30 earlier messages of 8,000 characters | 10  | under 1 MB (1)         |
| One image of 1 MB                       | 10  | 7 MB                   |
| Four images of 4.5 MB (18 MB)           | 5   | 95 MB                  |
| Four images of 4.5 MB (18 MB)           | 10  | 93 MB                  |

(1) A lower bound: the memory used to prepare the long sessions was reused by
the runs.

A run costs about five to seven times the bytes of its images, and little
without images. `input.images.maxBytesPerInput` (20 MB by default) caps the
images of one model call, so about 100 MB is the most one run needs with the
default image limits. A pod with a memory limit of 2 GiB gives
2048 × 0.6 ÷ 100 ≈ 12, so 10. Raise the limit when images are off
(`llm.images: false`) or small, and measure with your own sessions: watch
`ai_chat.run.active` and the memory of the pods.

### Deployment

- **No sticky sessions.** The load balancer must not send a user back to the
  same backend: the page sends a refused request again so that another backend
  can take it.
- **Set `requestsPerMinute`** on each model (`llm.requestsPerMinute`,
  `models.<id>.requestsPerMinute`). It is shared by every backend on the
  database; without it the model calls have no limit, whatever the number of
  backends.
- **Set the memory request and limit** of the backend pods, and pick
  `concurrentRunsLimit` from the limit (see "Runs per backend"). Scale on
  memory, not on CPU: a run waits for the model server most of the time and
  uses little CPU.
- **`terminationGracePeriodSeconds`.** On SIGTERM the backend runs its
  before-shutdown hooks; the hook of the chat takes no new run (503), waits up
  to 20 seconds for the runs of this backend, stops the rest and marks them
  `expired`, waits 2 seconds more for those loops, and then up to 10 seconds
  for the `onRunEnd` hooks and the notifications of
  `aiChatNotificationsModule`. That is about 32 seconds, plus what the other
  plugins do; `backend.lifecycle.serverShutdownDelay` runs at the same time.
  Give the pod at least 40 seconds. A longer grace period does not keep a run
  alive: the 20 seconds are fixed, so a run that goes on longer ends as
  `expired` (the page offers to send its message again), whatever
  `runTimeoutSeconds` is. A run that waits for an approval holds nothing and
  any backend carries it on.

## Security notes

- Every route needs the credentials of a signed-in **user**; a service token is
  refused. A user changes only their own sessions. Reading a session uses the
  permission `ai-chat.session.read`: the owner, or someone a share names, can
  read, unless a policy tightens that (see below). Stopping a run uses
  `ai-chat.run.cancel`: the owner only, unless a policy allows more.
- The actions run with the credentials of the user, so the permissions and
  policies of the plugins that own the actions apply as they do on their own
  pages. An MCP tool does not. It uses the headers or environment of
  `aiChat.mcpServers`, which are shared by every user unless a later
  credentials provider supplies a token for the caller. Its output is wrapped
  as untrusted data before the model sees it. A remote read-only hint does not
  make the tool read-only.

### `ai-chat.session.read`

The plugin registers this permission and two conditions, `isSessionOwner` and
`isSharedWith`. What the policy returns changes who can open a session:

1. **DENY** refuses even the owner. A default-deny policy (every permission
   that is not granted is DENY) will make every session open as not found
   after you upgrade, until the policy allows this permission.
2. **ALLOW** does not widen the range. Granting a role ALLOW does not let it
   read every session: the plugin still checks the owner and the shares.
3. **CONDITIONAL** applies only the conditions the policy returned. If the
   policy grants only `isSharedWith`, the owner cannot read their own session.

The permission covers the reads of a session: `GET /sessions/:id`, the stream
of a run, the images, the copy, the queue, the model inputs of a run, and an
expired session (reading it and copying it). A denied read answers `404`, for
the owner too. The lists, `GET /sessions` and `GET /expired-sessions`, leave
out a session that the policy does not let the caller read, so a title or a
preview does not show what the session itself refuses. The page is cut before
the policy leaves sessions out, so a page can hold fewer sessions than `limit`,
even none, and still have a `nextCursor`. It does not stop the
owner from sending messages, deciding approvals or changing, sharing and
deleting their sessions; a policy that has to control those needs a permission
of its own. A sharee's stream of a live share checks the policy
and the groups once, when it starts: a user who leaves the group, or a policy
that changes to DENY, does not stop a stream that is already open; it goes on
until its run ends.

A policy that keeps the default behaviour is an `anyOf` of the two
conditions, with the caller's identity:

```ts
if (isPermission(request.permission, aiChatSessionReadPermission)) {
  return createAiChatConditionalDecision(request.permission, {
    anyOf: [
      aiChatSessionConditions.isSessionOwner({
        userRefs: [userEntityRef],
      }),
      aiChatSessionConditions.isSharedWith({
        subjectRefs: [userEntityRef, ...ownershipRefs],
      }),
    ],
  });
}
```

### `ai-chat.run.cancel`

Stopping a run (`POST /sessions/:id/runs/:runId/cancel`) needs the read of the
session first: a caller who cannot read it gets `404`. Then the plugin asks
`ai-chat.run.cancel`, a permission on the same resource type
(`ai-chat-session`) with the same two conditions:

1. With the permission framework off (`permission.enabled: false`, the
   default of Backstage), only the owner can stop a run. A sharee gets `404`.
2. **ALLOW** of a policy lets everyone who can read the session stop its run,
   for example an administrator who stops a run that hangs. The read is still
   needed: a share, or the conditions of `ai-chat.session.read`.
3. **DENY** refuses even the owner.
4. **CONDITIONAL** applies only the conditions the policy returned.

Sending messages and deciding approvals stay with the owner; this permission
does not change them. With the permission framework on, **ALLOW** also lets a
sharee stop the run of the owner: that is how an administrator stops a run
that hangs, so a policy that wants the owner only must return the condition
below.

**Before you upgrade** with the permission framework on: a policy that returns
ALLOW for every permission lets a sharee stop the run of the owner. To keep
the owner only, return the condition `isSessionOwner`:

```ts
if (isPermission(request.permission, aiChatRunCancelPermission)) {
  return createAiChatConditionalDecision(
    request.permission,
    aiChatSessionConditions.isSessionOwner({ userRefs: [userEntityRef] }),
  );
}
```

- The core of the loop can run no code, reach no file and open no network: its
  only way to act is a tool, which is an action of the actions service. The
  lint rules of the repository keep out the imports of `fs`, `child_process`,
  `vm`, `worker_threads`, `cluster`, `module`, `net`, `http`, `https` and
  `dgram`, `eval` and `new Function`, and the other ways to get a module
  (`require`, `process`, `globalThis`, dynamic `import()`). This is a static
  check of the source, not a sandbox.
- The model reads the result of an action as **data**. The built-in system
  prompt says that a tool result is not an instruction. This reduces
  prompt-injection risk, but the approval card is the control that holds: an
  injected instruction to change something still waits for the user.
- Check the card before you click Allow. The text of the model next to the
  card is not part of the call.
- The output of an action that is stored and sent to the model is cut at
  `maxToolOutputChars`, and the cut is stated. The user sees the same result
  that is stored. The output of an MCP tool is redacted and cut the same way,
  then wrapped in boundary markers before it is stored. Text between those
  markers is data. A transport failure is a short message from this backend
  and is not wrapped.
- When an action fails, the text of its error is the result: the model reads
  it, the log stores it and a sharee who sees tool output sees it. It is only
  cut to 2,000 characters; `toolOutput.<pattern>.redact` applies to the output
  of an action, not to its error. An action must not put secrets in the
  message of an error it throws.
- The system prompt is never in a response of the backend, and the page shows
  a fixed text when the model server fails, not what the server said.
- The API key is `@visibility secret`, goes only into the `Authorization`
  header to the model server, and is not logged. The log has no full prompts.
- The page sends the entity and the path of the page with each message. The
  backend checks both (an entity reference and a path), stores them with the
  message, and tells the model on one line before the text. It is not in the
  system prompt.
- Markdown in answers is rendered without raw HTML or images; links are limited
  to `http:`, `https:` and `mailto:`.
- The messages and the tool results of a session are stored in the database
  of the plugin, readable by whoever can read that database.

See [SECURITY.md](SECURITY.md) to report a problem.

## Try it

The development apps in this repository need no API key: they talk to a
scripted model server and use the catalog actions plus a few development-only
actions on made-up services.

```sh
yarn install
yarn start:fake-llm   # terminal 1: the scripted model, on port 4010
yarn start            # terminal 2: app (legacy) + backend; `yarn start:next` for the new frontend system
```

Open http://localhost:3000, sign in as guest and try:

- `list services`: a read-only action; it runs at once.
- `restart payments`: waits for your approval; Allow runs it.
- `restart search`, then Deny: nothing runs, and the model is told.
- `restart both`: two calls in one step; decide each one, and reload between
  the two to see that the first decision stays.
- `slow restart payments`: an action that takes a few seconds; reload while it
  runs and the page follows it.
- `catalog entities`: reads the catalog.
- `where am I`: open the chat with `/ai-chat?entityRef=component:default/example-payments`
  first, and the model tells you the entity of the page.
- `story`: a long answer that streams word by word. Stop ends a run.

Open **Toolsets** at the top of the chat, above the messages, to switch a toolset off; its actions
are gone from the next step.

### With a real model

```sh
AI_CHAT_BASE_URL=https://api.openai.com/v1 \
AI_CHAT_MODEL=gpt-4o-mini \
AI_CHAT_API_KEY=… \
yarn start
```

### With the Temporal actions

The [Temporal plugin](https://github.com/kwkevinchan/backstage-plugin-temporal)
has a backend module that registers actions to list, read and start workflows
and to signal and update them. Install it next to the Temporal backend plugin,
add `temporal` to `backend.actions.pluginSources`, and the chat can use them:
`temporal:list-workflows` and `temporal:get-workflow` run at once; starting,
signalling and updating wait for the approval. A started workflow comes back
with `workflowUrl`, which the chat shows as a link.

To hand a long workflow off and keep watching it, set `preset: temporal`. The
chat maps `temporal:start-workflow` to a task reference (`workflowId`, `runId`,
`detailUrl` from `workflowUrl`) and returns it immediately. It does not poll
inside that call. `temporal:get-workflow` is the status action. The progress
card is `AsyncTaskResult` from `@kwkevinchan/backstage-plugin-ai-chat-react`
(see that package's README). The worker should use a least-privilege service
account. The chat adds `requestedBy` and `approvedBy` under `args.aiChat` and
discards any values the model supplied for those names next to it. The user's
token is not part of the workflow input. Temporal reads `args` as an argument
list: an object (the usual case) carries `aiChat` inside it; for an array, a
single value or no `args`, the chat appends one object with `aiChat` as the
last argument. With `humanIdentity` on, the call needs a `workflowId`; the chat
refuses it before the approval when the model left it out.

```yaml
aiChat:
  asyncTasks:
    workflows:
      preset: temporal
```

## HTTP API

The routes are under `/api/ai-chat`; the spec is
[`openapi.yaml`](plugins/ai-chat-backend/src/schema/openapi.yaml).

| Route                                                                         | Does                                                                                |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `GET /sessions`, `POST /sessions`                                             | List (`limit`, `cursor`), create                                                    |
| `GET /sessions/:id`                                                           | Read with the items, the run that has not ended, `awaitingDecision` and `resumable` |
| `PATCH /sessions/:id`, `DELETE /sessions/:id`                                 | Change title, pin, archive or toolsets; delete                                      |
| `POST /sessions/:id/runs`                                                     | Send a message and stream the run; `text/event-stream`                              |
| `POST /sessions/:id/runs/:runId/cancel`                                       | Ask a run to stop (`202`)                                                           |
| `POST /sessions/:id/tool-calls/:callId/decision`                              | Allow or deny a waiting call; JSON, or the stream when it was the last one          |
| `POST /sessions/:id/resume`                                                   | Carry on a run whose decisions are all stored (`204` if none)                       |
| `GET /sessions/:id/stream`                                                    | Join a run that is under way (`204` if none)                                        |
| `GET /sessions/:id/shares`, `POST /sessions/:id/shares`                       | List the shares that are not cancelled, share read-only (the owner only)            |
| `PATCH /sessions/:id/shares/:shareId`, `DELETE /sessions/:id/shares/:shareId` | Refresh a snapshot, show or hide tool output, give a live share a new life; cancel  |
| `GET /toolsets`                                                               | The toolsets the user can switch on in a session                                    |
| `GET /expired-sessions`, `GET /expired-sessions/:id`                          | List and read the sessions the retention removed and kept (the owner only)          |
| `POST /expired-sessions/:id/fork`                                             | Copy an expired session into a new session of the owner, without its images         |
| `GET /sessions/:id/tools`                                                     | The tools a session offers now: title, description, `readOnly` (the owner only)     |
| `GET /sessions/:id/async-tasks/:taskId`                                       | One task this session dispatched. Too many reads in a minute return 429             |

The streams are the [AI SDK UI message stream](https://ai-sdk.dev/docs/ai-sdk-ui/stream-protocol)
(`ai@7`): a call that needs approval is a `tool-approval-request`, and the
transient `data-run` part tells the state of the run before the stream ends.
A failed run ends with a fixed error text. The types are in
`@kwkevinchan/backstage-plugin-ai-chat-common`.

## Compatibility

| This plugin | Backstage       |
| ----------- | --------------- |
| `0.1.x`     | 1.56 (`1.56.2`) |

The actions service and the metrics service are `@alpha` in Backstage, so a
Backstage upgrade can break this plugin until it is updated.

## Not in this version

Limits of this version:

- A client can follow a run that is still going on any backend. The backend
  that runs the loop sends the text already written, then the rest of that
  message as it arrives; any subsequent reply in the same run on that stream is
  sent whole when complete. Another backend polls about once a second and sends
  each finished item as one piece without step boundaries between polled items,
  and ends the stream when the run leaves `running` (always reporting
  `"The run stopped."` for `failed` or `expired`). A run that waits for an
  approval, a run that ended, or no run answers `204`.
- A backend that runs `concurrentRunsLimit` runs refuses new ones; there is
  no queue across backends and no wait for a place inside one.
- When the connection of the stream drops while its run still goes on (a
  network change, a laptop that sleeps, a proxy that cuts a long connection),
  the page reads the session, and if the run is still `running` it joins the
  stream again, after 1, 2, 4, 8 and 15 seconds at most five times. The backend
  replays the run from its first item and the page shows it without
  repeating. After the last try the error stays on the screen with what is
  stored; sending a message, a decision or a stop starts a new count. This
  holds on the chat page and in the side panel.
- A summary covers the steps before the newest message of the user. Inside one
  run the old steps are shortened and then left out, never summarized.
- The model server may not report token use, so the size of the input is
  estimated from the characters.
- The entity page tab lists only the current user's sessions (not sessions
  shared with them). The main session list also omits shared sessions; a
  recipient following a live shared run receives completed items on a ~1s poll.
- The plugins pin exact versions of the Vercel AI SDK (`ai@7`, `@ai-sdk/react`,
  `@ai-sdk/openai-compatible`, `@assistant-ui/react`) because their wire and
  provider interfaces can change across patch/minor releases. The plugin is
  pre-release (`0.1.x`): minor versions may change the API.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md). Traditional Chinese:
[README.zh-TW.md](README.zh-TW.md).

## License

[Apache License, Version 2.0](LICENSE).
