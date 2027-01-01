English | [繁體中文](../zh-TW/reference/security.md)

# Security Reference

This page is the threat model of AI Chat. Each section states what a defense prevents, how it works, where it lives in code, and what it does not prevent. Terms follow the [Glossary](../glossary.md).

- For full config key descriptions, see the [Configuration Reference](configuration.md).
- For who can read Sessions, stop Runs, and use toolsets, see the [Permissions Reference](permissions.md).
- For audit event fields, see [Observability](../observability.md).

## Threat Overview

| Threat                                           | Defense                               | Section                                             |
| ------------------------------------------------ | ------------------------------------- | --------------------------------------------------- |
| Model runs write tools on its own                | Write tools always wait for approval  | [Write Approvals](#write-approvals)                 |
| Disallowed tools get called                      | Tool policy `deny` and `ask`          | [Tool Policy](#tool-policy)                         |
| Tool or policy changes after approval            | Re-checks before execution            | [Pre-Execution Re-Checks](#pre-execution-re-checks) |
| Tool output leaks secrets or floods model input  | Field redaction and length truncation | [Tool Output Redaction](#tool-output-redaction)     |
| MCP tool output pretends to be instructions      | Untrusted boundary markers            | [MCP Output Boundary](#mcp-output-boundary)         |
| MCP server alters a tool definition              | Tool hash pinning                     | [MCP Tool Changes](#mcp-tool-changes)               |
| MCP tool schema stalls validation                | Strips backtracking-prone `pattern`   | [MCP Tool Changes](#mcp-tool-changes)               |
| Long task input leaks user credentials           | Refuses and redacts credentials       | [Long Task Credentials](#long-task-credentials)     |
| External runtime reaches internal network (SSRF) | Address checks and redirect checks    | [SSRF](#ssrf)                                       |
| Another user reads a Session                     | Ownership and share boundaries        | [Share Boundaries](#share-boundaries)               |
| Two backends advance the same Run concurrently   | Database leases                       | [Multiple Backends](#multiple-backends)             |
| Error messages or logs leak internal data        | Fixed error text and log redaction    | [Errors and Logs](#errors-and-logs)                 |
| Audit logs themselves leak sensitive data        | Audit records only ids and counts     | [What Audit Logs Exclude](#what-audit-logs-exclude) |

## Write Approvals

**Prevents:** The model running tools that change state without the user's knowledge.

- Every call to a non-read-only tool waits for user approval. Tool policy cannot override this rule.
- Read-only tools in a toolset with `egress: true` also wait for approval.
- Each approval is bound to one tool call (`callId`). Approving one call never approves another call.
- After approval, the tool executes with the stored input and the approving request's user credentials. The model cannot alter the input after approval.
- Only the Session owner can approve. Recipients receive 404.
- A Run waiting for approval past `aiChat.approvalTimeoutSeconds` (default 86400 seconds) ends with reason `approval_timeout`. Pending calls do not run.

Code:

- `packages/ai-chat-harness/src/domain/policy.ts#needsApproval`
- `packages/ai-chat-harness/src/domain/policy.ts#decidePolicy`
- `plugins/ai-chat-backend/src/application/run/DecideApproval.ts#DecideApproval`
- `plugins/ai-chat-backend/src/application/run/ExpireStaleRuns.ts#ExpireStaleRuns`

**Does not prevent:** A user approving a call they should have denied. The approval card displays the tool and exact input; the user owns the decision.

## Tool Policy

**Prevents:** Calling tools the administrator forbids, or running tools without asking first.

- Keys of `aiChat.policy` are complete tool ids; values are `allow`, `ask`, or `deny`. Keys must not contain `*`.
- `deny` always wins. Denied tools are never offered to the model and never run.
- `allow` takes effect only for read-only tools outside `egress` toolsets. Other tools still ask and emit a warning log.
- Unlisted tools: read-only tools run immediately; all others ask.
- `aiChat.writesPerMinute` caps non-read-only tool executions per user per minute across all Sessions and backends. Calls over the limit do not run, even after approval.

Code: `packages/ai-chat-harness/src/domain/policy.ts#decidePolicy`, `plugins/ai-chat-backend/src/adapters/tools/toolGuard.ts#warnUnsafeAllows`.

**Does not prevent:** A tool claiming to be read-only while mutating state. Actions declare `readOnly` themselves; MCP tools are read-only only when matched by `aiChat.mcpServers.<id>.readOnlyTools`.

## Portal Description

The built-in read-only tool `describe_portal` answers with the plugins, pages and entity tabs of the portal. The browser sends the list in `portal` with a message.

**Prevents:** A list from the client becoming part of the system prompt or of stored data. The list is untrusted: the backend drops entries that are not valid (a path must start with a single `/`), limits the number and the length of the entries and the size of the answer (8 KB), does not store it, and gives it to the model only as the result of a tool call, under `aiChat.prompts.toolResultNotice`. Set `aiChat.policy.describe_portal` to `deny` to turn the tool off, or `ask` to ask first.

**Does not prevent:** A user sending a false list for their own run. It changes only the answer the model gives that user.

Without a list in the request (a queued message, a retry, or a run that goes on after an approval), the tool answers with `app.title` and the pages `/catalog`, `/docs` and `/ai-chat`.

Code: `plugins/ai-chat-backend/src/domain/portal.ts#portalSummaryOf`.

## Pre-Execution Re-Checks

**Prevents:** An older approval executing after the tool, permissions, or policy changed.

Before running any tool, the backend checks each condition in order. If any check fails, the tool does not run and the model gets an error result:

1. The tool is still in a toolset usable by the user.
2. A tool that was read-only at call time is still read-only.
3. If the tool's schema changed, the stored input still matches the new schema.
4. The tool policy is not `deny`.
5. If the tool policy now requires approval, a call stored without approval does not run.
6. Non-read-only tools are still within the `aiChat.writesPerMinute` quota.

Code: `plugins/ai-chat-backend/src/adapters/tools/toolGuard.ts#runGuardedExecute`.

## Tool Output Redaction

**Prevents:** Passwords or tokens in tool output from being stored, streamed, or sent to the model, and oversized outputs from filling model input.

- `aiChat.toolOutput.<pattern>.redact` lists field names. Values of those fields at any depth become `"[redacted]"`.
- Redaction runs before truncation. Raw values are never stored, streamed, or sent to the model.
- Outputs nested deeper than 100 levels are dropped completely.
- `aiChat.maxToolOutputChars` (default 20000) and `aiChat.toolOutput.<pattern>.maxOutputChars` cap output length.
- Patterns match both action ids and MCP tool ids.

Code: `plugins/ai-chat-backend/src/domain/toolOutput.ts#redactFields`, `plugins/ai-chat-backend/src/adapters/tools/toolGuard.ts#runGuardedExecute`.

**Does not prevent:** Unlisted fields or secrets embedded in free-form text. Redaction inspects field names, not values.

## MCP Output Boundary

**Prevents:** Instruction-like text inside MCP tool output from being treated by the model as system or user instructions (prompt injection).

- `aiChat.mcpServers.<id>.untrustedResults` defaults to `true`. The backend wraps output in boundary markers before storing it or sending it to the model.
- Markers have the form `<<<untrusted:<nonce>>>>` and `<<</untrusted:<nonce>>>>`.
- The nonce is the first 32 hex characters of `HMAC-SHA256(key, "<session id>\n<call id>")`. The same call always produces the same nonce.
- `key` comes from `aiChat.mcp.boundarySecret`, or a fixed built-in fallback if unset.
- Marker-like text inside the output gets a space inserted after each `<`, so it cannot close the boundary.
- Markers are applied after redaction and truncation, so truncation never cuts off the closing marker.
- Built-in actions are not wrapped. Long task summaries, errors, and awaited content are always wrapped.

Code: `plugins/ai-chat-backend/src/adapters/tools/untrustedBoundary.ts#wrapUntrustedOutput`, `plugins/ai-chat-backend/src/adapters/tools/untrustedBoundary.ts#neutralizeUntrustedMarkers`, `plugins/ai-chat-backend/src/adapters/mcp/McpToolGateway.ts#McpToolGateway`.

**Does not prevent:** A model ignoring the markers. Markers only label untrusted data and cannot guarantee model compliance. Non-read-only tools therefore still require approval. For how `aiChat.systemPrompt` and `aiChat.prompts.toolResultNotice` interact with these boundaries, see [02 — Configure Agents](../user-guide/02-configure-agents.md#interaction-between-systemprompt-and-toolresultnotice).

> **Note:** When `aiChat.mcp.boundarySecret` is unset, `key` is a public constant and anyone can compute the nonce. Set this secret so an MCP server cannot guess the marker.

## MCP Tool Changes

**Prevents:** An MCP server changing a tool's description or schema after administrator review.

- The hash is the SHA-256 of the tool's name, title, description, and input schema (the fields visible to the model).
- When `aiChat.mcpServers.<id>.toolHashes` is set:
  - Tools whose hash differs from `toolHashes` are not offered to the model.
  - Tools absent from `toolHashes` are not offered to the model.
  - `onToolChange` has no effect in either case.
- When `toolHashes` is unset:
  - The backend records the first definition seen in the process and logs its hash. The record stays when the connection is closed and opened again. A personal server has one record for each user, for up to 1000 users.
  - On later changes, `onToolChange` decides: `block` (default) hides the tool; `warn` accepts the new definition.
  - After a restart, the backend baselines from the newly seen definition.
- Every change writes an `mcp-tool-change` audit event containing only hashes, never tool content.
- Tool input schemas are compiled once and cached up to 256 schemas per checker (evicting the least recently used). In MCP tool input schemas, any `pattern` or `patternProperties` entry longer than 256 characters, with backreferences, lookarounds, or repeated groups containing repetition or alternation (such as `(a+)+`) is stripped. Schemas nested deeper than 50 levels are rejected.

Code: `plugins/ai-chat-backend/src/adapters/mcp/mcpToolIntegrity.ts#hashMcpTool`, `plugins/ai-chat-backend/src/adapters/tools/toolGuard.ts#SchemaChecker`, `plugins/ai-chat-backend/src/adapters/tools/safePattern.ts#isSafePattern`, `plugins/ai-chat-backend/src/adapters/tools/safePattern.ts#withoutUnsafePatterns`.

## Long Task Credentials

**Prevents:** The model placing a user's Backstage credentials into long task inputs sent to external systems.

- Before dispatching a long task, the backend scans the input for the user's token, JWT-like strings, or `Bearer <token>`. If found, it refuses the call and logs `async task dispatch refused a credential`.
- On refusal, the recorded input is redacted with `[redacted]`.
- Long task snapshots and error messages are redacted with the same rules before returning.
- Objects nested deeper than 12 levels are treated as containing credentials (refused).
- Plaintext access tokens are never written into the action input, the session log, the audit event, or error messages. When `aiChat.tokenExchange.enabled` is on, the dispatch that also carries a human-identity grant may include an encrypted ticket (`aiChatTicket`, JWE `dir` / `A256GCM`) next to the envelope. The raw identity-provider token and the exchanged tokens stay in the memory of the request that executes the dispatch.
- A model-supplied `aiChatTicket` is removed before the call is stored and before it is forwarded, including when token exchange is off.
- If the token is missing or the exchange fails, the dispatch still runs, without a ticket, and the result notes that upstream services were not given the user's authorization. The log line is `async task dispatched without a user ticket` and does not include token contents.
- Signing in again exchanges a new ticket and signals the workflow. A failed exchange sends no signal and does not log the ticket.

Code: `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.ts#containsCredential`, `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.ts#redactCredentials`, `plugins/ai-chat-backend/src/adapters/asyncTasks/AsyncTaskToolGateway.ts#AsyncTaskToolGateway`.

## Page Context and `read_current_page`

**Prevents:** Prompt injection from untrusted page DOM or plugin hook state, secret leakage from visible pages or form drafts, and the stored page outline being sent back by the HTTP API or copied into a non-owner's fork.

- All client-supplied page context fields (`title`, `snapshot`, `label`, `params`, `alerts`, `dialogs`, `data`) are treated strictly as untrusted data. Before persistence or model submission, `sanitizePageContext` redacts known credential patterns (PEM private keys, JWTs, Bearer tokens, common API key prefixes, inline secret assignments) and values stored under sensitive field names (`password`, `passwd`, `secret`, `apiKey`, `accessToken`, `refreshToken`, `authToken`, `clientSecret`, `authorization`, plus snake/kebab variants), constructs objects safely with `Object.fromEntries`, and enforces per-field and `maxChars` bounds.
- When assembling model input, captured page cards (`<current_page_card nonce="...">`) and DOM outlines (`<current_page_snapshot nonce="...">`) are wrapped in a per-run randomized 12-hex `boundaryNonce` with embedded boundary tags neutralized and an untrusted-data notice prepended.
- Matched `aiChat.pageContext.routes` enforce an explicit `queryParams` whitelist on query string values; plugin hook `actions` and route `actions` are always intersected with tools currently offered to the Session (respecting permissions, enabled toolsets, and `policy: deny`), and write tools still require user approval.
- A message carries only the page card into the model input. The DOM outline is stored with the message, no HTTP response or response stream carries it, and a fork by a non-owner does not copy it. The built-in `read_current_page` tool reads it and follows four rules:
  1. **Policy**: the default is `allow`, which reads the outline of the last message of the user that the model had read, with no new capture. With `aiChat.policy.read_current_page: ask` the user approves first and the browser captures the page again. With `deny` the tool is hidden.
  2. **Follows `pageSnapshot.enabled`**: when `aiChat.input.pageSnapshot.enabled` is `false`, `read_current_page` is not offered to the model or listed by `ListSessionTools`.
  3. **Chat-root protection**: AI Chat never captures its own DOM. A message sent from `/ai-chat`, or without the Page tag, has no outline, so the tool returns a neutral message. An approval given on `/ai-chat` uploads no new capture, and the tool then reads the outline of the message.
  4. **Per-call isolation, redaction, and nonce boundary**: every page is sanitized by `sanitizePageContext`. A capture made at approval is stored on that `callId`'s `approval` item, so concurrent approval cards cannot overwrite each other. In a `tool_result`, the page content is wrapped in the active Run's `boundaryNonce`.

Code: `packages/ai-chat-harness/src/application/steps/readCurrentPage.ts#readCurrentPageDescriptor`, `packages/ai-chat-harness/src/domain/policy.ts#decidePolicy`, `packages/ai-chat-harness/src/domain/modelInput/segments.ts#toSegments`, `plugins/ai-chat-backend/src/domain/pageSnapshot.ts#sanitizePageContext`, `plugins/ai-chat-backend/src/application/run/DecideApproval.ts#DecideApproval`, `plugins/ai-chat/src/application/prepareMessagePage.ts#buildApprovalPageContext`.

## Rendering in the Browser

Markdown from the model or a tool is rendered without raw HTML and without images. A `mermaid` block is drawn only when its source cannot load an outside resource: source with an image shape, a tag that loads a file, a CSS URL, an `init` directive, frontmatter, or an escape that could spell one of these is shown as code. Labels are SVG text, and a diagram cannot change the style settings of Mermaid.

Keep a Content Security Policy that stops the page from loading images from other sites, as a second line of defense. The Backstage backend sends `img-src 'self' data:` by default (`backend.csp`). When nginx, a CDN or another server serves the app, send the same header from there:

```
Content-Security-Policy: img-src 'self' data:
```

Add an image host to the list only when the portal needs it.

## SSRF

**Prevents:** External runtime (A2A, workflow webhook, Dify) configuration or responses making the backend connect to internal networks.

`assertSafeExternalUrl` and `safeExternalFetch` in `@kwkevinchan/backstage-plugin-ai-chat-node` enforce:

- Only `https` is allowed (`http` is also allowed when `allowHttp: true`).
- URLs must not contain credentials.
- Hostnames must not be `localhost`, `metadata.google.internal`, or `metadata`, and must not end with `.localhost`, `.local`, or `.internal`.
- IPv4 addresses must not be in `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.0.0.0/24`, `192.0.2.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `198.51.100.0/24`, `203.0.113.0/24`, `224.0.0.0/4`, or `240.0.0.0/4`.
- IPv6 addresses must not be `::`, `::1`, IPv4-mapped addresses (checked against IPv4 rules), `fc00::/7`, `fe80::/10`, or `ff00::/8`.
- Every resolved DNS address for a hostname must pass the check.
- Redirects are followed manually up to 3 hops by default, re-checking every target URL.
- Auth headers, and the `Authorization`, `Cookie`, `Proxy-Authorization` and `X-API-Key` headers of the request, are sent only to the initial URL's origin and dropped on cross-origin redirects. A redirect that would send a request body to another origin fails.
- `allowPrivateNetwork: true` skips host and address checks; scheme and credential checks still apply.

Where these checks apply:

| Module                            | Checked URLs                                          |
| --------------------------------- | ----------------------------------------------------- |
| `ai-chat-backend-module-a2a`      | A2A target URLs, including Agent Card discovery calls |
| `ai-chat-backend-module-workflow` | `runtimeOptions.endpoint`                             |
| `ai-chat-backend-module-dify`     | `runtimeOptions.baseUrl`                              |

Code: `plugins/ai-chat-node/src/safeExternalUrl.ts#assertSafeExternalUrl`, `plugins/ai-chat-node/src/safeExternalUrl.ts#safeExternalFetch`, `plugins/ai-chat-node/src/safeExternalUrl.ts#isBlockedIpAddress`.

**Does not prevent:**

- `aiChat.mcpServers.<id>.url`, `aiChat.llm.baseUrl`, and `aiChat.models.<id>.baseUrl` are not checked against private network ranges (no SSRF check). These endpoints commonly point to internal LLM gateways or MCP servers; administrators are responsible for configuring trusted addresses.
- DNS is resolved once during the check and again by `fetch`. DNS changes between the two lookups (DNS rebinding) are not blocked.
- Do not set `allowPrivateNetwork: true` in production unless the target is genuinely internal and trusted.

## Share Boundaries

**Prevents:** Users reading another user's Session, or recipients reading records outside their share scope.

- A Session belongs to the user who created it. Other users receive 404, identical to a missing Session.
- A new named share is checked in the catalog with the caller's credentials. The subject must be a User or Group allowed by `aiChat.sharing.recipients` that the caller can see. A share with every signed-in user does not query the catalog. Reading a share compares the stored ref with the caller's identity and does not query the catalog. An existing share keeps working whether or not it matches the current configuration.
- A kind other than User or Group is followed through `ownedBy` when the share is created. The stored subject is that user or group. A later change of owner does not move the share.
- Sharing with a parent group lets only direct members of that group read, unless the sign-in configuration expands parent groups.
- Snapshot shares show records only up to `upToSeq`. Live shares show records up to their expiry time.
- Tool results past `outputsUpToSeq` keep only their status, with output replaced by `not shared`. Summaries and notes past the bound are omitted completely.
- `reasoning` records are never shown to recipients.
- Recipients cannot see the queue, model inputs, or pending approval calls, and cannot send messages or approve calls.
- After a share is revoked, recipients lose access starting on the next request.
- Shares do not carry over to expired Sessions.

Code: `plugins/ai-chat-backend/src/domain/visibility.ts#visibleItems`, `plugins/ai-chat-backend/src/domain/visibility.ts#effectiveShare`, `plugins/ai-chat-backend/src/application/session/sessionRead.ts#authorizeRead`.

**Does not prevent:** Recipients copying or reposting content they can see. Recipients can use `POST /sessions/{id}/fork` to copy visible records into their own Session.

## Multiple Backends

**Prevents:** Two backends advancing the same Run at once, writing conflicting records, or executing a tool twice.

- The backend advancing a Run holds a database lease and writes records with the lease's fence value.
- If the lease expires and another backend takes over, writes from the old backend are rejected. HTTP returns 409 `ConflictError` with message `The run changed in the meantime. Try again.`.
- Every 30 seconds, the backend ends Runs with expired leases or timed-out approvals.

Code: `packages/ai-chat-harness/src/application/AdvanceRun.ts#AdvanceRun`, `plugins/ai-chat-backend/src/application/run/ExpireStaleRuns.ts#ExpireStaleRuns`.

## Errors and Logs

**Prevents:** Error responses or logs leaking internal details of model providers, databases, or external systems.

- If a stream fails after starting, the client receives only the fixed text `The run stopped.`. Full details go only to backend logs.
- Logged URLs strip credentials. External runtime errors mask Bearer tokens and secrets and are truncated to 300 characters before logging.
- Audit event failure reasons record only the error class name, never the error message.

Code: `plugins/ai-chat-backend/src/adapters/http/sse.ts#sendUiMessageStream`, `plugins/ai-chat-node/src/safeExternalUrl.ts#urlForLog`, `plugins/ai-chat-node/src/safeExternalUrl.ts#sanitizeErrorForLog`, `plugins/ai-chat-backend/src/application/auditFailure.ts#auditFailureReason`.

## What Audit Logs Exclude

Audit events are written to the Backstage auditor at severity `medium`. Events record only ids, counts, and hashes. No audit event ever records:

- Message text, images, or references.
- Tool call inputs or outputs.
- Model replies or reasoning.
- User credentials or raw long task grant tokens (`async-task-dispatch` records only grant id, expiry, and fingerprint).
- MCP tool descriptions or schemas (`mcp-tool-change` records only hashes).
- Error messages (failures record only the error class name).

For the event list and fields, see [Observability](../observability.md).

Code: `plugins/ai-chat-backend/src/adapters/backstage/AuditorAuditLog.ts#AuditorAuditLog`.

## Automated Security Property Tests

The tests below run `fast-check` with fixed seeds to verify security and concurrency properties:

| Test File                                                                     | Verified Property                                         |
| ----------------------------------------------------------------------------- | --------------------------------------------------------- |
| `plugins/ai-chat-node/src/safeExternalUrl.property.test.ts`                   | IPv4, IPv6, IPv4-mapped SSRF blocking and URL redaction   |
| `packages/ai-chat-harness/src/domain/modelInput/messages.property.test.ts`    | Tool calls and results stay paired under any token budget |
| `packages/ai-chat-harness/src/application/approvalGate.model.test.ts`         | Write tools never run without a matching approval         |
| `plugins/ai-chat-backend/src/domain/visibility.property.test.ts`              | Share scope bounds; `reasoning` never shown to recipients |
| `plugins/ai-chat-backend/src/adapters/asyncTasks/tokenGuard.property.test.ts` | Credential refusal and redaction                          |
| `plugins/ai-chat-backend/src/integration/collectPage.property.test.ts`        | Pagination cursor encoding and decoding                   |
| `plugins/ai-chat-backend/src/application/run/RunSupervisor.model.test.ts`     | `concurrentRunsLimit` slots never leak or over-allocate   |

## Deployment Checklist

- Set `aiChat.mcp.boundarySecret`.
- Set `untrustedResults: false` only for trusted MCP servers.
- Pin MCP tools with `aiChat.mcpServers.<id>.toolHashes` and keep `onToolChange: block`.
- Set `egress: true` on toolsets that send data outside the organization.
- Do not set `allowHttp: true` or `allowPrivateNetwork: true` in production.
- Use `aiChat.toolOutput` to redact fields that may carry passwords.
- Do not grant `ai-chat.toolset.use` for write-capable toolsets to untrusted users.
- When Backstage DCR or CIMD is on (for example for MCP Actions), set `auth.omitIdentityTokenOwnershipClaim: false`, even without delegation. Otherwise the tokens it issues pass as an interactive sign-in and can call the write and approval APIs of AI Chat; the backend logs a warning at startup. The trade-off is a larger sign-in token for users in many groups.
- Monitor audit events `tool-call-approve`, `tool-call-invoke`, `session-share`, and `mcp-tool-change`.
