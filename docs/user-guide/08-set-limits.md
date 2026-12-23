English | [繁體中文](../zh-TW/user-guide/08-set-limits.md)

# 08 — Set Run Limits

## Goal

Limit how much one Run can do, how long it runs, and how long its outputs are. Also limit how many Runs can be active at the same time. You set three levels of limits:

- Inside one Run: the Steps, the tool calls, the timeouts, and the length of tool outputs.
- One user: how many Runs that have not ended the user can have at the same time.
- One backend: how many Runs it runs at the same time.

Each limit has a default value. This guide tells what the backend does and what the user sees when a limit is reached.

**When to use it**

- The model keeps calling tools and does not stop, and you want it to stop sooner (`maxSteps`, `maxToolCallsPerRun`).
- Some actions are slow, or often do not answer (`toolTimeoutSeconds`).
- The output of a tool is very large and fills the model input (`maxToolOutputChars`, `toolOutput`).
- The memory of the backend or the quota of the model server is limited, and you want to limit the Runs that are active at the same time (`concurrentRunsLimit`, `runsPerUser`).

**When not to use it**

- To limit writes per minute, or the approval wait: see [06 — Set the Tool Policy, Approvals, and the Write Limit](06-tool-policy-and-approvals.md).
- To limit the model calls per minute: use `aiChat.llm.requestsPerMinute`. See the [Configuration Reference](../reference/configuration.md).
- To limit what the model gets from a long Session: use `aiChat.context`. See the [Configuration Reference](../reference/configuration.md).
- To limit the images, references, inserted messages, and the queue of a message: see [09 — Set Image Attachments and Message Input Limits](09-attachments-and-input.md).

## Prerequisites

- You completed [01 — Install and Connect a Model](01-install-and-connect.md).
- For the terms, see the [Glossary](../glossary.md): Run, Step, waiting approval, tool result.

## Steps

1. Set the limits inside one Run. These values are the defaults:

   ```yaml
   aiChat:
     maxSteps: 10
     maxToolCallsPerRun: 30
     maxToolCallsPerStep: 8
     readConcurrency: 4
   ```

   - `maxSteps`: the most model calls in one Run. Each call is one Step. Summaries and titles also call the model, but they are not Steps.
   - `maxToolCallsPerRun`: the most tool calls that the model can ask for in one Run.
   - `maxToolCallsPerStep`: the most tool calls that the model can ask for in one answer. The backend refuses the extra calls, and they still count toward `maxToolCallsPerRun`.
   - `readConcurrency`: the read-only calls of one answer that run at the same time. A call that is not read-only always runs alone.
   - A Run starts when the user sends a message. A Run that continues after an approval is the same Run. So the Steps and tool calls before and after the approval count together.

2. Set the time limits:

   ```yaml
   aiChat:
     toolTimeoutSeconds: 60
     runTimeoutSeconds: 300
   ```

   - `toolTimeoutSeconds`: the most seconds for one tool call. An integer from 1 to 600.
   - `runTimeoutSeconds`: the most seconds that one Run can work, without the time that it waits for approval. The working time includes retries, the waits between them, and the wait for the per-minute limit. An integer from 1 to 600.
   - `aiChat.llm.maxRetries` and `aiChat.models.<id>.maxRetries`: how many times a failed request that has produced no output yet is retried. An integer from 0 to 5. The default is 2, so a request is sent up to 3 times. When the gateway is fully down, the request volume can be up to 3 times. Set `maxRetries: 0` to keep one attempt. Each retry takes another `requestsPerMinute` turn. A step still counts as one step. Embeddings, and model calls that memory or knowledge modules make through `AiChatModelsHandle`, are not retried. External runtimes are not covered. A failed attempt may still be billed by the model server. Token usage is the last usage the server reported.

   ```yaml
   aiChat:
     llm:
       maxRetries: 2
   ```

   - The maximum of 600 seconds is the shortest token life that the Backstage setting `auth.backstageTokenExpiration` allows. The tools run with the token of the user, so a Run must not live longer than the token.
   - `aiChat.approvalTimeoutSeconds` limits the approval wait separately. See 06.

