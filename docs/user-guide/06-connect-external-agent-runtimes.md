English | [繁體中文](../zh-TW/user-guide/06-connect-external-agent-runtimes.md)

# 06 — Connect External Agent Runtimes

## Goal

Install optional backend modules (`a2a`, `workflow-webhook`, or `dify`) and route selected agents to external platforms.

## Prerequisites

- Completed [01 — Install and Connect](01-install-and-connect.md).
- An HTTPS endpoint for your A2A agent, workflow webhook, or Dify app.

## Steps

1. Install the optional backend module you need in `packages/backend`:

   ```bash
   yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a
   ```

   Or install `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow` or `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify`.

2. Register the module in `packages/backend/src/index.ts`:

   ```ts
   backend.add(
     import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a'),
   );
   ```

3. Bind an agent to the runtime in `app-config.yaml`:

   <!-- check-docs: skip-config -->

   ```yaml
   aiChat:
     agents:
       remote-a2a:
         title: Remote A2A Agent
         runtime: a2a
         runtimeConfig:
           url: https://agent.example.com
   ```

4. Restart Backstage and select the new agent in the UI.

## Result

Backstage AI Chat persists the `Session` and `ItemLog` in PostgreSQL while delegating execution to the external `AgentRuntime`.

## Troubleshooting

- If the backend rejects the endpoint with an SSRF error, confirm that the URL resolves to a public IP address.
- Do not set `allowPrivateAddresses: true` in production. Allowing private addresses lets external URLs reach internal network services.

---

Previous: [05 — Configure AsyncTasks](05-configure-async-tasks.md) | Next: [07 — Configure Storage and Retention](07-configure-storage-and-retention.md) | Back to [User Guide](README.md)
