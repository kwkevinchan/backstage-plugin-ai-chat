English | [繁體中文](../zh-TW/user-guide/05-configure-async-tasks.md)

# 05 — Configure AsyncTasks

## Goal

Configure `aiChat.asyncTasks` so long-running external jobs render live status cards and poll through the backend.

## Prerequisites

- A tool (Backstage Action or MCP tool) that starts an external job and returns a task identifier.
- A status tool that queries the job state.

## Steps

1. Add an entry under `aiChat.asyncTasks` in `app-config.yaml`:

   <!-- check-docs: skip-config -->

   ```yaml
   aiChat:
     asyncTasks:
       enabled: true
       entries:
         - preset: temporal
         - preset: a2a
   ```

2. To use `preset: a2a`, install `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a` and configure allowlisted targets under `aiChat.a2a.targets` so `a2a:send-message` and `a2a:get-task` register as Backstage Actions.
3. To map a custom tool pair, define `startTool`, `statusTool`, `taskIdField`, and `stateField` instead of a preset.
4. Restart the backend.
5. Ask the agent to invoke the start tool.

## Result

The backend records an `async_task` item, strips credentials through `tokenGuard`, and serves status updates from `GET /sessions/{id}/async-tasks/{taskId}`.

## Troubleshooting

- If the card stays in `running` forever, check that `statusTool` returns a terminal state recognized by the entry mapping.
- If fields show `[redacted]`, `tokenGuard` masked a credential or exceeded the safe nesting depth.

---

Previous: [04 — Use Chat Panel and Entity Tab](04-use-chat-panel-and-entity-tab.md) | Next: [06 — Connect External Agent Runtimes](06-connect-external-agent-runtimes.md) | Back to [User Guide](README.md)
