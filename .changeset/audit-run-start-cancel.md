---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

The auditor records `run-start` when a message of the user starts a run, and `run-cancel` when the user stops a run, running or waiting for an approval. The meta has the user (`actor`), `sessionId` and `runId`, not the text of the message. A run whose start the auditor cannot record does not start (it ends as `not_started`), as for a queued message. A stop of a run that has ended already is recorded as failed. The end of a run is not recorded. A message sent from the queue keeps its own event, `queued-message-send`.
