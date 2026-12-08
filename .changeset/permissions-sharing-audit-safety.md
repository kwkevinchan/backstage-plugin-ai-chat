---
'@kwkevinchan/backstage-plugin-ai-chat-backend': patch
'@kwkevinchan/backstage-plugin-ai-chat': patch
---

Close gaps in permissions, the sharing boundary and audit safety.

- A share's tool-output bound now also applies to `note` items, so a sharee no longer receives the summary, error and link of an async task past the bound from `GET /sessions/:id` (it already applied to the async-task route).
- Changing a live share with `includeLaterToolOutputs: false` no longer moves an earlier bound (such as "no tool output") forward and exposes the history.
- A failed audit event now carries only the name of the error class. Database and tool error messages, which can hold SQL with the text of the user, are no longer written to the auditor.
- A policy that denies `ai-chat.session.read` now also answers `404` on the queue, the model inputs of a run and expired sessions (read and copy), and the lists of sessions and expired sessions leave out sessions the caller may not read.
- The share dialog and the docs now say that a copy brings the references and the page of the messages, and describe what the audit log covers.
