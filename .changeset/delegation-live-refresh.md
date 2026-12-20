---
'@kwkevinchan/backstage-plugin-ai-chat': patch
---

Refresh delegation drafts, pending actions, and delegation chains automatically while a delegation chain is queued, active, or reporting. The refresh runs every 5 seconds, pauses while the page is hidden, refreshes once when the page becomes visible again, and stops once no chain is in progress, so pending actions created by delegated sub-sessions appear even when the main conversation is idle.
