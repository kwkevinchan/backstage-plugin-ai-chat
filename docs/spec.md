English | [繁體中文](zh-TW/spec.md)

# Behavior Specification

This page states what AI Chat does and which rules always hold. It describes behavior, not code. A change of the internal structure must keep every statement on this page true.

Terms follow the [Glossary](glossary.md). These pages hold the contracts, and this page does not repeat them:

- HTTP routes, bodies, status codes, and error names: [HTTP API Reference](reference/http-api.md)
- Configuration keys, defaults, and startup errors: [Configuration Reference](reference/configuration.md)
- Permissions: [Permissions Reference](reference/permissions.md)
- Public exports, extension points, and React components: [Public Interfaces](public-interfaces.md)
- Built-in text that the model reads: [Built-in Prompts Reference](reference/built-in-prompts.md)
- Metrics, audit events, and logs: [Observability](observability.md)
- Threats and defenses: [Security Reference](reference/security.md)

## Contents

1. [Core invariants](#1-core-invariants)
2. [Runs](#2-runs)
3. [Tools and approvals](#3-tools-and-approvals)
4. [Model input](#4-model-input)
5. [Streaming](#5-streaming)
6. [Inserted messages and the queue](#6-inserted-messages-and-the-queue)
7. [Sessions, shares, and forks](#7-sessions-shares-and-forks)
8. [Message content: images, references, and pages](#8-message-content-images-references-and-pages)
9. [Models, Agents, Skills, and external runtimes](#9-models-agents-skills-and-external-runtimes)
10. [MCP servers](#10-mcp-servers)
11. [Long tasks](#11-long-tasks)
12. [Delegated runs](#12-delegated-runs)
13. [Frontend](#13-frontend)
14. [Memory module](#14-memory-module)
15. [Knowledge module](#15-knowledge-module)
16. [Startup and optional parts](#16-startup-and-optional-parts)

## 1. Core invariants

- **The log is the state.** The records of a Session are the only state of a Run. The loop reads them again in each round, so any backend can continue a Run.
- **Append only.** A record gets the next `seq` of its Session and does not change after that. A new record can replace the meaning of an earlier one, for example a summary or a Retry.
- **One active Run.** A Session has at most one Run that has not ended. A Run that waits for approval has not ended.
- **One writer.** Each write of a Run carries the fence of its lease. After another backend takes the lease, the writes of the old backend have no effect.
- **No write without approval.** A tool that is not read-only does not run without a recorded `allow` decision. No configuration, hook, or model output removes this rule.
- **A write starts at most one time.** `tool_started` is recorded before a write runs. A call with `tool_started` and no result gets the result `unknown`; it does not run again.
- **Every call gets a result.** The model input always has a result for each tool call, whatever was trimmed.
- **The user's identity.** Actions, catalog reads, and permission checks use the credentials of the user of the request.
- **Not found and not yours look the same.** A Session of another user answers with the same 404 as a missing Session.
- **A disconnect does not stop a Run.** The loop does not need a reader.
- **Side channels do not break a Run.** A failure of metrics, Signals, or notifications does not change the result of a Run.

## 2. Runs

### Start

- Sending a message does these steps in this order: check the owner and the read permission, reserve a slot on this backend, resolve the model, check the images, read the references, resolve the page, and create the Run.
- If one of these steps fails, no message is stored and no Run stays active.
- `concurrentRunsLimit` counts the slots of one backend. `runsPerUser` counts all backends, and it includes Runs that wait for approval.
- For a sent message and a Retry, the audit event `run-start` comes first. If it cannot be written, the Run does not start.
- The working time of a Run ends at `runTimeoutSeconds`, or 30 seconds before the credentials of the user expire, whichever comes first. The time that a Run waits for approval does not count.

### The next action

In each round, the loop renews the lease, reads whether there is a stop request, reads the records after the latest summary, and applies the first rule that matches:

1. The last record is a model answer, no call is without a result, and no inserted message is unread: the Run is complete.
2. The working time is used up: stop with `timeout`.
3. A call needs approval and has no decision: wait for approval.
4. A call has no result: run the tools.
5. Otherwise, call the model. If the Steps or the tool calls are used up, stop instead.

### End

- A Run that ends because of `maxSteps`, `maxToolCallsPerRun`, or `runTimeoutSeconds` has the status `completed` and an end reason. That is not a normal end: the queue pauses.
- If an inserted message is unread when the Run is about to end, the loop continues with the same lease, at most 20 times.
- A stop request keeps the results that are already stored. If a Step does not stop in 10 seconds, the backend stops waiting for it and marks the Run `cancelled`.
- A Run that is `running` with an expired lease becomes `expired`. No backend continues it. The lease lasts 30 seconds, the loop renews it every 10 seconds, and the check runs every 30 seconds.
- A Run that waits for approval longer than `approvalTimeoutSeconds` becomes `expired` with the reason `approval_timeout`.
- At shutdown, a backend refuses new Runs, waits at most 20 seconds, and marks its own remaining Runs `expired` with the reason `shutdown`.
- After the first conversation Run of a Session that ends normally, a Session without a title is named automatically: built-in Agents call `aiChat.title.model` when configured, or else the model that ran the turn; external runtime Agents truncate the first user message by default (`aiChat.title.externalRuntime: truncate`) without calling `aiChat.llm`, unless `llm` is opted in. A successful direct-start Run sets a deterministic title from the source title without calling a model, and a failed direct-start Run does not block later auto-titling. A title that the user set is never replaced. A failure leaves the Session without a title.

### Retry

- Retry starts a new Run on the last question. It uses the model and the reasoning effort of the previous Run, and the tool results that Run already has. Completed tools do not run again.
- Only the last Run of a Session can be retried. An Agent with an external runtime does not support Retry.
- After a Retry starts, the previous answer is not sent to the model again, even if the new Run fails.

## 3. Tools and approvals

### Which tools the model gets

- A tool is offered when its toolset is on in the Session, the Agent lists the toolset, the user has `ai-chat.toolset.use` for it, and its policy is not `deny`. The backend checks this again in each Step.
- Tools beyond the always-loaded set are in a directory. The model searches them by keyword (`load_tools({ query })`, returning summaries without activating them) or reveals them with `load_tools({ ids })`, with a Skill that binds them, or through the actions of the current page. When `load_tools` is denied, all tools are sent natively.
- Revealed tools stay for the rest of the Session. `maxLoadedTools` and 30% of the token budget limit them; the least recently used go first, and `load_tools` reports overflow or evicted tools in its output. A fork starts with none.

### Policy

- `deny` always wins. A tool that is not read-only, and a tool in an `egress` toolset, always has the policy `ask`. Other tools follow the configuration, and the default is `allow`.
- `read_current_page` is read-only, so the default is `allow`: it reads the page stored with the message, without a new capture. With `ask`, the user approves first and the browser captures the page again. With `deny`, the model gets only the page card.
- The built-in tools `update_plan`, `load_skill`, `load_tools`, `describe_portal`, and `read_current_page` are not in a toolset. A policy of `deny` turns each of them off. With `planning: required`, the first Step offers only `update_plan`.
- The policy is stored on the call when the model makes it.
- A hook can only make a policy stricter.
- A call to a tool that does not exist, or with input that does not match the schema, gets the result `invalid`. A call over a limit gets `denied`. These calls never ask the user.

### Approval

- Only the owner decides. The first stored decision applies.
- The calls of a Step run only after every call that needs a decision has one. The last decision continues the Run on the backend that receives it.
- An approved call runs with the stored input and the credentials of the request that sent the last decision.
- If a decision is stored but the Run did not continue, a resume request continues it.

### Execution

- Read-only calls next to each other run at the same time, up to `readConcurrency`. Other calls run one at a time, in order.
- Before each call runs, the backend checks it again with the current settings: the tool is still offered, a read-only tool is still read-only, the input matches the current schema, the policy still allows it, and the write quota has room.
- After a write times out, the later writes of the same Step do not run.
- `redact` applies before the length limit. The original values are not stored, streamed, or sent to the model.
- Each call that is not read-only and runs in the loop writes the audit event `tool-call-invoke`.

## 4. Model input

- The input is built from the records only, so the same records and settings give the same input. The random boundary of the page text and the output of context providers (such as memory) are exceptions.
- A call and its results stay together. Records are never split in a way that leaves a call without a result.
- When the input is over `context.tokenBudget`, the backend first shortens old tool outputs, then writes a summary of old Steps, then leaves out the oldest Steps.
- An inserted message is placed before the first answer that read it. Its `seq` does not change.
- Page text, references, tool results, and context providers are marked as data, not instructions. The notices can be replaced or turned off with `aiChat.prompts`.
- Each context provider has a time limit and a length limit. A provider that fails or is too slow is left out, and the Step continues.
- The owner can read what the model saw in each Step. Only the length of the system prompt is shown.

## 5. Streaming

- The response of a request that starts or continues a Run is the UI message stream of the AI SDK over SSE. It ends with `[DONE]`. A comment line goes out after 15 seconds without data.
- A reader that joins gets the records of the Run from its first record, then the events that follow. A record is not sent two times.
- When the Run is on another backend, the reader gets complete records about once per second, without text pieces.
- A reader with a share gets only records in the scope of the share, and always from the database. The stream ends when the share is stopped or expires.
- There is no stream for a Run that waits for approval or has ended: the answer is 204.
- An error after the stream started sends only fixed text. The details go to the log.

## 6. Inserted messages and the queue

- While a Run is `running`, a message can be inserted into it. The model reads it at its next call. At most `insert.maxPerRun` messages can be inserted into one Run.
- An external runtime takes inserted messages only when it declares the capability.
- While a Run is active, including while it waits for approval, a message can be queued. The queue holds at most `queue.maxMessages`.
- After a Run ends, the backend decides in this order:
  1. The Run waits for approval, or the queue is empty: do nothing.
  2. The Run had delegated credentials: pause (`credentials`).
  3. The Run did not end normally: pause (`run_not_completed`).
  4. The credentials do not last for another Run: pause (`credentials`).
  5. The backend is shutting down: pause (`shutting_down`).
  6. Otherwise, send the first queued message as a new Run, with the identity of the Run that ended.
- The owner can continue a paused queue. That Run uses the credentials of the request.
- **Send now** stops the active Run, as **Stop** does, and sends that queued message as a new Run. It also works on a paused queue and while a Run waits for approval. The other queued messages keep their order. The message stays queued when no Run starts with it.

## 7. Sessions, shares, and forks

- A Session belongs to one user. Its Agent and its entity do not change after it is created. The first message binds the Session to the entity of the page when it has none and the user can read that entity.
- A Session with an active Run, or with an active delegation, cannot be deleted; a Session with an active delegation also cannot be archived. Deleting a Session deletes its Runs, records, queue, shares, and images. Archiving a Session cancels a Run that waits for approval.
- A Session that did not change for `retention.days` is deleted. Pinning and archiving count as a change. With an object store, the Session is written there first. If that write fails, the Session stays.
- A snapshot share shows the records up to a point. A live share shows new records until it expires, and stays readable up to that point after that.
- A reader with a share never sees reasoning, the queue, model inputs, or calls that wait for approval. Past the share's output boundary (`includeToolOutputs: false`, or after a live share's `outputsUpToSeq`), tool results show only their status, summaries and async-task notes are omitted, and user messages have their captured `page` context stripped, entity references downgraded to `readable: false` (without the entity snapshot), and text references omitted. A reader cannot send or decide.
- When several shares apply to a reader, the reader sees the union of them.
- An ALLOW of the permission policy does not open Sessions that are not shared. A DENY closes a Session even for its owner.
- A fork has a new owner. It has the user messages, answers, plans, and images that the caller can see. It does not have tool calls, approvals, summaries, reasoning, the queue, or shares. When a non-owner forks a shared Session, every copied user message's entity references and entity-bound `page` context are re-checked against the caller's own Catalog read permissions: unreadable entity references are downgraded to `readable: false` without the entity snapshot, and pages bound to unreadable entities are stripped. Auto-approval is off in a fork. A fork of an expired Session has no images.

## 8. Message content: images, references, and pages

- An image is uploaded before it is sent. An image that no message uses is deleted after 24 hours.
- Whether a message can have images depends on the path: an upload looks at the model that the Session chose, or the default model; a sent message looks at the model that will answer it; and a queued or inserted message at the default model. An external runtime must declare the `images` capability to take an upload or a sent message with images.
- The backend reads a referenced entity as the user. If it cannot, the message is still sent, and the reference is stored as not readable.
- Outside the chat pages, a message carries the current page unless the user removes it. When `pageSnapshot.enabled` is true, the browser reads an outline of the visible content on every route and the backend stores it with the message. The model gets only the light page card (path, entity, title, label, parameters, alerts, open dialogs, plugin `data` and offered `actions`); it reads the outline with `read_current_page` when it needs it. `pageContext.routes` only adds information to the card. No API response or response stream carries the stored outline, and a fork by someone other than the owner does not copy it. When `pageSnapshot.enabled` is off, the outline, alerts, and open dialogs are not read at all.
- The backend cleans all page fields from the browser before it stores them: known credential patterns and sensitive field names are removed, and each field has a length limit.
- Consecutive messages from the same page send the page text to the model one time.
- `portal` is not stored. Only `describe_portal` gives it to the model.

## 9. Models, Agents, Skills, and external runtimes

- The model of a Run is the choice of the message or the Session, or else the default model of the Agent. A choice that the Agent does not allow is refused. A reasoning effort is sent only to a model that has `reasoning: true`.
- A failed model request is repeated only when it has produced no output. A repeat is not a new Step.
- `requestsPerMinute` counts all backends. A call over the limit waits.
- A configured or registered Skill wins over a catalog Skill with the same id. The model sees the id and the description until it calls `load_skill`.
- An Agent with an external runtime gives the whole Run to that runtime. The owner check, limits, lease, stream, stop, and audit stay the same. The Agent cannot set `toolsets`, `skills`, `model`, or `planning`.
- The backend keeps the thread pointer of an external runtime for each Session. The error of the external platform goes only to the log, with secrets masked.

## 10. MCP servers

- MCP tools follow the same toolset, policy, approval, redaction, quota, and audit rules as actions. An MCP tool is read-only only when `readOnlyTools` matches it.
- A server that is slow or down hides only its own tools. The backend connects again with a growing wait, from 0.5 to 30 seconds.
- The tool list is cached for at most 30 seconds. With `toolHashes`, a tool with another hash is not offered. Without it, `onToolChange` decides about a changed definition.
- Output is wrapped in boundary markers after redaction and truncation, unless `untrustedResults` is `false`.

## 11. Long tasks

- A dispatch returns a snapshot at once. The Run does not wait for the task.
- The backend writes the identity envelope and the grant. Values that the model wrote at those places are removed. Input that contains something like a credential is refused.
- A dispatch needs a recorded approval: by the owner, by auto-approval, or by a direct start. Auto-approval needs both the source and the Session to allow it. A policy of `deny` always refuses.
- A direct start creates a Run without a model call. It records the call and the approval of the owner.
- The status of a task is read when the card asks for it, and before a Step when the last read is old enough. If the source is slow or fails, the stored snapshot is the answer.
- A reader with a share gets the stored snapshot when the share has an end point.
- Token exchange is off by default. When it is on and the exchange fails, the task is dispatched without a ticket, and the result says so. Only the user who started a task can sign in again for it.

## 12. Delegated runs

- Delegation is active only when it is enabled, offline authorization is enabled, a workflow client is registered, and Backstage DCR and CIMD are off. DCR or CIMD may be on when `auth.omitIdentityTokenOwnershipClaim` is `false`: their tokens lack `ent` and count as delegated. Sign-in tokens then grow with the user's groups. Otherwise its routes answer 404, and the model does not get `propose_delegation` or `list_delegation_workspaces`.
- A plan is drafted in a separate model call. The call gets the latest user message and, only when the model asks for it, earlier messages. It never gets tool output or page content.
- A drafted plan can only name a workspace of an earlier delegation of the same user.
- The backend cuts a drafted plan to the administrator's upper bound before anyone sees it.
- A plan starts without confirmation only when all of these hold: the permission and the Session toggle allow it, it is inside the auto-approve template, it was drafted from one message, its budget is below the thresholds, and no recent circuit breaker trip applies. A plan with a workflow step always needs confirmation.
- Every start goes through the identity provider. The `state` is used one time, and the user who signed in must be the owner.
- The offline refresh token goes to the workflow only inside an encrypted ticket.
- Credentials with `delegated: true` cannot draft, authorize, approve, add a message, or stop.
- The report of a delegation is written to the Session one time. The workflow delivers it, or the backend does it when the owner opens the Session.
- `maxChainsPerUser` limits the active delegations of one user.
- `GET /background-tasks` lists the plans that wait for confirmation, the delegations and the long tasks of the signed-in user in all their Sessions. It never lists those of a Session shared with them, or of a Session the policy does not let them read. Its counts of what waits or runs do not depend on the status filter. The state of an active delegation is read from the workflow, at most 4 at a time; the state of a long task is the last one the backend read. Every action in that list is the route of the Session that the task belongs to.

## 13. Frontend

- The chat page, the floating panel, and the entity tab show the same Sessions from the same backend. The screen built from stored records is the same as the screen built from the stream.
- Enter inserts while a Run is `running` and sends when no Run is active. Ctrl+Enter or Cmd+Enter queues. While a Run waits for approval, both queue.
- After a lost connection, the page tries again at most 5 times, with waits from 1 to 15 seconds. A 503 is sent again at most 3 times, after `Retry-After`.
- With Signals, the list updates on events and polls every 15 seconds. Without Signals, it polls every 3 seconds while a Session runs.
- A new Session is created by the first message or the first image, one time.
- The panel keeps its Session while it is closed. When it is not pinned, a click outside closes it. It is not shown on the chat pages.
- Markdown shows no remote images and no HTML, and only safe links are active.
- A result component of a plugin gets the result of its tool. Without one, the result is shown as text.
- Both frontend systems have the same screens. The new system mounts the panel itself; in the legacy system, the app does.

## 14. Memory module

- Memories belong to one user. No route, action, or administrator reads the memories of another user.
- Only text that the user typed, with a matching quote, becomes a `stated` long-term memory. Everything else is `inferred` and short-term.
- A short-term memory expires. Each use extends it, and use in enough different Runs makes it long-term (unpinned by default).
- Only long-term memories can be pinned. Pinned memories fill the stable Core prefix block (up to `coreMaxChars`) without incrementing usage; unpinned long-term memories, overflowing pinned memories, and short-term memories are retrieved by per-Run weighted recall (optionally fused with vector similarity via RRF and falling back to full-text search).
- Recall results stay snapshotted within a Run and refresh only when a new inserted user message arrives.
- When the limit is reached, similar short-term memories are merged first. Long-term memories are never merged or deleted automatically.
- Extraction runs in the background after a Run. It is tried at most 3 times for each Run.
- Organizing shows a preview first. Applying it is one transaction, and it stops when a source memory changed.
- Repository memory needs an entity that the user can read. The files are read with the credentials of the backend and cached.

## 15. Knowledge module

- The sync adds changed documents, skips unchanged ones, and removes documents that are gone. An error that is not a 404 keeps the indexed page.
- Search returns only entities that the user can read. Outline, section, and draft give the same answer for a missing and an unreadable document.
- Search is full-text only when no embedding is configured. Otherwise it joins full-text and vector results, unless the full-text result has a clear first place.
- `knowledge.draft_org_doc` returns text. It writes nothing.

## 16. Startup and optional parts

- An invalid configuration stops the backend at startup, and the message names the key. Two extensions with the same id also stop it.
- The memory and knowledge modules need PostgreSQL and stop the backend on SQLite. Each package has its own migration table.
- Signals, Notifications, the permission framework, and all backend modules are optional. Without them, the core chat works.
- The scheduled tasks for expired Runs, retention, and unused images run on one replica at a time.
