---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a': patch
---

Mark `runtimeOptions` credential fields (`apiKey`, `auth.token`, `auth.apiKey`) as secret in `config.d.ts`, use configured `aiChat.asyncTasks.<id>.refresh.timeoutMs` when polling async task status, distinguish `egress` toolsets from non-read-only tools in `aiChat.policy` warning logs, report `aiChat.a2a.targets.<id>` paths in A2A target validation errors, and align `config.d.ts` and `openapi.yaml` comments and responses with backend behavior.
