---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': patch
---

Keep the system prompt stable when the page or the plan changes.

The system prompt now holds only the agent prompt, the notice about tool output, and the list of skills when it is offered. Text from context providers, and the note that tells a planning agent to write a plan first, is a separate message after the newest messages. The earlier messages stay the same, so a prefix cache of the system prompt and those messages stays valid. The token budget still counts that message, and it is never dropped as old history.

A recorded step is made into the same input again. The skills list goes back into the system prompt. The note to plan first stays with the provider text in the trailing message. "What the model saw" includes that message.
