English | [繁體中文](zh-TW/glossary.md)

# Glossary

This glossary defines the standard terms used across all Backstage AI Chat documentation.

| Term                 | Definition                                                                                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Session**          | A persisted conversation owned by one Backstage user (`ownerRef`). A session stores an ordered `ItemLog`, shares, attachments, and queue items.                                                               |
| **Run**              | One execution turn inside a session. A session allows at most one active run at a time.                                                                                                                       |
| **ItemLog**          | The append-only sequence of persisted session records (`user`, `assistant`, `tool_call`, `tool_result`, `approval`, `reasoning`, `note`, `summary`, `async_task`). Each item has a strictly increasing `seq`. |
| **Approval**         | A recorded user decision (`allow` or `deny`) bound to one `callId`. Write tools (`readOnly: false`) do not execute without an `allow` approval.                                                               |
| **Lease / Fence**    | A database-backed lock held by the backend replica running a `Run`. Every write to `ItemLog` checks the fence token to block split-brain replicas.                                                            |
| **Toolset**          | A named group of tools (Backstage Actions, built-in tools, MCP servers, or AsyncTask tools) that an agent or user can enable.                                                                                 |
| **Skill**            | A reusable Markdown instruction bundle loaded into the agent context on demand.                                                                                                                               |
| **AsyncTask**        | A long-running external job (such as a Temporal workflow or A2A task) rendered as a live status card and polled through the backend.                                                                          |
| **AgentRuntime**     | An optional backend runtime registered through `aiChatHarnessExtensionPoint` that delegates a session turn to an external platform (`a2a`, `workflow-webhook`, `dify`).                                       |
| **Share**            | A read-only grant that lets another Backstage user read a session up to `upToSeq` and tool outputs up to `outputsUpToSeq`.                                                                                    |
| **Fork**             | A new session copied from an existing or expired session snapshot and owned by the caller.                                                                                                                    |
| **Queue**            | Pending user messages stored for a session while a run is active and dispatched in order when the active run finishes.                                                                                        |
| **Attachment**       | An uploaded file or image stored in PostgreSQL or S3-compatible object storage and scoped to one session.                                                                                                     |
| **Context Provider** | A backend component that injects structured context (such as the active Backstage catalog entity) into the model input.                                                                                       |
| **Retention**        | Background cleanup policy that expires old sessions, removes attachments, and optionally keeps read-only expired snapshots for forking.                                                                       |
