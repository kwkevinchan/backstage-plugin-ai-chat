---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
---

In an app in Traditional Chinese (`zh-TW`), the texts that come from the backend
are in it too: the errors of the API that a user can act on, the fixed results
of a tool call that failed, and why a delegation ended.

- The `error` of an answer and a `tool_result` have the new optional fields
  `code` and `params`, which the page finds its text by. `name` and `message`
  are unchanged, and a code that the page does not know shows the message.
  Records from before this version keep their English text.
- `endReason` of a delegation is now a code in three more cases:
  `workflow_not_found`, `workflow_closed_without_result` and
  `workflow_ended_without_result`. They were English sentences.
- The notification about an interrupted reply is in the language of the app when
  the owner last sent a message: Traditional Chinese for `zh-TW`, English for any
  other. The page sends the optional `language` with a message, and the backend
  keeps it in the new column `language` of the table `sessions`.
- A card of `aiChat.quickPrompts` takes the optional `translations`, by the
  language of the app. A card without them works as before.
