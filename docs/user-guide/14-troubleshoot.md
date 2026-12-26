English | [繁體中文](../zh-TW/user-guide/14-troubleshoot.md)

# 14 — Troubleshoot Common Problems

## Goal

From a symptom on the page or in an HTTP response, find the cause and the fix. This page covers four cases:

- The backend returned an error status: 400, 401, 403, 404, 409, 429, 503.
- The stream disconnected.
- A Run does not move.
- The model does not see a tool.

**When to use**

- Users report "the message does not send", "it keeps loading", "the server is busy" or "a tool is missing".
- You write code that calls the HTTP API, and you must know what each error means.

**When not to use**

- The backend does not start: the message names the configuration key that is wrong. Look at "Troubleshooting" on the user guide page of that key, or at the [Configuration Reference](../reference/configuration.md).
- You want the full list of errors of each route: see the [HTTP API Reference](../reference/http-api.md).

## Prerequisites

- You can see the backend log, and if possible the OpenTelemetry metrics. For the list of logs and metrics, see [Observability](../observability.md).
- You can see the status and the body of HTTP responses, with the developer tools of the browser, or with `curl` and the token of a user.
- For the terms, see the [Glossary](../glossary.md): Run, waiting approval, lease, Run marked `expired`, toolset, tool policy, permission.

## Steps

1. **Case A: the backend returned an error status**

   The error body has the Backstage format: `{ "error": { "name", "message" }, "request", "response": { "statusCode" } }`. Look at `error.name` first. It tells apart the different causes of the same status. `error.message` is for people. Do not make code depend on its text. For the full list of names, see the error names in the [HTTP API Reference](../reference/http-api.md).

   | Status | `error.name`                                                                         | Meaning                                                                                                                                                     | Fix                                                                                                                                                                |
   | ------ | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | 400    | `InputError`                                                                         | The body does not obey the rules, or the toolset, Agent or entity in it does not exist. The message is `Invalid request: <field>: <cause>`                  | Change the request as the message says. The ids of toolsets and Agents must be in the configuration                                                                |
   | 400    | `ImagesNotSupported`, `TooManyAttachments`, `TooManyReferences`, `TooManyImageBytes` | Images or references are more than the limit, or the model or the external runtime does not read images                                                     | Read the current limits with `GET /api/ai-chat/input-config`                                                                                                       |
   | 401    | `AuthenticationError`                                                                | The request has no credential                                                                                                                               | Send the Backstage token of the user                                                                                                                               |
   | 403    | `NotAllowedError`                                                                    | The credential is not of a user, for example a service token. Each route accepts only users                                                                 | Use the token of a user. The chat is not for service calls                                                                                                         |
   | 404    | `NotFoundError`                                                                      | The Session, Run, tool call or long task does not exist; or the caller is not the owner; or `ai-chat.session.read` or `ai-chat.run.cancel` did not allow it | Check the id and the signed-in user. The backend does not tell "does not exist" from "no permission", so it does not show whether a Session of another user exists |
   | 409    | `ConflictError`                                                                      | This Session already has a Run that did not end; or the call or the Run is not in the state that the request needs                                          | Wait until the current Run ends, or put the message in the queue                                                                                                   |
   | 429    | `TooManyActiveRuns`                                                                  | The user already has `aiChat.runsPerUser` Runs that did not end (default 3). Runs that wait for approval also count                                         | Wait until Runs in other Sessions end, or decide the approvals that wait. This response has no `Retry-After`                                                       |
   | 429    | `AsyncTaskPollLimited`                                                               | The reads of a long-task status are more than `polling.maxPerMinute`                                                                                        | Wait for `Retry-After: 60`. See [10 — Hand Long Tasks to Temporal or A2A](10-async-tasks.md)                                                                       |
   | 503    | `BackendBusy`                                                                        | The Runs that this backend runs at the same time reached `aiChat.concurrentRunsLimit` (default 10)                                                          | The response has `Retry-After: 3`. The backend did not create a Run. Wait and send again. The load balancer can give it to another backend                         |
   | 503    | `ServiceUnavailableError`                                                            | This backend is shutting down                                                                                                                               | The response has `Retry-After: 1`. Wait and send again                                                                                                             |

   - On a 503, the page waits for `Retry-After` and sends again, at most 3 times. When all tries fail, the page shows `The server is busy. Try again in a moment.`.
   - When `BackendBusy` occurs often, look at the metrics `ai_chat.run.active` and `ai_chat.run.refused`. Then decide to add replicas or to increase `concurrentRunsLimit`.
   - An error that occurs after the stream started does not change the status. The page gets an error message in the stream. The cause of the error does not go to the page. Only the backend log has it, in `A run failed`.

