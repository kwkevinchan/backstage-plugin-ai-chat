---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Delegation: add `aiChat.delegation.offlineAuth.revokeOpaqueTokens` to also revoke
a refresh token that has no readable `typ`, such as an opaque token, and
`requireOfflineToken` to refuse a sign-in that returns no confirmed offline
token. Both default to `false`, and a token with `typ` `Refresh` is never
revoked. A sign-in whose token is not confirmed as an offline token now also
counts `ai_chat.delegation.offline_auth_degraded`, and a `scope` without
`offline_access` is now reported as well.
