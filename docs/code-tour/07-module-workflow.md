English | [繁體中文](../zh-TW/code-tour/07-module-workflow.md)

# 07 — Module: Workflow Webhook (`workflow-webhook`)

- **Covered paths**: `plugins/ai-chat-backend-module-workflow/src/module.ts`, `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts`
- **Reference commit**: `main`
- **Reading depth**: Optional module (equal density)

## Question

How does `@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow` support both immediate webhook replies and long-running asynchronous workflows?

## Summary

`plugins/ai-chat-backend-module-workflow/src/module.ts#aiChatWorkflowModule` registers `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts#createWorkflowWebhookRuntime` (`workflow-webhook`) using a Sync-First + Async Fallback protocol over SSRF-protected HTTPS.

## Narrative

Workflow engines such as n8n, Zapier, or custom webhooks often answer fast requests synchronously with HTTP 200 and defer slow jobs with HTTP 202 plus a `statusUrl`. The module handles both paths seamlessly while checking every trigger URL and polling URL against `safeExternalUrl`.

## Diagram

![Workflow Webhook Module](../images/code-tour-07-module-workflow.excalidraw.svg)

## Step-by-step

1. `plugins/ai-chat-backend-module-workflow/src/module.ts#aiChatWorkflowModule` registers `workflow-webhook` on `aiChatHarnessExtensionPoint`.
2. `plugins/ai-chat-backend-module-workflow/src/workflowRuntime.ts#createWorkflowWebhookRuntime` sends the prompt payload to the configured webhook URL via SSRF-checked fetch.
3. If the webhook returns HTTP 200, the runtime emits the reply text immediately and finishes the turn.
4. If the webhook returns HTTP 202 with `statusUrl`, the runtime validates `statusUrl` against SSRF rules and polls until a terminal status or timeout arrives.

## Rules

- Both the initial webhook URL and any dynamic `statusUrl` returned by HTTP 202 must pass SSRF validation.
- Polling must respect `AbortSignal` so cancelling a Backstage run stops polling immediately.

## Related

- [05 — External Modules Overview](05-modules-overview.md)
- [06 — Connect External Agent Runtimes](../user-guide/06-connect-external-agent-runtimes.md)
