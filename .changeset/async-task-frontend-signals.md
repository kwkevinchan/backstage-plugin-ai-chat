---
'@kwkevinchan/backstage-plugin-ai-chat': minor
'@kwkevinchan/backstage-plugin-ai-chat-react': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
---

Add frontend handling for terminal async-task completion signals:

- `@kwkevinchan/backstage-plugin-ai-chat-common`: export `parseAsyncTaskSignal` to validate terminal `AsyncTaskSignal` payloads while ignoring session activity signals.
- `@kwkevinchan/backstage-plugin-ai-chat-react`: export `AsyncTaskSignalsContext`, `AsyncTaskSignalsProvider`, `useAsyncTaskSignals`, and `AsyncTaskSignalSource`; update `AsyncTaskResult` to refresh immediately upon receiving a matching signal (and display the signaled terminal status immediately if the refresh returns HTTP 429 while continuing to poll for full task details). When no provider is mounted, `AsyncTaskResult` keeps its existing polling behavior.
- `@kwkevinchan/backstage-plugin-ai-chat`: wire `AsyncTaskSignalsProvider` in `SessionView` using the optional Backstage Signals API and show a clickable toast (`toastApiRef` with `alertApiRef` fallback) linking to the conversation when a background task completes, fails, or is canceled.