3. Set the limits for users and backends:

   ```yaml
   aiChat:
     runsPerUser: 3
     concurrentRunsLimit: 10
   ```

   - `runsPerUser`: the most Runs that have not ended that one user can have at the same time. All Sessions count together, and all backends that share one database also count together. A Run that waits for approval also counts.
   - `concurrentRunsLimit`: the Runs that this backend runs at the same time. Each backend counts by itself. No backend runs a Run that waits for approval, so such a Run does not take a place.
   - `concurrentRunsLimit` can be 0. With 0, this backend runs no Run and only answers the other routes.
   - The default value of `concurrentRunsLimit`, 10, is provisional. Change it for the memory of the backend and the load of the model server.

4. Set the length of tool outputs:

   ```yaml
   aiChat:
     maxToolOutputChars: 20000
     toolOutput:
       'catalog:*':
         maxOutputChars: 5000
       'dev-actions:list-services':
         maxOutputChars: 2000
         redact: [serviceUrl]
   ```

   - `maxToolOutputChars`: the most characters that the backend keeps from each tool output. This includes Backstage actions, MCP tools, and `load_skill`. At least 100.
   - A key of `toolOutput` is a tool id pattern. `*` matches any characters. `maxOutputChars` is an integer from 100 to `maxToolOutputChars`.
   - If more than one pattern matches the same tool, the smallest `maxOutputChars` applies, and all `redact` fields apply.
   - The values of the fields in `redact` become `"[redacted]"`. The backend does not store the original values or send them to the model.
   - A key of `toolOutput` must not be `update_plan` or `load_skill`.

5. Restart the backend. If a value does not follow the rules, the backend stops at startup, and the message names the wrong key. For example:

   ```text
   aiChat.maxToolOutputChars must be an integer of at least 100, got 50
   ```

## Result

When a limit is reached, the backend does this:

| Limit                              | What the backend does                                                                                                                                                                                       | What the user or the client sees                                                                                                                                             |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `maxSteps`                         | It does not call the model again. The Run ends with the status `completed` and the end reason `max_steps`. All tool calls of the last Step have a result                                                    | The tool results that ran stay in the Session. The backend does not write an extra answer                                                                                    |
| `maxToolCallsPerRun`               | The extra calls do not run. The result is `denied`, and the reason is `run_limit`. When no calls are left, the backend does not call the model again, and the Run ends with the end reason `max_tool_calls` | The card shows `Blocked: call limit for this run.`                                                                                                                           |
| `maxToolCallsPerStep`              | The extra calls of the same answer do not run. The result is `denied`, and the reason is `step_limit`. The other calls continue as usual                                                                    | The card shows `Blocked: tool call limit for this step.`                                                                                                                     |
| `toolTimeoutSeconds`               | The result of the call is `timeout`. The model reads it in the next Step, and the Run continues                                                                                                             | The result shows `The tool did not answer within <n> seconds. It may still have made its change, and it is not run again.`                                                   |
| `runTimeoutSeconds`                | The Run ends with the status `completed` and the end reason `timeout`. Calls that wait, or that are approved and did not run yet, do not run                                                                | The Run stops without a new answer                                                                                                                                           |
| `runsPerUser`                      | The backend refuses the new message. It creates no Run and does not store the message                                                                                                                       | HTTP 429, `error.name` is `TooManyActiveRuns`, and the message is `You have <n> runs going on. Wait for one to end, or stop one.`. No `Retry-After`                          |
| `concurrentRunsLimit`              | The backend refuses a new message, an approval decision, or a queue before it creates the Run                                                                                                               | HTTP 503, `error.name` is `BackendBusy`, and the header is `Retry-After: 3`. The page sends the request again. The load balancer can give the new request to another backend |
| `maxToolOutputChars`, `toolOutput` | The backend cuts the output at the limit and does not store the rest                                                                                                                                        | The result shows `The output was cut: the stored output is at most <n> characters of <original length>.`                                                                     |