2. **Case B: the stream disconnected**

   - A disconnect does not stop the Run. The Run continues in the backend.
   - While the Run did not end, the page joins the stream again itself: it waits 1 second first, each next wait is two times longer, at most 15 seconds, and it tries at most 5 times. To join again, it uses `GET /api/ai-chat/sessions/<Session id>/stream`. The backend replays from the first record of this Run, and the page does not show anything two times.
   - When 5 tries fail, the error stays on the page, and the page shows the stored content. When the user sends a new message, makes an approval decision or selects stop, the count starts again.
   - When disconnects occur often, check the load balancer or the proxy:
     - The idle timeout must be longer than 15 seconds. The backend sends a `: keep-alive` line every 15 seconds.
     - Do not buffer or compress `text/event-stream`.
   - When joining again returns 204: this Session has no active Run, the Run ended, or it waits for approval. Reload the page to see the result.

3. **Case C: a Run does not move**

   First read the status of the Run with `GET /api/ai-chat/sessions/<Session id>`. Then use this table:

   | Run status                                           | Cause                                                                           | Fix                                                                                                                                                                                                                                                         |
   | ---------------------------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `waiting_approval`                                   | A tool call waits for the decision of the user. No backend runs it now          | Allow or deny on the page. When nobody decides within `aiChat.approvalTimeoutSeconds` (default 86400 seconds), the Run is marked `expired` with the end reason `approval_timeout`                                                                           |
   | `waiting_approval`, but all are decided              | The request stopped after the decision was written and before the Run continued | Call `POST /api/ai-chat/sessions/<Session id>/resume`. The backend continues the Run                                                                                                                                                                        |
   | `running`, and its backend stopped                   | The lease was not renewed                                                       | The lease is 30 seconds. Every 30 seconds, a scheduled task marks such Runs `expired`. Then the Session can start a new Run. With the notifications module, the owner gets a notification. See [13 — Notify About Interrupted Replies](13-notifications.md) |
   | `running`, and no new content for a long time        | The model or a tool is slow                                                     | One model call waits at most `aiChat.llm.timeoutSeconds` (default 120 seconds). One tool call waits at most `aiChat.toolTimeoutSeconds` (default 60 seconds). One Run works at most `aiChat.runTimeoutSeconds` (default 300 seconds)                        |
   | Stop was selected, but the status is still `running` | The stop request did not reach the backend that runs the Run yet                | Stop returns 202. After the loop is told to stop, the backend does not wait for a Step that did not stop in 10 seconds. It writes the Run as `cancelled`                                                                                                    |

   - When a Run reaches `runTimeoutSeconds`, it ends as `completed` with the end reason `timeout`. The time of an approval wait does not count. `timeout` is the Run. A model call that does not answer within `aiChat.llm.timeoutSeconds` fails the Run with `model_timeout` instead.
   - When a Run reaches `maxSteps` or `maxToolCallsPerRun`, it ends as `completed` with the end reason `max_steps` or `max_tool_calls`.
   - When the model reaches its output limit and some text was kept, the Run ends as `completed` with `output_limit`. The text stays. Tool calls in that answer do not run, the queue pauses, and the Session is not given a title. A content filter that kept some text ends as `completed` with `content_filter`, and the same queue and title rules apply. When nothing was kept, the Run fails with `model_output_limit` or `model_content_filter`.
   - A failed model call stores `model_<reason>` (`model_unreachable`, `model_rate_limited`, `model_server_error`, `model_rejected`, `model_invalid_response`, `model_interrupted`, `model_empty`, and the two above) instead of `error`. The page shows a single fixed sentence for that reason with a **Retry** button (which persists after reload). The body of the model server stays in the backend log only as a status code, not as text.
   - When the backend log has `Marked <n> run(s) expired: lease or approval wait timed out`, a scheduled task just marked Runs `expired`.

