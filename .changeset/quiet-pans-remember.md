---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Keep the step progress of a delegation in the database (`20260121000000_delegation_progress.js`), so that a failed delegation shows the step that failed after a reload, and a running one does not go back to step 1 when a status query times out. A delegation that never gave a status shows no step list.
