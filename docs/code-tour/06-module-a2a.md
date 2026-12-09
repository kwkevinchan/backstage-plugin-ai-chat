English | [繁體中文](../zh-TW/code-tour/06-module-a2a.md)

# 06 — Module: A2A (`a2a`)

- **Covered paths**: `plugins/ai-chat-backend-module-a2a/src/module.ts`, `plugins/ai-chat-backend-module-a2a/src/a2aRuntime.ts`, `plugins/ai-chat-backend-module-a2a/src/actions.ts`, `plugins/ai-chat-backend-module-a2a/src/ssrf.ts`
- **Reference commit**: `main`
- **Reading depth**: Optional module (equal density)

## Question

How does `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a` stream turns from remote A2A v0.3/v1.0 agents, expose allowlisted A2A Backstage Actions, continue `input-required` tasks, and prevent SSRF?

## Summary

`plugins/ai-chat-backend-module-a2a/src/module.ts#aiChatA2AModule` registers `plugins/ai-chat-backend-module-a2a/src/a2aRuntime.ts#createA2AAgentRuntime` under runtime ID `a2a` and wires allowlisted `a2a:send-message` and `a2a:get-task` Backstage Actions via `plugins/ai-chat-backend-module-a2a/src/actions.ts#registerA2AActions`, wrapping `@a2a-js/sdk` with SSRF-checked fetch (`plugins/ai-chat-backend-module-a2a/src/ssrf.ts#createSafeFetch`).

## Narrative

When an agent targets `runtime: a2a`, the runtime discovers the remote Agent Card, validates every host and redirect against private IP ranges, streams status and artifact updates into `ItemLog`, preserves `taskId` / `contextId` when the remote agent asks for `input-required`, and forwards best-effort cancellation when the Backstage run aborts.

## Diagram

![A2A Module](../images/code-tour-06-module-a2a.excalidraw.svg)

## Step-by-step

1. `plugins/ai-chat-backend-module-a2a/src/module.ts#aiChatA2AModule` registers the `a2a` runtime on `aiChatHarnessExtensionPoint`.
2. `plugins/ai-chat-backend-module-a2a/src/a2aRuntime.ts#createA2AAgentRuntime` resolves endpoint config and builds an SSRF-safe HTTP client via `plugins/ai-chat-backend-module-a2a/src/ssrf.ts#createSafeFetch`.
3. The runtime calls the remote A2A agent (supporting v0.3 and v1.0) and converts streamed status updates and artifacts into assistant text deltas.
4. If the remote agent enters `input-required`, the runtime stores continuation metadata so the next user message resumes the same remote task.
5. If the caller cancels the Backstage run, the runtime sends a best-effort cancel request and closes cleanly without leaking raw upstream errors.

## Rules

- Every Agent Card URL, service endpoint, and redirect hop must pass `plugins/ai-chat-node/src/safeExternalUrl.ts#isBlockedIpAddress`.
- Upstream error bodies and auth headers must be redacted before logging or surfacing to clients.

## Related

- [05 — External Modules Overview](05-modules-overview.md)
- [06 — Connect External Agent Runtimes](../user-guide/06-connect-external-agent-runtimes.md)
