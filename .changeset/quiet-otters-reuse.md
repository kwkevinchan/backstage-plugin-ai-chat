---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Delegation plans can no longer name a made-up workspace:

- A drafted `workspaceId` is kept only when it has the format of the code agent and belongs to an earlier delegation of the same user. A value like `default` no longer fails the run with `workspace_not_found`.
- The drafting model gets the reusable workspaces of the user. The built-in `delegationDraft` prompt changed; a custom `aiChat.prompts.delegationDraft` does not tell the model about `availableWorkspaces`.
- The chat model has a new read-only tool, `list_delegation_workspaces`, that lists the user's own workspaces.
