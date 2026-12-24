# @kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation

Optional Backstage AI Chat backend module that connects AI Chat delegation plans to Temporal via `@temporalio/client`, keeping `@kwkevinchan/backstage-plugin-ai-chat-backend` free of direct Temporal dependencies.

The module starts `delegationWorkflow`. [`temporal-code-agent`](https://github.com/kwkevinchan/temporal-code-agent) provides this workflow from `v0.2.0`.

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

Delegation stays inactive unless `aiChat.delegation.offlineAuth.enabled` is `true`. When `aiChat.delegation.enabled` is `true` but offline auth is not, the backend only logs a warning and does not start delegation workflows. With offline auth enabled, set `baseUrl` and `realm` (or `authorizationUrl` and `tokenUrl`), `clientId`, `clientSecret`, and a 32-byte `encryptionKey`. When `redirectUri` is omitted and `backend.baseUrl` is set, the callback URL is `<backend.baseUrl>/api/ai-chat/delegations/oauth/callback`.

```yaml
aiChat:
  delegation:
    enabled: true
    offlineAuth:
      enabled: true
      baseUrl: https://keycloak.example.com
      realm: my-realm
      clientId: orchestrator
      clientSecret: ${OFFLINE_AUTH_CLIENT_SECRET}
      encryptionKey: ${OFFLINE_AUTH_ENCRYPTION_KEY}
    temporal:
      address: temporal:7233
      namespace: default
      taskQueue: code-agent
      workflowType: delegationWorkflow
      tls: false
      apiKey: ${TEMPORAL_API_KEY}
```