- When a tool call times out, the action can still be running. The later read-only calls do not wait for it. The later calls of the same answer that are not read-only do not run.
- If a limit is too low, the Run ends before the model writes an answer.
- The backend checks every 30 seconds for Runs whose lease expired and for Runs whose approval wait timed out.

Keys in this guide:

| Key                                        | Default              | Range                                 |
| ------------------------------------------ | -------------------- | ------------------------------------- |
| `maxSteps`                                 | `10`                 | Positive integer                      |
| `maxToolCallsPerRun`                       | `30`                 | Positive integer                      |
| `maxToolCallsPerStep`                      | `8`                  | Positive integer                      |
| `readConcurrency`                          | `4`                  | Positive integer                      |
| `toolTimeoutSeconds`                       | `60`                 | 1 to 600                              |
| `runTimeoutSeconds`                        | `300`                | 1 to 600                              |
| `llm.maxRetries`, `models.<id>.maxRetries` | `2`                  | 0 to 5                                |
| `runsPerUser`                              | `3`                  | Positive integer                      |
| `concurrentRunsLimit`                      | `10`                 | 0 or a positive integer               |
| `maxToolOutputChars`                       | `20000`              | At least 100                          |
| `toolOutput.<pattern>.maxOutputChars`      | `maxToolOutputChars` | 100 to `maxToolOutputChars`           |
| `toolOutput.<pattern>.redact`              | `[]`                 | Field names, 1 to 200 characters each |

For all keys, see the [Configuration Reference](../reference/configuration.md). For the format of the error body, see the [HTTP API Reference](../reference/http-api.md).

## Troubleshooting

| Problem                                                                                                                                                  | Cause and fix                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The Run ended, but the model did not answer                                                                                                              | The end reason of the Run is `max_steps`, `max_tool_calls`, or `timeout`. Read `runs[].endReason` with `GET /api/ai-chat/sessions/<session id>`, and increase the matching limit |
| A tool card shows `Blocked: tool call limit for this step.`                                                                                              | The model asked for more calls in one answer than `maxToolCallsPerStep`. The model usually asks again in the next Step. If necessary, increase the value                         |
| A tool result is `timeout`, but the system changed                                                                                                       | The action is slower than `toolTimeoutSeconds`. The backend does not run the call again. Increase `toolTimeoutSeconds`, or make the action a long task                           |
| A message gets 429 `TooManyActiveRuns`                                                                                                                   | The user already has `runsPerUser` Runs that have not ended in other Sessions, also Runs that wait for approval. Approve, deny, or stop one of them                              |
| A message gets 503 `BackendBusy`                                                                                                                         | This backend already runs `concurrentRunsLimit` Runs. Send the request again after `Retry-After` seconds. If this happens often, add backends or increase the value              |
| The model says that a tool result is not complete                                                                                                        | The output was larger than `maxToolOutputChars` or the `toolOutput` limit, and the backend cut it. Increase the limit, or make the action return less data                       |
| The backend does not start, and the message is `aiChat.runTimeoutSeconds must be at most 600, got ...`                                                   | The value is more than 600. Use 600 or less                                                                                                                                      |
| The backend does not start, and the message is `aiChat.toolOutput.<pattern>.maxOutputChars must be an integer from 100 to aiChat.maxToolOutputChars ...` | `maxOutputChars` is less than 100 or more than `maxToolOutputChars`                                                                                                              |

---

Previous: [07 — Control Reads, Stops, and Toolsets with a Permission Policy](07-configure-permissions.md) | Next: [09 — Set Image Attachments and Message Input Limits](09-attachments-and-input.md) | Back to [User Guide](README.md)
