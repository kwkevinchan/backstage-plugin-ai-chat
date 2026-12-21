# @kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation

Optional Backstage AI Chat backend module that connects AI Chat delegation plans to Temporal via `@temporalio/client`, keeping `@kwkevinchan/backstage-plugin-ai-chat-backend` free of direct Temporal dependencies.

## Installation

```ts
// packages/backend/src/index.ts
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
backend.add(
  import(
    '@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation'
  ),
);
```

## Configuration

```yaml
aiChat:
  delegation:
    enabled: true
    temporal:
      address: temporal:7233
      namespace: default
      taskQueue: code-agent
      workflowType: delegationWorkflow
      tls: false
      apiKey: ${TEMPORAL_API_KEY}
```
