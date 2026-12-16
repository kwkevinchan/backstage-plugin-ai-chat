---
'@kwkevinchan/backstage-plugin-ai-chat-node': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Trim 8 internal auth and embedding helper exports from `@kwkevinchan/backstage-plugin-ai-chat-node` (breaking removal in `0.x`) and switch `readProviderAuthConfig` to accept `@backstage/config`'s `Config` directly:

- Removed `BearerTokenProvider`, `OAuth2ClientCredentialsTokenProvider`, and `createBearerAuthFetch`: use `createOAuth2ClientCredentialsFetch` for OAuth 2.0 `client_credentials`, or provide a custom `fetch` via `aiChatHarnessExtensionPoint.setModelFetch` (or custom `addModelProvider` / `addEmbeddingProvider`) for other authentication schemes.
- Removed `ConfigLike`: use `Config` from `@backstage/config` directly with `readProviderAuthConfig`.
- Removed `DEFAULT_OAUTH2_REFRESH_SKEW_SECONDS`, `DEFAULT_OAUTH2_TOKEN_TIMEOUT_MS`, `OAUTH2_PLACEHOLDER_API_KEY`, and `DEFAULT_EMBEDDING_PROVIDER`: no public replacement; define constants locally if needed. `createOAuth2ClientCredentialsFetch` now strips provider SDK API key headers (`api-key`, `x-api-key`, `x-goog-api-key`) unconditionally in OAuth 2.0 mode before attaching the `Authorization: Bearer` header.
- Updated `@kwkevinchan/backstage-plugin-ai-chat-backend` internal imports for `DEFAULT_EMBEDDING_PROVIDER` and the internal OAuth 2.0 placeholder key.
