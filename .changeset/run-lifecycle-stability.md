---
'@kwkevinchan/ai-chat-harness': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
---

Make stopping, timeouts and lease renewal reliable.

- A model client or tool gateway that does not look at the `AbortSignal` no longer holds a run: the loop races each wait for the next model chunk (`callModel`, `summarize`), `tools.list` and `tools.validate` against the signal. After an abort no more `item.*` events are sent, and the stream is closed in the background. `ToolGateway.list` and `validate` now get an optional `{ signal }` argument; the MCP gateway passes it to `tools/list`.
- Reading an image from S3 for the model takes the signal of the run, and the S3 client has connection, socket and request timeouts (10 s, 30 s, 120 s).
- The lease timer stops as soon as the status of a run is written, so a late `LeaseLost` no longer aborts the automatic session title.
- A step that does not stop within 10 seconds after a stop request is given up: the place is released and the run ends as `cancelled`.
- Shutdown no longer waits for `UNLISTEN` on a half-open listener connection, a queued message that meets the shutdown pauses the queue with `shutting_down` instead of logging an error, and a failed audit record after a run has started is only logged.
- `update_plan` writes no `plan_update` when an `afterToolCall` hook turns its result into an error. Reasoning that has only `providerMetadata` is kept. Calls of two runs with the same step number are no longer grouped into one message, and the summary input follows the same order as the model input.
