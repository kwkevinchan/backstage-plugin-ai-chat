English | [繁體中文](../zh-TW/code-tour/01-run-loop-and-harness.md)

# 01 — Run Loop and Harness

- **Covered paths**: `plugins/ai-chat-backend/src/application/RunSupervisor.ts`, `packages/ai-chat-harness/src/application/AdvanceRun.ts`
- **Reference commit**: `main`
- **Reading depth**: Core flow

## Question

How does Backstage AI Chat acquire a fenced lease, reserve a concurrency slot, and execute a multi-step LLM run without losing consistency across replicas?

## Summary

`plugins/ai-chat-backend/src/application/RunSupervisor.ts#RunSupervisor` enforces `concurrentRunsLimit`, maintains database lease heartbeats, and drives `packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun` to persist every step into the session `ItemLog`.

## Narrative

When a user sends a prompt to `POST /sessions/{id}/runs`, the backend creates a fenced run row in PostgreSQL. `RunSupervisor` reserves an in-process slot and starts a heartbeat loop that extends the lease while `AdvanceRun` calls the model and tools. Every persisted item carries the fence token so a stalled replica cannot overwrite a newer run.

## Diagram

![Run Loop and Harness](../images/code-tour-01-run-loop.excalidraw.svg)

## Step-by-step

1. The HTTP router validates the request and passes a leased run to `plugins/ai-chat-backend/src/application/RunSupervisor.ts#RunSupervisor`.
2. `RunSupervisor` reserves a concurrency slot (throwing `BackendBusy` when `concurrentRunsLimit` is full) and starts lease heartbeats.
3. `RunSupervisor` invokes `packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun` with the fence and an `AbortSignal`.
4. `AdvanceRun` builds budgeted model input (`packages/ai-chat-harness/src/domain/modelInput/messages.ts#toSegments`), streams model output, and executes read-only tools.
5. Each completed step appends items to `ItemLog` under the active fence and releases the concurrency slot in `finally`.

## Rules

- Active runs in one replica must never exceed `concurrentRunsLimit`.
- Every `ItemLog` write must validate the active lease fence; losing the lease aborts the loop.
- Every tool call in an assistant message must remain paired with its matching tool result in model input.

## Related

- [02 — Permissions and Approvals](02-permissions-and-approvals.md)
- [03 — SSE Streaming and Reconnect](03-sse-and-reconnect.md)
