English | [繁體中文](../zh-TW/user-guide/06-tool-policy-and-approvals.md)

# 06 — Set the Tool Policy, Approvals, and the Write Limit

## Goal

Decide what happens when the model calls a tool: the tool runs at once, waits for the approval of the user, or never runs. You set rules for single tools with the tool policy `aiChat.policy`. You limit the writes of each user per minute with `aiChat.writesPerMinute`. You set how long an approval can wait with `aiChat.approvalTimeoutSeconds`.

**When to use it**

- A read-only tool can read sensitive data, and you want the user to confirm each call (`ask`).
- The model must not use a tool, but the tool is in the same toolset as other tools (`deny`).
- You want to stop one user from changing too many things in a short time, for example many service restarts (`writesPerMinute`).
- Users often do not answer approvals, and you want a waiting Run to end sooner, or to wait longer (`approvalTimeoutSeconds`).

**When not to use it**

- To hide a full group of tools from the model: use toolsets. See [03 — Add Backstage Actions as Toolsets](03-add-backstage-actions.md).
- To decide which users can use which toolset: use the `ai-chat.toolset.use` permission. See [07 — Control Reads, Stops, and Toolsets with a Permission Policy](07-configure-permissions.md).
- To let a tool that changes something run without approval: no setting can do this. A tool that is not read-only always needs approval, and `allow` has no effect on it.
- To limit Steps, tool calls, or timeouts: see [08 — Set Run Limits](08-set-limits.md).

## Prerequisites

- You completed [03 — Add Backstage Actions as Toolsets](03-add-backstage-actions.md), and you know the ids of the tools to control. The id of an MCP tool is `<prefix>:<tool name>`. See [04 — Connect MCP Servers](04-connect-mcp-servers.md).
- For the terms, see the [Glossary](../glossary.md): tool policy, approval, read-only, egress, waiting approval, write limit.

## Steps

1. Read the default rules first. If `aiChat.policy` is not set, the backend decides from the marks of the tool:

   | Tool                               | No tool policy | `allow`                                    | `ask`          | `deny`                               |
   | ---------------------------------- | -------------- | ------------------------------------------ | -------------- | ------------------------------------ |
   | Read-only, not in `egress` toolset | Runs at once   | Runs at once                               | Needs approval | Not offered to the model, never runs |
   | Read-only, in an `egress` toolset  | Needs approval | Needs approval, the backend logs a warning | Needs approval | Not offered to the model, never runs |
   | Not read-only                      | Needs approval | Needs approval, the backend logs a warning | Needs approval | Not offered to the model, never runs |

   - A Backstage action is read-only only when it sets `readOnly: true` itself.
   - An MCP tool is read-only only when it matches `aiChat.mcpServers.<id>.readOnlyTools`.
   - `deny` always wins. In all other cases, the tool policy can only make a rule stricter, not looser.

