---
'@kwkevinchan/backstage-plugin-ai-chat': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat-common': patch
---

A delegation plan with a `publishPr` step no longer shows the limits of the chain as the maximum of its token and tool call counts, and the confirmation card says that such a step uses its own limits. The drafting prompt uses a `publishPr` step or a listed workflow for a new pull or merge request, and a workflow to change an existing one.
