# `@kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider`

[![npm version](https://img.shields.io/npm/v/@kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider.svg)](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/LICENSE)

Optional Backstage auth backend module that registers the `keycloak-bearer` proxy authenticator. It verifies an incoming Keycloak `Authorization: Bearer <jwt>` token against the realm's JWKS (signature, `issuer`, and dedicated `audience`) and issues a standard Backstage user identity token via `GET /api/auth/keycloak-bearer/refresh` (without a browser or cookies).

## Installation

```bash
yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider
```

Register the module in `packages/backend/src/index.ts`:

```ts
backend.add(import('@backstage/plugin-auth-backend'));
backend.add(
  import(
    '@kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider'
  ),
);
```

## Configuration

```yaml
auth:
  providers:
    keycloak-bearer:
      # Keycloak realm issuer URL (required)
      issuer: https://keycloak.example.com/realms/my-realm
      # Dedicated token-exchange target client id (required).
      # NEVER reuse a broad client id; only tokens exchanged for this audience are accepted.
      audience: orchestrator
      # Optional override; defaults to ${issuer}/protocol/openid-connect/certs
      # jwksUri: https://keycloak.example.com/realms/my-realm/protocol/openid-connect/certs
      signIn:
        resolvers:
          # Use the same resolver as your interactive OIDC sign-in so both map to the same User entity.
          - resolver: emailMatchingUserEntityProfileEmail
          # Or: emailLocalPartMatchingUserEntityName
          # Or: preferredUsernameMatchingUserEntityName
```

## Security Requirements

- **Dedicated `audience`**: Set `audience` strictly to the token-exchange target client (e.g. the orchestrator / MCP gateway client). Do not accept general-purpose Keycloak tokens issued for other clients.
- **Restrict network access to `/api/auth/keycloak-bearer/refresh`**: Expose this endpoint only to the trusted gateway / orchestrator using Kubernetes `NetworkPolicy` or ingress rules. Do not expose `/api/auth/keycloak-bearer/refresh` to the public internet.
- **Token lifetime**: Returned Backstage user tokens default to 3600 seconds (`auth.backstageTokenExpiration`). Callers should cache the exchanged Backstage token per run/user in memory until shortly before expiry and never log it.
