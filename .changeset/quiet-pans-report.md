---
'@kwkevinchan/backstage-plugin-ai-chat': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat-common': patch
---

Show the progress of a delegation on its card and keep the app loaded during sign-in.

- A delegation summary has `steps` and `currentStep`. The card names the running step, lists the steps and moves workspace, token and tool call figures under **Details**.
- `aiChat.delegation.workflowUiBaseUrl` also takes a path on the app's origin and a template with `{namespace}`, `{workflowId}` and `{runId}`, for example the Temporal pages of Backstage.
- **Authorize & start** signs in in a popup window. A blocked popup redirects the page as before. The callback adds `delegationAuth=ok` to the return address, and an expected failure returns there with `delegationAuthError` instead of an error response.
