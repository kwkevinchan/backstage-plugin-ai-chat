---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Fix three races of sessions and runs. Deleting a session checks again, inside the transaction, for a run that has not ended, and refuses with `RunAlreadyActive` when a run started after the first check. The hourly purge of expired sessions logs a session whose delete fails and goes on with the others. Stopping a run that waits for an approval cancels it only while it still waits: a run that the last decision has just resumed is stopped by its loop instead of being marked `cancelled` under it.
