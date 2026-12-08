---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
'@kwkevinchan/backstage-plugin-ai-chat-common': minor
'@kwkevinchan/backstage-plugin-ai-chat-node': minor
---

Harden calls to outside systems and the async task seam.

- `verifyAsyncTaskGrant` now requires `binding` with at least `audience` and `action`; a call without them is refused as `binding`. It also refuses a grant that starts in the future or lives longer than the longest grant. The helper keeps no state: a worker remembers the `jti` of each accepted grant to stop a replay.
- The closing `<<</untrusted:…>>>` marker of an MCP result is kept when a module registers `afterToolCall` and the output is cut again.
- `preset: temporal` treats `args` as the Temporal argument list: an object carries the envelope as before, and an array, a single value or no `args` gets one object with the envelope (and grant) appended as the last argument. Only the envelope slot and the envelope names next to it are discarded; the same names deeper in the input are kept. The status map has `Paused: working`.
- With `humanIdentity` on, a dispatch without a task id is refused before the user approves it.
- A failed dispatch no longer returns the grant in the action output. The token of the user is found although Backstage hides it, error text loses JWTs and `Bearer` values, and a value nested deeper than 12 levels is treated as a credential.
- Only the result of a configured dispatch action counts as an async task, and the `awaited` text sits inside the untrusted-output markers.
- Bounds: the poll limiter and the refresh map are capped (the limit is per backend process), MCP connections for rotating credentials are closed when idle or over 32, compiled input schemas are capped at 256, a tool description and a result have a maximum length, and a `pattern` that could backtrack without bound is not run by the chat.
- The start-up log line prints the model `baseUrl` without user name, query or fragment, and MCP error text drops `Basic`, `Authorization` and `ws(s)://` values.
- `matchesActionPattern` no longer uses a regular expression.
- Removed `ModelProviderSettings.headers` from `ai-chat-node`: nothing set it.
