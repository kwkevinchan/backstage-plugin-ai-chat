English | [繁體中文](../zh-TW/code-tour/08-module-dify.md)

# 08 — Module: Dify (`dify`)

- **Covered paths**: `plugins/ai-chat-backend-module-dify/src/module.ts`, `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts`
- **Reference commit**: `main`
- **Reading depth**: Optional module (equal density)

## Question

How does `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify` stream Dify `/v1/chat-messages` responses, maintain multi-turn `conversation_id`, and cancel active tasks?

## Summary

`plugins/ai-chat-backend-module-dify/src/module.ts#aiChatDifyModule` registers `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts#createDifyAgentRuntime` (`dify`) supporting both SSE streaming and blocking modes with SSRF protection and best-effort `/stop` cancellation.

## Narrative

Dify apps track multi-turn context through a server-side `conversation_id` and expose a `/v1/chat-messages/{task_id}/stop` endpoint for streaming cancellation. The Dify module stores `conversation_id` in session continuation state, parses Dify SSE chunks into standard harness text deltas, and invokes `/stop` when a Backstage run cancels.

## Diagram

![Dify Module](../images/code-tour-08-module-dify.excalidraw.svg)

## Step-by-step

1. `plugins/ai-chat-backend-module-dify/src/module.ts#aiChatDifyModule` registers the `dify` runtime on `aiChatHarnessExtensionPoint`.
2. `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts#createDifyAgentRuntime` validates the Dify base URL against SSRF rules and posts to `/v1/chat-messages` with the stored `conversation_id`.
3. In streaming mode, the runtime parses SSE `message` and `message_end` events and emits incremental assistant deltas.
4. The runtime saves the returned `conversation_id` for subsequent turns in the same Backstage session.
5. On cancellation, the runtime sends a best-effort request to `/v1/chat-messages/{task_id}/stop`.

## Rules

- Dify API keys must never appear in logs or client-visible error payloads.
- All Dify base URLs and redirects must pass shared SSRF validation in `plugins/ai-chat-node/src/safeExternalUrl.ts`.

## Related

- [05 — External Modules Overview](05-modules-overview.md)
- [06 — Connect External Agent Runtimes](../user-guide/06-connect-external-agent-runtimes.md)
