---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

The built-in prompt of the delegation draft asks for `repo` and `baseBranch` on an agent step that reads or changes a repository, and shows both fields in its example. A model that copied the old example could leave them out, and the run then started in an empty workspace.
