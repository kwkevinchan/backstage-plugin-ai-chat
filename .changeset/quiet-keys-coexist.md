---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Delegation can now stay active while Backstage DCR or CIMD is enabled, when
`auth.omitIdentityTokenOwnershipClaim` is set to `false`. Interactive sign-in
tokens then carry `ent` and DCR/CIMD tokens do not, so the latter are treated
as delegated and cannot change data or approve actions. Without that setting,
delegation stays inactive as before.
