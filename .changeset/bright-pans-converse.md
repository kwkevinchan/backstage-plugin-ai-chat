---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat-node': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory': patch
'@kwkevinchan/ai-chat-harness': patch
---

A backend module can now list, read and continue the conversations of a user through `aiChatConversationsExtensionPoint`. Every run it starts is delegated, waits for the user in the chat page for approvals (also in a session with automatic task approval), and can be restricted with a run policy (`readOnly`, `longTasks`, `personalMemory`) that is kept when the run is queued, approved or retried. This release adds a database migration. Update `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory` together with the backend plugin, or a run with `personalMemory: deny` still uses memory.
