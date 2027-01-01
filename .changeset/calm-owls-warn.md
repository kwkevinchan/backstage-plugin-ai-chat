---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

The backend now warns at startup when Backstage DCR or CIMD is on and
`auth.omitIdentityTokenOwnershipClaim` is not `false`, also without delegation:
the tokens they issue can call the write and approval APIs of AI Chat.
