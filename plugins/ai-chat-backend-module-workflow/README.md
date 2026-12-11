# `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow`

[![npm version](https://img.shields.io/npm/v/@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow.svg)](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/LICENSE)

Optional Backstage AI Chat backend module that registers the `workflow-webhook` external `AgentRuntime`.

It sends user turns and permission-checked Backstage entity context directly to an HTTP workflow engine (for example n8n, Dify Workflow, Temporal HTTP gateway, or custom automation webhooks) without SSE streaming, using a **Sync-first + Async Fallback** model:

- If the workflow finishes within `syncWaitSeconds` (default `10`), the complete reply (and optional artifacts) is written directly to the conversation.
- If the workflow returns HTTP `202` / an in-progress status or exceeds `syncWaitSeconds`, the runtime emits an `async.task` handoff event for the Backstage AI Chat async task progress card and ends the run immediately, freeing the `concurrentRunsLimit` slot.

## Installation

```bash
yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow
```

Register the module in `packages/backend/src/index.ts`:

```ts
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
backend.add(
  import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow'),
);
```

## Configuration

```yaml
aiChat:
  agents:
    ops-workflow:
      title: Ops Workflow
      runtime: workflow-webhook
      runtimeOptions:
        endpoint: https://workflows.example.com/hooks/ops
        syncWaitSeconds: 10
        source: ops-engine
        detailUrlTemplate: https://workflows.example.com/runs/{taskId}
        auth:
          type: bearer
          token: ${WORKFLOW_WEBHOOK_TOKEN}
```

### Security Notes

- Backstage user Bearer tokens are never forwarded; only `userEntityRef` and permission-checked context are sent in the JSON payload.
- SSRF protection enforces `https://` by default and rejects embedded credentials, `localhost`, `.local`/`.internal`, cloud metadata IPs (`169.254.169.254`), private RFC 1918 / IPv6 ranges, and redirects to blocked addresses.

## Documentation

- [Connect external AgentRuntimes](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/user-guide/11-external-runtimes.md)
- [Configuration reference](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/reference/configuration.md)
- [Security reference](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/reference/security.md)
- [Code tour: the workflow module](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/code-tour/07-module-workflow.md)
