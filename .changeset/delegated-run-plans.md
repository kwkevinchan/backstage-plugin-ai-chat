---
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat': minor
'@kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider': minor
---

Add delegated execution plan drafting and clamping, five-condition automatic approval gated by `ai-chat.delegation.auto-approve`, a seven-row delegated tool-call evaluator with a shared chain-wide circuit breaker and atomic budget reservation, pending action review and once-only live execution endpoints, signed `delegated` claim issuance in `keycloak-bearer` (recognized by `principalFromRequest`), and confirmation card / pending actions UI components gated behind `aiChat.delegation.enabled`.
