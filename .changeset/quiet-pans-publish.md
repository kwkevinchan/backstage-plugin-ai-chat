---
'@kwkevinchan/backstage-plugin-ai-chat': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat-common': patch
'@kwkevinchan/backstage-plugin-ai-chat-node': patch
---

A delegation plan can now set `publishPr` (and `prTitle`) on a `coder` agent step, and the drafting prompt uses it to deliver a pull or merge request instead of writing `git` commands into the instructions. A plan with such a step is never approved automatically (`publish_pr_step_needs_confirmation`). The delegation workflow must support `publishPr`; an older one ignores it and opens nothing.
