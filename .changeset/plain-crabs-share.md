---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Delegation: refuse a drafted plan whose agent steps cannot share one sandbox
(more than one `repo`, an agent step without `repo` before the step with
`publishPr`, or more than one step with `publishPr`), and tell the drafting model
when to use a workflow and when to use `publishPr`.
