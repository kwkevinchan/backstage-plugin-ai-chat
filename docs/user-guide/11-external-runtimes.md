English | [繁體中文](../zh-TW/user-guide/11-external-runtimes.md)

# 11 — Connect External AgentRuntimes

## Goal

Hand each Run of one Agent to an external platform, which answers instead of the built-in loop. The plugin has three optional backend modules. Each module registers one AgentRuntime:

| `runtime`          | Package                                                         | Other side                                                   |
| ------------------ | --------------------------------------------------------------- | ------------------------------------------------------------ |
| `a2a`              | `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a`      | An Agent that implements the Agent2Agent (A2A) protocol      |
| `workflow-webhook` | `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow` | A workflow engine or your own webhook that accepts HTTP POST |
| `dify`             | `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`     | The `/v1/chat-messages` API of a Dify App                    |

Sessions, Runs, records, leases, the response stream and stop work the same as with the built-in loop. The difference: the external platform decides the model, the tools and the approvals.

**When to use**

- Your organization already has an Agent or a workflow with its own model and tools. You want to talk to it in Backstage, on the same chat page.
- You want the Sessions to stay in the Backstage database, under the Backstage permissions, sharing and retention.

**When not to use**

- You want Backstage actions, MCP tools, tool policies or approvals: an Agent with an external runtime cannot set `toolsets`, `skills`, `model` or `planning`. Use the built-in loop. See [02 — Configure Agents](02-configure-agents.md).
- You want to hand out only one long job, and the built-in loop still answers the rest of the Session: use a long task. See [10 — Hand Long Tasks to Temporal or A2A](10-async-tasks.md).
- Users must insert messages while a Run is active (`InsertMessage`): none of the three runtimes supports mid-run insertion. For image attachments, only `a2a` supports inbound images when `runtimeOptions.images: true` is set and the remote Agent Card declares `image/*` in `defaultInputModes`.

## Prerequisites

- You completed [01 — Install and Connect a Model](01-install-and-connect.md). The built-in `aiChat.llm` must still be set.
- You have the HTTPS URL of the external platform and the credential that it needs. Keep the credential in an environment variable.
- For the terms, see the [Glossary](../glossary.md): Agent, AgentRuntime, built-in loop, Run.

## Steps

### Common steps

1. In `packages/backend`, install the module that you use, and register it in `packages/backend/src/index.ts`. Add each module after `@kwkevinchan/backstage-plugin-ai-chat-backend`:

   ```bash
   yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a
   ```

   ```ts
   backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
   backend.add(
     import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a'),
   );
   ```

   The package names of the other two modules are in the table above. You install and register them in the same way.

2. Decide where users use this Agent:

   - The built-in chat page, floating panel and entity tab always use the `default` Agent when they create a Session. To use an external runtime on these pages, set `aiChat.agents.default` to the Agent with the external runtime.
   - For another Agent id, your code must send `agentId` in the body of `POST /api/ai-chat/sessions`.

3. Set `runtime` and `runtimeOptions` as one of the three sections below shows. The backend checks the fields of `runtimeOptions` only when each Run starts. When a field is wrong, the backend starts as usual, but that Run fails.

4. Restart the backend, and send a message on the chat page.

### A2A

The A2A runtime connects to an A2A Agent with the official `@a2a-js/sdk`. It supports v0.3 (`/.well-known/agent-card.json`, `message/stream`) and v1.0 (`SendStreamingMessage`, `A2A-Version: 1.0`).

