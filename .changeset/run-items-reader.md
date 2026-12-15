---
'@kwkevinchan/backstage-plugin-ai-chat-node': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Add a read-only port for the Session Items of a run. A backend module gets it from `aiChatRunItemsExtensionPoint` in `ai-chat-node` and calls `readRunItems({ runId, userRef })`. It returns the items of that run in order, and `undefined` when the run does not exist or its session belongs to another user. A module no longer needs to read the tables of the chat to see what a run said.
