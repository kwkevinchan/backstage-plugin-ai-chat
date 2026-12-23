---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Tool input schemas that refer back to an ancestor, such as the catalog and search query actions, are rewritten before they are sent to the model. The copy the model sees has no `$ref`, and a nested position is described in a short note. Schemas without a cycle are sent unchanged, and arguments are still checked against the original schema.
