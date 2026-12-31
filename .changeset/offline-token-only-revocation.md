---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Delegation: revoke a refresh token at the identity provider only when it is an
offline token (JWT `typ: "Offline"`). When delegation and the Backstage sign-in
share one client and the provider issued an online refresh token, revoking it
signed the user out. The backend now logs a warning when the sign-in returns
such a token and does not revoke it.
