English | [繁體中文](../zh-TW/code-tour/05-modules-overview.md)

# 05 — External Modules Overview

- **Covered paths**: `plugins/ai-chat-node/src/extensionPoint.ts`, `plugins/ai-chat-node/src/agentRuntime.ts`, `plugins/ai-chat-node/src/safeExternalUrl.ts`
- **Reference commit**: `main`
- **Reading depth**: Optional module hub

## Question

How do optional backend modules plug external AI platforms into Backstage AI Chat without coupling to core backend internals?

## Summary

Every optional module depends only on `@kwkevinchan/backstage-plugin-ai-chat-node`, registers its runtime through `plugins/ai-chat-node/src/extensionPoint.ts#aiChatHarnessExtensionPoint`, and reuses shared SSRF helpers in `plugins/ai-chat-node/src/safeExternalUrl.ts`.

## Narrative

The core backend owns sessions, permissions, `ItemLog`, SSE streaming, and auditing. Optional modules act as spokes around `aiChatHarnessExtensionPoint`: each module translates a `Run` turn into its target protocol (`a2a`, `workflow-webhook`, or `dify`) and yields standard harness events back to the host.

## Diagram

![External AgentRuntime Modules](../images/code-tour-05-modules.excalidraw.svg)

## Step-by-step

1. A backend module declares a dependency on `plugins/ai-chat-node/src/extensionPoint.ts#aiChatHarnessExtensionPoint`.
2. During Backstage startup, the module calls `registerAgentRuntime(...)` with a unique runtime ID (`a2a`, `workflow-webhook`, or `dify`).
3. When a user starts a run on an agent whose `runtime` matches that ID, the host delegates execution to the module.
4. All outbound HTTP calls from the module pass through `plugins/ai-chat-node/src/safeExternalUrl.ts#isBlockedIpAddress` and redact logged URLs with `plugins/ai-chat-node/src/safeExternalUrl.ts#urlForLog`.

## Rules

- Optional backend modules must never import from `plugins/ai-chat-backend` or `packages/ai-chat-harness` (enforced by `scripts/workspace-deps.test.mjs`).
- Every optional module must maintain an equal-density dedicated code-tour page and editable diagram.

## Related

- [06 — Module: A2A (`a2a`)](06-module-a2a.md)
- [07 — Module: Workflow Webhook (`workflow-webhook`)](07-module-workflow.md)
- [08 — Module: Dify (`dify`)](08-module-dify.md)
