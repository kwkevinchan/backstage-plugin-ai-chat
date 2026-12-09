English | [繁體中文](../zh-TW/reference/security.md)

# Security Reference

Backstage AI Chat enforces defense-in-depth controls at the backend boundary.

## Threat Model and Controls

| Threat                             | Control                                                                                                                                                                                             |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unauthorized write tool execution  | Every write tool (`readOnly: false`) pauses the `Run` in `waiting_approval`. Execution requires an explicit `allow` decision for the exact `callId`.                                                |
| Split-brain concurrent writes      | Every `Run` holds a database lease (`Fence`). `ItemLog` appends reject stale fence tokens.                                                                                                          |
| Cross-user session disclosure      | Sessions are scoped to `ownerRef`. Shared views enforce `upToSeq`, mask unshared `tool_result` outputs, and never expose `reasoning` items.                                                         |
| Credential leakage in AsyncTasks   | `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.ts#redactCredentials` scrubs JWTs, bearer tokens, cyclic graphs, and deep payloads fail-closed.                                         |
| Server-Side Request Forgery (SSRF) | `plugins/ai-chat-node/src/safeExternalUrl.ts#isBlockedIpAddress` blocks loopback, RFC 1918, link-local, metadata, IPv6 ULA, and IPv4-mapped private targets across DNS resolution and redirects.    |
| Raw internal error leakage (O-01)  | The backend strips provider, database, and upstream error bodies before sending HTTP or SSE errors to clients. Logs redact credentials via `plugins/ai-chat-node/src/safeExternalUrl.ts#urlForLog`. |
| ReDoS in custom patterns           | `safePattern` validates user-supplied regular expressions before execution and rejects unsafe nested quantifiers.                                                                                   |
| Tool output PII and secret leakage | `aiChat.toolOutput` and `aiChat.maxToolOutputChars` redact sensitive patterns and cap output length before persisting `tool_result`.                                                                |

## Mandatory Operational Rules

- Do not set `allowPrivateAddresses: true` in production. Allowing private addresses exposes internal services to SSRF.
- Do not grant `ai-chat.toolset.use` for write-capable toolsets to untrusted principals.
- Audit all `tool-call-approve`, `tool-call-invoke`, `session-share`, and `mcp-tool-change` events through Backstage Auditor.
