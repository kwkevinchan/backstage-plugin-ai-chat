---
'@kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider': minor
'@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway': minor
---

Copy the verified Keycloak `scope` claim onto Backstage user tokens issued by `keycloak-bearer` (`/refresh`), and add `@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway` to enforce OAuth2 scopes against declared action attributes (`readOnly`, `write`, `destructive`) at the Backstage root HTTP router across both direct actions invoke APIs (v1/v2) and MCP Actions (`tools/call`).