2. Write the tool policy in `app-config.yaml`. A key is a complete tool id. A value is `allow`, `ask`, or `deny`:

   ```yaml
   aiChat:
     policy:
       # Read-only, but the result can have sensitive data: ask each time.
       dev-actions:list-services: ask
       # In the same toolset as other actions, but the model must not use it.
       dev-actions:remove-service: deny
       # The id of an MCP tool is <prefix>:<tool name>.
       k8s-mcp:delete_pod: deny
   ```

   - A key must not have `*`. If a key has `*`, the backend stops at startup with `aiChat.policy.<key>: policy takes only a complete action id, not a pattern`.
   - If a value is not `allow`, `ask`, or `deny`, the backend stops at startup with `aiChat.policy.<key> must be allow, ask or deny`.
   - A tool that is not in the list follows the "No tool policy" column of step 1.
   - The built-in tools `load_skill`, `update_plan` and `describe_portal` also follow the tool policy. `describe_portal` is read-only and runs without approval unless you set `ask` or `deny`. With `ask`, the answer after the approval has only the default pages: see [Portal Description](../reference/security.md#portal-description).
   - The built-in `read_current_page` tool is read-only too: it runs without approval and reads the page outline stored with the message. Set `ask` to get an approval card and a new capture, or `deny` to hide it: see [Page Context](../reference/security.md#page-context-and-read_current_page).

3. To limit writes, set `aiChat.writesPerMinute`:

   ```yaml
   aiChat:
     writesPerMinute: 20
   ```

   - The value is the most tools that are not read-only that one user can run per minute. This includes Backstage actions and MCP tools.
   - All Sessions of the same user count together. All backends that share one database also count together.
   - The value is an integer from 1 to 10000. If it is not set, there is no limit.
   - The backend counts a call only when the tool is about to run. A call that the user denies does not count.
   - A minute is a fixed time window that starts on the full minute. Near the boundary of two windows, up to two times the limit can run.

4. To change the approval wait, set `aiChat.approvalTimeoutSeconds`:

   ```yaml
   aiChat:
     approvalTimeoutSeconds: 3600
   ```

   - The value is an integer from 60 to 2592000 (30 days). The default is 86400 (1 day).
   - The time starts when the Run enters `waiting_approval`.
   - The backend checks every 30 seconds. So the Run can end up to about 30 seconds after the time is over.

5. Restart the backend. If the tool policy sets `allow` for a tool that needs approval, the backend logs a warning when it lists the tools. For example:

   ```text
   aiChat.policy sets dev-actions:restart-service to allow, but the action is not marked read-only; it still asks for approval
   ```

   If you see this warning, remove that line from `aiChat.policy`. It has no effect.

6. Make sure that `deny` works. Call `GET /api/ai-chat/sessions/<session id>/tools`. A tool with `deny` is not in the list.

7. Try one approval. In the local development app (see [00 — Try Locally](00-try-locally.md)), send `restart search`. The scripted model calls `dev-actions:restart-service`:

   1. The card of the tool call shows the input and two buttons, **Allow** and **Deny**. The Run stops in `waiting_approval`.
   2. The card tells why it asks. For a tool that is not read-only, it shows `This action changes something. It runs only after you approve it.`. For a read-only tool that the tool policy sets to `ask`, it shows `The policy of your administrator asks for your approval before this action runs.`.
   3. Select **Allow**. The backend runs the tool with the stored input, and the Run continues.

   For the steps on the page, see [15 — Use the Chat](15-use-chat.md).

## Result

- The model does not get a tool with `deny`. If the model still asks for it, the call does not run. The result is `denied`, and the reason is `policy`.
- A call that needs approval stops the Run in `waiting_approval`. No backend runs the Run at this time, and `runTimeoutSeconds` does not count. The Run still counts toward `runsPerUser`.
- The calls of a Step run only after every call of that Step that needs approval has a decision.
- Only the owner of the Session can approve. Other users get 404 from `POST /api/ai-chat/sessions/<session id>/tool-calls/<call id>/decision`. If the permission policy does not let the owner read the Session, the owner also gets 404.
- After the approval, the tool runs with the stored input and with the credentials of the request that sent the approval.
- Before the tool runs, the backend checks the current tool policy again. If the tool policy changed to `deny`, an approved call also does not run. The result shows `The policy no longer allows <tool id>.`.
- If a call goes over `writesPerMinute`, it does not run, even after the approval. The status of the result is `error`, and the message is `Not run: you reached the limit of <n> changes per minute. Try again in a minute.`. The model reads this result in the next Step, and the Run continues.
- If a Run waits longer than `approvalTimeoutSeconds`:
  - The Run ends with the status `expired` and the end reason `approval_timeout`.
  - The calls that wait do not run. The card shows `Approval expired before the call ran.`.
  - The Run no longer counts toward `runsPerUser`.
  - The queue of the Session pauses. It continues only after the user selects **Continue**.
  - The backend records the audit event `run-approval-timeout`. If `aiChatNotificationsModule` is installed, the owner gets a notification.

Keys in this guide:

| Key                      | Default         | Description                                                       |
| ------------------------ | --------------- | ----------------------------------------------------------------- |
| `policy.<tool id>`       | Not set         | `allow`, `ask`, or `deny`. The key is a complete tool id          |
| `writesPerMinute`        | No limit        | The most tools that are not read-only one user runs per minute    |
| `approvalTimeoutSeconds` | `86400` (1 day) | The most seconds a Run waits in `waiting_approval`, 60 to 2592000 |

For all keys, see the [Configuration Reference](../reference/configuration.md). For the security rules of approvals, see the [Security Reference](../reference/security.md).

## Troubleshooting

| Problem                                                                                                                   | Cause and fix                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| The tool policy sets `allow`, but the tool still needs approval                                                           | The tool is not read-only, or it is in an `egress` toolset. The backend logged a warning. This is the design: `allow` has no effect on such a tool |
| A read-only tool needs approval, but the tool policy does not list it                                                     | The tool is in an `egress` toolset, or the action does not set `readOnly: true`. An MCP tool must match `readOnlyTools`                            |
| The backend does not start, and the message is `... not a pattern`                                                        | A key of the tool policy has `*`. Use a complete tool id. To leave out a group of tools, use the `exclude` of a toolset                            |
| The backend does not start, and the message is `aiChat.writesPerMinute must be an integer from 1 to 10000, got ...`       | The value is not an integer from 1 to 10000. For no limit, remove the key                                                                          |
| The backend does not start, and the message is `aiChat.approvalTimeoutSeconds must be an integer of at least 60, got ...` | The value is less than 60. Use 60 or more                                                                                                          |
| An approved call did not run, and the result shows `Not run: you reached the limit ...`                                   | The user used all writes of this minute. Ask the model again in the next minute, or increase `writesPerMinute`                                     |
| A Run that waited for approval ended by itself with the status `expired`                                                  | The Run waited longer than `approvalTimeoutSeconds`. Send the message again. If necessary, increase the value                                      |
| Another user sees the waiting card but cannot approve                                                                     | Only the owner can approve. A person that a share names can only read                                                                              |

---

Previous: [05 — Add Skills](05-add-skills.md) | Next: [07 — Control Reads, Stops, and Toolsets with a Permission Policy](07-configure-permissions.md) | Back to [User Guide](README.md)
