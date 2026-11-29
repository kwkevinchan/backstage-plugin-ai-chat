---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Archiving a session cancels its run that waits for an approval, with the end reason `archived`, so that the run no longer counts against `aiChat.runsPerUser`. The owner gets the same `idle` activity and the `onRunEnd` hooks run, as when the user stops the run. A running run goes on, and unarchiving the session does not bring the cancelled run back.
