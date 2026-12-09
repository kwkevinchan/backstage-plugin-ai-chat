---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat': patch
---

Add `aiChat.approvalTimeoutSeconds` (default `86400`, range `60`–`2592000`) to expire runs that wait too long in `waiting_approval`, ending them with `endReason: 'approval_timeout'`, recording a `run-approval-timeout` audit event, releasing `runsPerUser` capacity, and displaying expired approval cards as not run.
