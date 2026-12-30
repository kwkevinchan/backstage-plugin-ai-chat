---
'@kwkevinchan/backstage-plugin-ai-chat': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation': patch
'@kwkevinchan/backstage-plugin-ai-chat-common': patch
'@kwkevinchan/backstage-plugin-ai-chat-node': patch
---

The approval of a delegation step shows the input of a workflow step and says when the agent added the step. The decision sends back `inputHash`, so that a workflow that supports it rejects a decision for other input.
