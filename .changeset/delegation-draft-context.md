---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Draft a delegation plan with more context, and check it before the confirmation card appears:

- `propose_delegation` takes an optional `includeConversation`. The draft then also gets the recent messages of the user and the assistant, and writes the task of the run itself. Such a plan is never approved automatically.
- `aiChat.delegation.workflows` lists the `TemporalWorkflow` entities whose title, description, and input schema the drafting model gets.
- The input of a `workflow` step is checked against the contract of its entity. The model can correct an invalid input once. When it is still invalid, or when the model names missing information, no plan is proposed and the chat model gets the reason.
