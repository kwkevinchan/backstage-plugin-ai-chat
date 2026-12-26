---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat': minor
---

Add the built-in approval-gated `read_current_page` tool (`READ_CURRENT_PAGE_TOOL_ID`, `readCurrentPageDescriptor`) so the model can request user permission to capture a fresh snapshot of the current Backstage page, with four fixed guardrails: forced `ask` policy (ignoring `allow` with a startup warning while honoring `deny`), gating on `aiChat.input.pageSnapshot.enabled`, chat-root (`/ai-chat`) DOM exclusion with a neutral unavailable message, and `callId`-isolated `approval.page` storage with `sanitizePageContext` redaction and per-run `boundaryNonce` framing.
