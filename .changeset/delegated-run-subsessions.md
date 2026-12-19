---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat': minor
---

Add delegated run sub-sessions, report runs, quota queuing, and security hardening:

- Record `forked_copied_up_to_seq` when forking sessions so delegation plan drafting ignores inherited user messages and never auto-approves from copied messages.
- Treat OBO plugin tokens, limited-user tokens, unexpected token types, and `vnd.backstage.user` tokens missing ownership claims as delegated, and disable delegation when Backstage DCR/CIMD OIDC endpoints are enabled.
- Add `delegation_trigger` items and `DelegatedRunHooks` in `@kwkevinchan/ai-chat-harness` to evaluate tool calls through `DelegatedCallEvaluator` and record chain-wide token and step usage.
- Add read-only delegated child sub-sessions (`parent_session_id`, `delegation_id`), report runs (`run_kind`), 2-chain per-user FIFO queuing (excluding `proactive_report` and excluding non-user runs from `runsPerUser`), bottom-up deletion and expired-session export of child trees, `DelegatedReportInProgress` (409) insert rejection, queue auto-pause after delegated runs, and chain invalidation cancellation.
- Add `GET /sessions/:id/delegations`, `POST /sessions/:id/delegations/:chainId/stop`, `DelegationsPanel`, read-only child sub-session UI, inline sub-session links, and queue routing for messages sent during `delegated_report` runs.
