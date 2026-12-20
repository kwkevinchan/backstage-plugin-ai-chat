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
      audience: orchestrator
      # Required allowlist of `azp` (authorized party) client ids.
      # Prevents normal browser login tokens (which may also carry `audience` via an audience mapper)
      # from being exchanged for a Backstage user token.
      authorizedParties:
        - orchestrator
      # Optional override; defaults to ${issuer}/protocol/openid-connect/certs
      # jwksUri: https://keycloak.example.com/realms/my-realm/protocol/openid-connect/certs
      signIn:
        resolvers:
          # Use the same resolver as your interactive OIDC sign-in so both map to the same User entity.
          - resolver: emailMatchingUserEntityProfileEmail
          # Or: emailLocalPartMatchingUserEntityName
          # Or: preferredUsernameMatchingUserEntityName
```

If your deployment needs a custom sign-in resolver (for example matching an enterprise claim), register your own provider factory using the exported `keycloakBearerAuthenticator` and `createProxyAuthProviderFactory` from `@backstage/plugin-auth-node`. The built-in resolvers automatically embed a signed `delegated: true` claim and copy any `scope` claim from the verified Keycloak JWT onto every issued Backstage user token so downstream plugins and root HTTP gateways (such as `@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway`) can distinguish delegated credentials and enforce scope-based action restrictions; **custom sign-in resolvers do not add these claims automatically** and must explicitly pass `delegated: true` (and `scope` when present) in `ctx.issueToken({ claims: { sub, ent, delegated: true, scope } })`.

## Keycloak setup

The token presented to this provider comes from an RFC 8693 token exchange that requests the exchange client as `audience` (for example `orchestrator`). For that token to carry `aud: orchestrator` and `azp: orchestrator`, the exchange client needs an audience mapper that adds the client itself to the access token (Included Client Audience: the same client id). Without it, Keycloak rejects the exchange with `Requested audience not available`. The login client also needs an audience mapper that adds the exchange client, so the exchange client is in the subject token's `aud`.

## Security Requirements

- **Dedicated `audience` + `authorizedParties` (`azp`)**: Set `audience` to the dedicated token-exchange target client AND list only the exchange client in `authorizedParties`. Because browser login tokens may also include the exchange client in `aud` via an audience mapper, checking `azp` is the cryptographic last line of defence ensuring only exchanged tokens are accepted.
- **Path-level access restriction**: Kubernetes `NetworkPolicy` operates at L3/L4 and cannot filter by URL path. Block `/api/auth/keycloak-bearer/*` at the external ingress so it is never reachable from outside the cluster, and use a service mesh (e.g. Istio/Cilium L7 policy) or internal L7 reverse proxy if you need in-cluster path restrictions allowing only the orchestrator.
- **Token lifetime**: Returned Backstage user tokens default to 3600 seconds (`auth.backstageTokenExpiration`). Callers should cache the exchanged Backstage token per run/user in memory until shortly before expiry and never log it.
