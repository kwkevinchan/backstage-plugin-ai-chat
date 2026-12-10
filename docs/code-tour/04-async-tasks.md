English | [繁體中文](../zh-TW/code-tour/04-async-tasks.md)

# 04 — AsyncTasks

- **Covered paths**: `plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts`, `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.ts`, `plugins/ai-chat-backend/src/asyncTasksConfig.ts`
- **Reference commit**: `main`
- **Reading depth**: Core flow

## Question

How does Backstage AI Chat convert long-running tool calls into live AsyncTask cards without leaking credentials?

## Summary

`plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts#AsyncTaskToolGateway` intercepts configured start tools (including `temporal` and `plugins/ai-chat-backend/src/asyncTasksConfig.ts#a2aAsyncTaskPreset`), redacts secrets via `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.ts#redactCredentials`, and persists an `async_task` item polled through `GET /sessions/{id}/async-tasks/{taskId}`.

## Narrative

Long-running workflows (such as Temporal workflows) outlive a single HTTP request. Instead of blocking the LLM step, `AsyncTaskToolGateway` extracts the task handle, scrubs any bearer tokens or JWTs fail-closed, records an `async-task-dispatch` audit event, and lets the UI poll status until a terminal state arrives.

## Diagram

![AsyncTasks](../images/code-tour-04-async-tasks.excalidraw.svg)

## Step-by-step

1. A tool configured under `aiChat.asyncTasks` executes through `plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts#AsyncTaskToolGateway`.
2. `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.ts#redactCredentials` strips principal secrets, JWTs, cyclic references, and deeply nested payloads fail-closed.
3. The backend records an `async_task` item and emits an `async-task-dispatch` audit event.
4. The frontend renders an AsyncTask card and polls `GET /sessions/{id}/async-tasks/{taskId}` until the task finishes.

## Rules

- `tokenGuard` must fail closed (`[redacted]`) when encountering cyclic objects or depth limits.
- Credentials from the caller principal must never appear in persisted `async_task` items or status responses.

## Related

- [10 — Hand Long Tasks to Temporal or A2A](../user-guide/10-async-tasks.md)
- [Security Reference](../reference/security.md)