4. **Case D: the model does not see a tool**

   First list the tools that this Session gives to the model, with `GET /api/ai-chat/sessions/<Session id>/tools`. The model does not get a tool that is not in this list. Check in this order:

   1. Is the plugin that supplies the action in `backend.actions.pluginSources`? The actions service does not list the actions of a plugin that is not in this list.
   2. Does the action match the `actions` of a toolset, and not its `exclude`? The model does not get a tool that is in no toolset.
   3. Is the toolset on in this Session? Only toolsets with `default: true` are on by default in a new Session.
   4. Does the Agent of the Session set `toolsets`? When it does, the model gets only the listed toolsets.
   5. Does the user have the `ai-chat.toolset.use` permission? `GET /api/ai-chat/toolsets` does not list a toolset that the user cannot use.
   6. Does `aiChat.policy` set the tool to `deny`? A tool with `deny` is not listed.
   7. For an MCP tool: is the server connected, does `denyTools` block the tool, and does `toolHashes` list it? See [04 — Connect MCP Servers](04-connect-mcp-servers.md).
   8. When the list is empty and the response has `externalRuntime: true`: the Agent of this Session uses an external runtime, and the external platform decides the tools. See [11 — Connect External AgentRuntimes](11-external-runtimes.md).

   When a tool appears in `GET /api/ai-chat/sessions/<Session id>/tools` with `onDemand: true`, it is listed in the on-demand directory rather than sent natively on the first step; the model loads it via `load_tools` or a Skill with `tools`. See [20 — Manage Many Tools and Bind Tools to Skills](20-manage-many-tools.md).

   When the tool shows but always needs approval: a tool that is not read-only always needs approval, and a tool in a toolset with `egress: true` also always needs approval. This is true also when the tool policy is `allow`. See [03 — Add Backstage Actions as Toolsets](03-add-backstage-actions.md).

## Result

- From the status and `error.name`, you can tell whether the problem is in the request, the permissions, a limit, or the state of the backend.
- You can tell whether a Run waits for the user, waits for a slow model or tool, or lost the backend that ran it.
- You can find, in order, why the model does not see a tool.

## Troubleshooting

| Problem                                                                                                                    | Cause and fix                                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Another user says that they can see a Session, but you get 404                                                             | A Session belongs to the user who created it. You can read a Session that another user shared with you only with the share routes. See [16 — Share and Copy a Conversation](16-share-and-fork.md)                                                                                                                                         |
| Each request gets 403                                                                                                      | The caller uses a service token, or the Backstage auth configuration does not issue user tokens                                                                                                                                                                                                                                           |
| After 429 `TooManyActiveRuns`, messages never send                                                                         | The user left Runs that wait for approval in other Sessions. Decide them, or wait until they are marked `expired` after `approvalTimeoutSeconds`                                                                                                                                                                                          |
| After a deployment, some Runs are marked `expired` with the end reason `shutdown`                                          | At shutdown, the old backend did not finish the Runs in 20 seconds. See [12 — Database, Retention and Multiple Replicas](12-storage-retention-and-replicas.md)                                                                                                                                                                            |
| After an upgrade, the AI stopped answering in the user's language or its Markdown/code formatting changed                  | `aiChat.systemPrompt`, `aiChat.agents.<id>.systemPrompt`, and module-registered Agent `systemPrompt` now replace the built-in system prompt in full instead of appending to it. Copy the built-in rules from [Built-in Prompts Reference](../reference/built-in-prompts.md) in front of your custom instructions if you want to keep them |
| The model calls `load_tools` before using a frequent tool, or you want all tools sent on every step                        | Non-built-in tools are loaded on demand by default. Add frequent tools to `aiChat.toolLoading.alwaysLoad`, bind domain tools in a Skill's `tools`, or set `aiChat.toolLoading.alwaysLoad: ['*']` to restore sending all tools on every step. See [20 — Manage Many Tools and Bind Tools to Skills](20-manage-many-tools.md)               |
| Backend log warns that `aiChat.toolLoading.alwaysLoad` or `hints` matched no tool, or `policy.load_tools: ask` was ignored | Check the pattern spelling against `GET /api/ai-chat/sessions/<Session id>/tools` and verify the action plugin or MCP server is configured. `load_tools` only accepts `allow` or `deny` in `aiChat.policy`; `ask` is ignored (`deny` falls back to sending all tools on every step)                                                       |
| An error that this page does not list                                                                                      | Look up `error.name` in the [HTTP API Reference](../reference/http-api.md). For the warnings and errors in the backend log, see [Observability](../observability.md)                                                                                                                                                                      |

---

Previous: [13 — Notify About Interrupted Replies](13-notifications.md) | Next: [15 — Use the Chat](15-use-chat.md) | Back to [User Guide](README.md)
