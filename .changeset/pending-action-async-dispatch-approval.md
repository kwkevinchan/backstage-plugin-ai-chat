---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Honor pending-action approval for async task dispatches (`temporal:start-workflow` and other non-read-only sources) without writing an `approval` item into the main session `ItemLog`. `PendingActionService` attaches a backend-only carrier on `CallContext`; `AsyncTaskToolGateway` treats that carrier as the dispatch approval, and the pending-action approve routes keep the live `AI-Chat-IdP-Token` in `dispatchAuth`.
