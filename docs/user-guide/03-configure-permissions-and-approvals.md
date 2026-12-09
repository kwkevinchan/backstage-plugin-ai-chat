English | [繁體中文](../zh-TW/user-guide/03-configure-permissions-and-approvals.md)

# 03 — Configure Permissions and Approvals

## Goal

Enforce Backstage permissions, require user approvals for write tools, and cap write rates and concurrent runs.

## Prerequisites

- Backstage permission framework enabled in `packages/backend`.
- Completed [02 — Configure Agents, Toolsets, and Skills](02-configure-agents-toolsets-and-skills.md).

## Steps

1. Set tool policy rules under `aiChat.policy` in `app-config.yaml`:

   ```yaml
   aiChat:
     policy:
       default: ask
     writesPerMinute: 10
     runsPerUser: 2
     concurrentRunsLimit: 20
   ```

2. Import the three permissions from `@kwkevinchan/backstage-plugin-ai-chat-common` into your Backstage permission policy:
   - `aiChatSessionReadPermission` (`ai-chat.session.read`)
   - `aiChatRunCancelPermission` (`ai-chat.run.cancel`)
   - `aiChatToolsetUsePermission` (`ai-chat.toolset.use`)
3. Return `AuthorizeResult.ALLOW` or `AuthorizeResult.DENY` according to your organization policy.
4. Restart the backend and test a write tool call (`readOnly: false`).

## Result

Every write tool pauses the run in `waiting_approval` until the session owner submits `allow` for that exact `callId`. Excess requests return HTTP 429 or HTTP 503.

## Troubleshooting

- If a write tool executes without prompting, verify that the tool descriptor sets `readOnly: false`.
- If a shared user cannot read a session, check both the session share record and `ai-chat.session.read`.

---

Previous: [02 — Configure Agents, Toolsets, and Skills](02-configure-agents-toolsets-and-skills.md) | Next: [04 — Use Chat Panel and Entity Tab](04-use-chat-panel-and-entity-tab.md) | Back to [User Guide](README.md)
