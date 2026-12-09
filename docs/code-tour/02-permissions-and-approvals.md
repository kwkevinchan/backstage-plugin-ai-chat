English | [繁體中文](../zh-TW/code-tour/02-permissions-and-approvals.md)

# 02 — Permissions and Approvals

- **Covered paths**: `plugins/ai-chat-backend/src/application/AuditedToolGateway.ts`, `plugins/ai-chat-common/src/permissions.ts`
- **Reference commit**: `main`
- **Reading depth**: Core flow

## Question

How does the backend guarantee that a write tool never executes without an explicit owner approval bound to the exact `callId`?

## Summary

The harness pauses every write tool (`readOnly: false`) in `waiting_approval`, and `plugins/ai-chat-backend/src/application/AuditedToolGateway.ts#AuditedToolGateway` records Backstage Auditor events on every invocation.

## Narrative

Even when `aiChat.policy` sets a tool to `allow`, the harness treats `readOnly: false` as an unconditional approval boundary. A run stops before execution, records the pending `tool_call`, and waits until the session owner submits `POST /sessions/{id}/tool-calls/{callId}/decision`. Replays without a matching `allow` decision execute zero times.

## Diagram

![Permissions and Approvals](../images/code-tour-02-approvals.excalidraw.svg)

## Step-by-step

1. The model emits a `tool_call` for a descriptor marked `readOnly: false`.
2. The harness persists the `tool_call` and transitions the run to `waiting_approval` without calling the tool gateway.
3. The session owner calls `POST /sessions/{id}/tool-calls/{callId}/decision` with `allow` or `deny`.
4. The backend appends the `approval` item and emits a `tool-call-approve` audit event.
5. On resume, if the exact `callId` has an `allow` record, `plugins/ai-chat-backend/src/application/AuditedToolGateway.ts#AuditedToolGateway` executes the tool once and emits `tool-call-invoke`.

## Rules

- A write tool (`readOnly: false`) must execute zero times when approval is missing, denied, or bound to a different `callId`.
- Toolset access checks `plugins/ai-chat-common/src/permissions.ts#aiChatToolsetUsePermission` before exposing tools to a session.

## Related

- [Permissions Reference](../reference/permissions.md)
- [Security Reference](../reference/security.md)
