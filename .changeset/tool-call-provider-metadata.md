---
'@kwkevinchan/ai-chat-harness': minor
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Keep the opaque `providerMetadata` of a tool call, such as a Gemini thought signature, and send it back on the next model calls of the same turn. It is never sent to the browser. Add settings for the model calls that draft a delegation plan (`aiChat.prompts.delegationDraft`, `aiChat.delegation.draftTimeoutSeconds`, `aiChat.delegation.draftReasoningEffort`) and name a session (`aiChat.title.timeoutSeconds`, `aiChat.title.reasoningEffort`).