1. Configure the Agent:

   ```yaml
   aiChat:
     a2a:
       # Required only when any A2A agent or target uses auth.type: oauth2-user.
       oauth:
         encryptionKey: ${A2A_OAUTH_ENCRYPTION_KEY}
     agents:
       default:
         title: Deploy Assistant
         runtime: a2a
         runtimeOptions:
           agentCardUrl: https://agent.example.com
           auth:
             type: bearer
             token: ${A2A_AGENT_TOKEN}
           streaming: true
           cardCacheTtlSeconds: 300
           syncWaitSeconds: 60
           images: false
   ```

   - `agentCardUrl` is required. It is the base URL of the Agent, or the full Agent Card URL. When the path ends with `.json`, the backend uses it as the full Agent Card URL.
   - `agentCardPath`: the path of the Agent Card when `agentCardUrl` is a base URL. When it is not set, the backend uses the default path of the SDK.
   - `auth.type` supports five modes. `runtime: a2a` takes all five; `a2a:*` Actions take all but `oauth2-token-exchange`:
     - `bearer`: static `Authorization: Bearer <token>`.
     - `apiKey`: static API key in `headerName` (default `X-API-Key`).
     - `oauth2-client-credentials`: M2M OAuth 2.0 `client_credentials` with caching, single-flight refresh, and reactive 401 retry.
     - `oauth2-token-exchange`: RFC 8693 OAuth 2.0 Token Exchange using the signed-in user's IdP token (`audience` required; inherits `aiChat.tokenExchange` defaults or per-target overrides). Fails closed when no user IdP token is available. Only for `runtime: a2a`: Backstage Actions cannot pass the user's IdP token, so an `aiChat.a2a.targets` entry with this type stops the start of the backend.
     - `oauth2-user`: per-user OAuth 2.1 Authorization Code + PKCE with Agent Card `securitySchemes.oauth2SecurityScheme` / `oauth2MetadataUrl` discovery (or static overrides), `expectedIssuer` and RFC 9207 `iss` verification, AES-256-GCM encrypted token storage, per-`(targetId, userRef)` single-flight refresh, and RFC 7009 best-effort revocation. Fails closed when the user has not authorized and prompts them with an in-chat authorization card.
   - `streaming` is `true` by default. The backend uses streaming only when the Agent Card also declares streaming. With `false`, the backend always uses synchronous `SendMessage`.
   - `cardCacheTtlSeconds` is how many seconds the Agent Card stays in the cache (0 or positive; default 300).
   - `syncWaitSeconds` caps how long the runtime waits synchronously (including one `resubscribeTask` attempt when a stream closes while still `WORKING`/`SUBMITTED`) before handing off to an `async.task` progress card (default 60).
   - `asyncTaskSource` and `detailUrlTemplate` customize the handoff progress card when a long-running task exceeds `syncWaitSeconds`.
   - `images`: when `true` and the Agent Card declares `image/*` in `defaultInputModes`, forwards user image attachments as A2A `raw` file parts.

