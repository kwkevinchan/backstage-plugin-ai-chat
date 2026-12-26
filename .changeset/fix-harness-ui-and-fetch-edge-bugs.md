---
'@kwkevinchan/ai-chat-harness': patch
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat': patch
'@kwkevinchan/backstage-plugin-ai-chat-node': patch
---

Fix edge-case bugs across the harness, backend, frontend, and node packages:

- Persist and restore `boundaryNonce` in `ModelInputRecord` / `modelInputOfRecord` and `KnexModelInputLog`.
- Handle missing `read_current_page` outputs safely and avoid storing duplicate `alerts`/`dialogs` when a full page snapshot is captured.
- Exclude `read_current_page` from skill tool summaries via `FIXED_BUILT_IN_TOOL_IDS`, record `unknown` for cut-off unknown tool metrics, align write-timeout skipping with post-hook status, and catch non-JSON initial tool outputs in `runAfterToolCall`.
- Remove nested `<form>` in `DirectStart`, reset `mounted` on React StrictMode remounts in `useExpiredSessions`, and support root `/` mounts in `useChatRootPath`.
- Preserve `Request` method, body, and signal in `createSafeExternalFetch`, and switch HTTP `303 See Other` redirects to `GET` without body in `safeExternalFetch`.
