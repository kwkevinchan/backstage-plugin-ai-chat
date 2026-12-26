English | [繁體中文](zh-TW/README.md)

# Documentation Index

This index organizes all public documentation for Backstage AI Chat by reader and by when to read each page.

## Who Reads What

| Reader                                               | Read when                                                                                                                         | Start with                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Platform engineer who installs the plugin            | You want to see AI Chat run, then add it to your Backstage app and operate it                                                     | [00 — Try Locally](user-guide/00-try-locally.md), [01 — Install and Connect a Model](user-guide/01-install-and-connect.md), [06 — Tool Policy and Approvals](user-guide/06-tool-policy-and-approvals.md), [07 — Permission Policy](user-guide/07-configure-permissions.md)                                                                                                                                                                                                                                   |
| Person who writes Agents, tools, or Skills           | You define what the model can do, which tools it can call, and which tools need a human                                           | [02 — Configure Agents](user-guide/02-configure-agents.md), [03 — Add Backstage Actions](user-guide/03-add-backstage-actions.md), [04 — Connect MCP Servers](user-guide/04-connect-mcp-servers.md), [05 — Add Skills](user-guide/05-add-skills.md), [11 — Connect External AgentRuntimes](user-guide/11-external-runtimes.md)                                                                                                                                                                                |
| Operator who runs AI Chat in production              | You size limits, keep the database, handle interrupted replies, search knowledge, remember users, delegate work, or fix a problem | [08 — Set Run Limits](user-guide/08-set-limits.md), [12 — Database, Retention and Replicas](user-guide/12-storage-retention-and-replicas.md), [13 — Notifications](user-guide/13-notifications.md), [17 — Search Catalog Knowledge](user-guide/17-search-knowledge.md), [18 — Remember Users and Repositories](user-guide/18-remember-users.md), [19 — Delegate Work to a Code Agent](user-guide/19-delegate-work.md), [14 — Troubleshoot](user-guide/14-troubleshoot.md), [Observability](observability.md) |
| End user who chats with the Agents                   | You use the chat page, the floating panel, or the entity tab                                                                      | [15 — Use the Chat](user-guide/15-use-chat.md), [16 — Share and Copy a Conversation](user-guide/16-share-and-fork.md)                                                                                                                                                                                                                                                                                                                                                                                        |
| Developer who reads the code or builds on the plugin | You need the contracts, the design, or the code path of one feature                                                               | [Extend Index](extend/README.md), [Public Interfaces](public-interfaces.md), [Architecture](architecture.md), [Code Tour Index](code-tour/README.md), [Reference Index](reference/README.md)                                                                                                                                                                                                                                                                                                                 |

## Suggested Reading Order

1. [AI Chat Primer](primer.md) — one example that introduces the core terms.
2. [00 — Try Locally](user-guide/00-try-locally.md) — run a full Session with the fake model server.
3. [01 — Install and Connect a Model](user-guide/01-install-and-connect.md) — add AI Chat to your own Backstage app.
4. [02 — Configure Agents](user-guide/02-configure-agents.md), then the other numbered guides for the features you need.
5. [Configuration Reference](reference/configuration.md) and [Permissions Reference](reference/permissions.md) when you need an exact key or rule.
6. [Architecture](architecture.md) and the [Code Tour Index](code-tour/README.md) when you change the code, or the [Extend Index](extend/README.md) when you build on the plugin.

## Concepts

- [AI Chat Primer](primer.md) — One example that introduces Agent, model, tools, tool policy, permission, Session, Run, and Step.
- [How One Message Runs](how-it-works.md) — The code that does each step, from send to reply.
- [Concepts Map](concepts-to-plugin.md) — The config keys, HTTP routes, permissions, and frontend components of each concept.
- [Glossary](glossary.md) — The meaning and use of each term, and the terms that are easy to confuse.

## Task-Oriented User Guide

- [User Guide Index](user-guide/README.md)
- [00 — Try Locally](user-guide/00-try-locally.md)
- [01 — Install and Connect a Model](user-guide/01-install-and-connect.md)
- [02 — Configure Agents](user-guide/02-configure-agents.md)
- [03 — Add Backstage Actions as Toolsets](user-guide/03-add-backstage-actions.md)
- [04 — Connect MCP Servers](user-guide/04-connect-mcp-servers.md)
- [05 — Add Skills](user-guide/05-add-skills.md)
- [06 — Set the Tool Policy, Approvals, and the Write Limit](user-guide/06-tool-policy-and-approvals.md)
- [07 — Control Reads, Stops, and Toolsets with a Permission Policy](user-guide/07-configure-permissions.md)
- [08 — Set Run Limits](user-guide/08-set-limits.md)
- [09 — Set Image Attachments and Message Input Limits](user-guide/09-attachments-and-input.md)
- [10 — Hand Long Tasks to Temporal or A2A](user-guide/10-async-tasks.md)
- [11 — Connect External AgentRuntimes](user-guide/11-external-runtimes.md)
- [12 — Database, Retention and Multiple Replicas](user-guide/12-storage-retention-and-replicas.md)
- [13 — Notify About Interrupted Replies](user-guide/13-notifications.md)
- [14 — Troubleshoot Common Problems](user-guide/14-troubleshoot.md)
- [15 — Use the Chat](user-guide/15-use-chat.md)
- [16 — Share and Copy a Conversation](user-guide/16-share-and-fork.md)
- [17 — Search Catalog Knowledge](user-guide/17-search-knowledge.md)
- [18 — Remember Users and Repositories](user-guide/18-remember-users.md)
- [19 — Delegate Work to a Code Agent](user-guide/19-delegate-work.md)

## Extend

- [Extend Index](extend/README.md)
- [Write an External AgentRuntime Module](extend/agent-runtime.md)
- [Connect a Model Provider That Is Not Built In](extend/model-provider.md)
- [Draw a Custom Card for a Tool Result](extend/tool-result-views.md)
- [Let Users Reference Your Data in a Message](extend/reference-sources.md)
- [Open the Side Panel from Your Plugin with a Prompt](extend/launch-from-your-plugin.md)
- [Contribute Page Context from Your Plugin](extend/page-context.md)
- [Let an External Worker Verify the Grant and Report Progress](extend/async-task-worker.md)

## Reference and Contracts

- [Reference Index](reference/README.md)
- [Configuration Reference](reference/configuration.md)
- [Permissions Reference](reference/permissions.md)
- [HTTP API Reference](reference/http-api.md)
- [Security Reference](reference/security.md)
- [Public Interfaces](public-interfaces.md)

## Architecture, Observability, and Code Tour

- [Behavior Specification](spec.md)
- [Architecture](architecture.md)
- [Observability](observability.md)
- [Code Tour Index](code-tour/README.md)
