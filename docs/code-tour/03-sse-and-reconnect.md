English | [繁體中文](../zh-TW/code-tour/03-sse-and-reconnect.md)

# 03 — SSE Streaming and Reconnect

- **Covered paths**: `plugins/ai-chat-backend/src/application/usecases/FollowSession.ts`, `plugins/ai-chat/src/application/useStreamReconnect.ts`, `plugins/ai-chat/src/application/useCrossTabSync.ts`
- **Reference commit**: `main`
- **Reading depth**: Core flow

## Question

How does the SSE stream recover cleanly after a network drop or rolling backend deployment without duplicating or losing items?

## Summary

`plugins/ai-chat-backend/src/application/usecases/FollowSession.ts#FollowSession` replays committed `ItemLog` rows with `seq > afterSeq` and then tails live events, while `plugins/ai-chat/src/application/useStreamReconnect.ts#useStreamReconnect` and `plugins/ai-chat/src/application/useCrossTabSync.ts#useCrossTabSync` manage exponential-backoff reconnection and cross-tab sync on the browser.

## Narrative

Every SSE item event carries its `seq` as the SSE `id`. When a browser reconnects to `GET /sessions/{id}/stream`, it sends `Last-Event-ID` or `?afterSeq=N`. `FollowSession` reads committed rows from PostgreSQL first so reconnects landing on a different replica still observe a complete, ordered stream.

## Diagram

![SSE Streaming and Reconnect](../images/code-tour-03-sse-reconnect.excalidraw.svg)

## Step-by-step

1. The browser opens `GET /sessions/{id}/stream` with `afterSeq` (or `Last-Event-ID`).
2. `plugins/ai-chat-backend/src/application/usecases/FollowSession.ts#FollowSession` authorizes the caller against session ownership or share bounds.
3. `FollowSession` replays all visible committed items with `seq > afterSeq`.
4. If the session has an active run, `FollowSession` subscribes to `RunSupervisor` (or polls PostgreSQL when the run lives on another replica) until the run terminates.

## Rules

- Replayed and live events must preserve monotonic `seq` ordering with zero duplicates.
- Shared recipients never receive `reasoning` items or items beyond `upToSeq`.

## Related

- [01 — Run Loop and Harness](01-run-loop-and-harness.md)
- [12 — Database, Retention and Multiple Replicas](../user-guide/12-storage-retention-and-replicas.md)