2. Know what the backend sends. Each Run sends the user message text (plus image `raw` parts when `images: true` is enabled and supported). `metadata` has:

   - `backstageUserRef`: the entity ref of the user. The `a2a:send-message` action takes it from the credentials of the caller; it refuses `metadata` keys that start with `backstage` or `aiChat`, and an `aiChat.requestedBy` other than the caller. The Backstage token of the user is never forwarded directly (only `oauth2-token-exchange` exchanges the user's IdP token for an audience-scoped downstream token).
   - `backstageSessionId`, `backstageAgentId`.
   - `backstageEntityRef`, `backstagePagePath`: only when the Session is bound to an entity, or the request has a page.
   - `backstageEntitySummary`: only in the first message. It has the title and the description of the entity.
   - `backstageReferences`: `@` referenced catalog entity summaries (also appended as bounded context text for the agent).

3. Know how the backend reads the response:

   - Text parts become the reply of the Agent.
   - Streaming `artifactUpdate` chunks (`append` / `lastChunk`) are merged per `artifactId` within a bounded buffer before emission.
   - Text/JSON `raw` parts are decoded and passed through `aiChat.toolOutput` / `aiChat.maxToolOutputChars` (`a2a:artifact`).
   - Binary `raw` parts (such as PNG/JPEG/WebP/GIF images or PDFs) up to 5 MB are persisted in the host `AttachmentStore` (never raw base64 in session items) and rendered as a pinned `a2a:artifact` card: raster images show a safe inline preview and all binary artifacts offer an authenticated download through `GET /api/ai-chat/sessions/:id/attachments/:attachmentId` (non-images are served with `Content-Disposition: attachment`, `nosniff`, and sandbox CSP). When no `AttachmentStore` is attached, binary parts degrade to a `{ filename, mediaType, bytes }` metadata note. A file over 5 MB is not stored in part; the note says that it exceeds the size limit.
   - The backend stores the external thread pointer (`contextId` and `taskId`) per Session in `ai_chat_external_threads` (not copied when forking a Session).
   - When a task stops in `input-required`, the next user message sends that `taskId` to continue the same task.
   - When a task enters `auth-required` (`TASK_STATE_AUTH_REQUIRED`) or an `oauth2-user` target has no valid token, the backend preserves `externalTaskId` and renders a pinned **Authorization required** card (`a2a:auth-required`). The card has the **Authorize & continue** button only for an `oauth2-user` agent. Clicking it starts `/api/ai-chat/a2a/targets/:targetId/oauth/start` with `externalTaskId`; upon returning from `/api/ai-chat/a2a/oauth/callback` (`?a2aAuthConnected=`), the chat cleans the URL and automatically continues the paused task with its preserved `externalTaskId`. When the remote agent has no task yet, the chat sends your question again instead. Callback failures (`?a2aAuthError=`) show a dismissible alert banner.
   - The A2A runtime sends `returnImmediately: false` so it receives the full turn response; by contrast, the `a2a:send-message` Backstage action (used for long tasks in [10 — Hand Long Tasks to Temporal or A2A](10-async-tasks.md)) dispatches with `returnImmediately: true`.
   - When a task ends as `FAILED` or `REJECTED`, the remote status reason is sanitized, secret-scrubbed, capped at 500 characters, and surfaced on the failed Run.

4. On stop, the backend sends `cancelTask` once for a task that did not end. If the other side refuses, the local result does not change: the Run ends as `cancelled`.

### Workflow webhook

The workflow webhook runtime sends a POST to one HTTP endpoint, without streaming. When the workflow answers within `syncWaitSeconds`, the answer goes directly into the Session. When it is too late, the answer becomes a long-task progress card, and the Run ends at once.

1. Configure the Agent:

   ```yaml
   aiChat:
     agents:
       default:
         title: Ops Workflow
         runtime: workflow-webhook
         runtimeOptions:
           endpoint: https://workflows.example.com/hooks/ops
           syncWaitSeconds: 10
           source: ops-engine
           detailUrlTemplate: https://workflows.example.com/runs/{taskId}
           auth:
             type: apiKey
             apiKey: ${WORKFLOW_WEBHOOK_KEY}
             headerName: X-API-Key
   ```

   - `endpoint` is required.
   - `syncWaitSeconds` is how many seconds the backend waits synchronously. It is a positive number. The default is 10.
   - `source` is the source id on the progress card. The default is `workflow-webhook`.
   - `{taskId}` in `detailUrlTemplate` becomes the URL-encoded task id. The result is the **Open details** link of the card. When the response has `detailUrl`, the backend uses the value of the response.
   - The fields of `auth` are the same as for A2A.

2. Know what the backend sends. The body is JSON, with `Content-Type: application/json`:

   | Field                                      | Content                                                                  |
   | ------------------------------------------ | ------------------------------------------------------------------------ |
   | `sessionId`, `runId`, `agentId`            | The ids of this Run                                                      |
   | `isFirstTurn`                              | Whether this is the first message of the Session                         |
   | `userEntityRef`                            | The entity ref of the user. The token of the user does not go out        |
   | `message.text`                             | The text of the user message                                             |
   | `context`                                  | `sessionEntityRef`, `page`, `entitySummary`, `references`, only when set |
   | `externalConversationId`, `externalTaskId` | The values that the last response gave, only when set                    |

3. Know how the backend reads the response:

   | Response                                                                                                                                                        | Result                                                                                                   |
   | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
   | Not 2xx                                                                                                                                                         | The Run ends as `failed`                                                                                 |
   | 2xx, the type is not JSON                                                                                                                                       | The text of the body becomes the reply                                                                   |
   | JSON, `status` is `failed`, `error`, `canceled` or `cancelled`                                                                                                  | The Run ends as `failed`                                                                                 |
   | HTTP 202, or `status` is `submitted`, `pending`, `queued`, `accepted`, `working`, `running`, `in_progress`, `in-progress`, `input-required` or `input_required` | It becomes a progress card. The task id is `taskId` or `externalTaskId`. When neither is set, the Run id |
   | Other JSON                                                                                                                                                      | `text`, `answer` or `reply` becomes the reply. `artifact` and `artifacts` each become one record         |
   | No response when `syncWaitSeconds` ends                                                                                                                         | The backend stops the request. It becomes a progress card with the status `working`                      |

   - A JSON response can have `externalConversationId`, `externalTaskId`, `awaitingInput` and `state`. The backend remembers them. The next message sends `externalConversationId` and `externalTaskId` back.
   - When `syncWaitSeconds` ends, the backend closes the HTTP connection. The workflow engine must continue after the caller disconnects.

4. Show the progress card. The tool id of the card is `workflow-webhook:dispatch-task`. Register `AsyncTaskResult` with this id, as step 6 of [10 — Hand Long Tasks to Temporal or A2A](10-async-tasks.md) shows.

   - At first, the card shows the status and the summary of the handoff.
   - The backend updates the status with the `statusAction` of a source only when `aiChat.asyncTasks` has a source whose id is the same as `source`. Without it, the card always shows the status of the handoff.

5. On stop, the backend does not tell the endpoint. The Run ends locally as `cancelled`.

### Dify

The Dify runtime calls `POST <baseUrl>/v1/chat-messages` of a Dify App.

1. Configure the Agent:

   ```yaml
   aiChat:
     agents:
       default:
         title: Dify Assistant
         runtime: dify
         runtimeOptions:
           baseUrl: https://api.dify.ai
           apiKey: ${DIFY_APP_API_KEY}
           responseMode: streaming
           entityContextInputKey: backstage_context
           defaultInputs:
             team: platform
   ```

   - `baseUrl` is required. The backend removes a `/` at the end.
   - `apiKey` is required. It is the API key of the Dify App, and goes out as `Authorization: Bearer <apiKey>`. It is a secret field.
   - `responseMode` is `streaming` or `blocking`. The default is `streaming`.
   - `entityContextInputKey`: in the first message, the backend writes the entity ref, the page path, the entity description and the references as one text, and puts it in this variable of the Dify `inputs`. When it is not set, the backend does not put it.
   - `defaultInputs`: fixed keys and values that the backend merges into `inputs` in the first message. The values must be strings.

2. Know what the backend sends:

   - `query`: the text of the user message.
   - `inputs`: has content only in the first message. Dify reads `inputs` only in the first message of a conversation.
   - `conversation_id`: the value that Dify returned last time. In the first message, it is an empty string.
   - `user`: the entity ref of the user.
   - `response_mode`: the value of `responseMode`.

3. Know how the backend reads the response:

   - `streaming`: the `answer` of `message` and `agent_message` events becomes the reply. The `thought` of `agent_thought` events becomes the reasoning. An `error` event makes the Run fail.
   - `blocking`: the `answer` of the response becomes the reply.
   - The backend remembers `conversation_id`. The next message of the same Session sends the same value.
   - When the HTTP status is not 2xx, the Run ends as `failed`.

4. On stop, the backend sends `POST <baseUrl>/v1/chat-messages/<task_id>/stop` once. A failure only writes a warning, and the Run ends as `cancelled`.

## Result

- After the user sends a message, the Run starts as usual. The page shows the reply of the external platform while it arrives.
- The URLs of all three runtimes go through the same SSRF check:
  - Only `https:` is allowed by default.
  - A URL cannot have a user name or a password.
  - The host cannot be `localhost`, `.local`, `.internal`, a cloud metadata address or a private network. The backend checks again after the DNS lookup.
  - The backend follows at most 3 redirects, and checks each again. A redirect to another origin does not carry the credential.
  - A2A also checks each interface URL that the Agent Card lists.
- In `runtimeOptions`, `allowHttp: true` allows `http:`, and `allowPrivateNetwork: true` allows loopback and private networks. Both are `false` by default. Turn them on only in a controlled development or test environment.
- `GET /api/ai-chat/sessions/<Session id>/tools` returns an empty list with `externalRuntime: true`.
- A message with images gets 400 `ImagesNotSupported` unless the runtime supports images (`a2a` with `images: true` and an Agent Card declaring `image/*`). Inserting a message while a Run is active — directly or from the queue — gets 409 `InsertNotSupported`.
- When `aiChat.llm.requestsPerMinute` is set, it also limits the Runs of external runtimes. Each runtime has its own count.
- When the external platform fails, the Run ends as `failed`. Unexpected errors keep a generic message and log details with credentials masked; explicit A2A `FAILED`/`REJECTED` reasons are sanitized, secret-scrubbed, capped at 500 characters, and surfaced.

The `runtimeOptions` keys on this page:

| runtime                   | Key                     | Default             | Description                                                                  |
| ------------------------- | ----------------------- | ------------------- | ---------------------------------------------------------------------------- |
| `a2a`                     | `agentCardUrl`          | None, required      | The base URL or the full Agent Card URL                                      |
| `a2a`                     | `agentCardPath`         | Default path of SDK | The path of the Agent Card                                                   |
| `a2a`                     | `streaming`             | `true`              | Use streaming when the Agent Card supports it                                |
| `a2a`                     | `cardCacheTtlSeconds`   | 300                 | The seconds that the Agent Card stays in the cache                           |
| `a2a`                     | `syncWaitSeconds`       | 60                  | Max synchronous wait seconds before handing off a `WORKING`/`SUBMITTED` task |
| `a2a`                     | `asyncTaskSource`       | Not set             | Optional async task source id for long-running handoff cards                 |
| `a2a`                     | `detailUrlTemplate`     | Not set             | Optional task detail URL template (`{taskId}`)                               |
| `a2a`                     | `images`                | `false`             | Forward user image attachments when the Agent Card declares `image/*`        |
| `workflow-webhook`        | `endpoint`              | None, required      | The URL that accepts the POST                                                |
| `workflow-webhook`        | `syncWaitSeconds`       | 10                  | The seconds of the synchronous wait                                          |
| `workflow-webhook`        | `source`                | `workflow-webhook`  | The source id of the progress card                                           |
| `workflow-webhook`        | `detailUrlTemplate`     | Not set             | The template of the card link                                                |
| `dify`                    | `baseUrl`               | None, required      | The base URL of the Dify API                                                 |
| `dify`                    | `apiKey`                | None, required      | The API key of the Dify App. A secret field                                  |
| `dify`                    | `responseMode`          | `streaming`         | `streaming` or `blocking`                                                    |
| `dify`                    | `entityContextInputKey` | Not set             | The name of the `inputs` variable for the context                            |
| `dify`                    | `defaultInputs`         | Not set             | Fixed keys and values merged into `inputs` in the first message              |
| `a2a`, `workflow-webhook` | `auth`                  | Not set             | `bearer`/`apiKey` (both), plus OAuth 2.0/2.1 enterprise modes on `a2a`       |
| All three                 | `allowHttp`             | `false`             | Allow `http:`                                                                |
| All three                 | `allowPrivateNetwork`   | `false`             | Allow loopback and private networks                                          |

For all the keys, see the [Configuration Reference](../reference/configuration.md).

## Troubleshooting

| Problem                                                                                                             | Cause and fix                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The backend does not start, with `aiChat.agents.<id>.runtime: unknown runtime <runtime>`                            | The module is not installed or not registered. See common step 1                                                                                                                                                                                  |
| The backend does not start, with `aiChat.agents.<id>: external runtime <runtime> cannot be combined with toolsets`  | The Agent with an external runtime sets `toolsets`, `skills`, `model` or `planning`. Remove these fields                                                                                                                                          |
| Each Run fails, and the backend log has only `External agent runtime turn failed`                                   | `runtimeOptions` is wrong. For example, `agentCardUrl`, `endpoint`, `baseUrl` or `apiKey` is missing, or `auth` has no credential. The backend checks the fields when the Run starts                                                              |
| The backend log has `A2A runtime turn failed`, `Workflow webhook runtime turn failed` or `Dify runtime turn failed` | The call to the external platform failed. `error` in the log is the cause with the credentials masked. `endpoint` is the URL without the query string. When the cause says `targets a blocked ...` or `must use https`, the SSRF check stopped it |
| The A2A log gives the cause `A2A Agent Card does not declare any supported interface`                               | The Agent Card lists no interface. Check that `agentCardUrl` and `agentCardPath` point to the Agent Card                                                                                                                                          |
| The reply of the A2A Agent shows all at once, not word by word                                                      | `streaming` is `false`, or the Agent Card does not declare streaming                                                                                                                                                                              |
| The workflow webhook always becomes a progress card                                                                 | The workflow did not answer within `syncWaitSeconds`, or it returned 202 or an in-progress `status`. To answer directly, increase `syncWaitSeconds`, or let the workflow answer first and do the work in the background                           |
| The progress card of the workflow webhook does not update                                                           | See step 4 of Workflow webhook: `aiChat.asyncTasks` must have a source whose id is the same as `source`                                                                                                                                           |
| The context for Dify has no effect                                                                                  | The backend sends `inputs` only in the first message. Check that `entityContextInputKey` is a variable name that the Dify App defines                                                                                                             |
| The Agent with the external runtime does not show on the chat page                                                  | The built-in pages always use `default`. Set the external runtime in `aiChat.agents.default`, or send `agentId` from your own code when it creates a Session                                                                                      |

---

Previous: [10 — Hand Long Tasks to Temporal or A2A](10-async-tasks.md) | Next: [12 — Database, Retention and Multiple Replicas](12-storage-retention-and-replicas.md) | Back to [User Guide](README.md)
