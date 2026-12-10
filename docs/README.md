English | [繁體中文](zh-TW/README.md)

# Documentation Index

This index organizes all public documentation for Backstage AI Chat by reader goal.

## Start Here

- [Local Walkthrough](walkthrough.md) — Run the plugin locally end to end with the fake LLM server.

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
- [04 — Use Chat Panel and Entity Tab](user-guide/04-use-chat-panel-and-entity-tab.md)
- [10 — Hand Long Tasks to Temporal or A2A](user-guide/10-async-tasks.md)
- [11 — Connect External AgentRuntimes](user-guide/11-external-runtimes.md)
- [12 — Database, Retention and Multiple Replicas](user-guide/12-storage-retention-and-replicas.md)
- [13 — Notify About Interrupted Replies](user-guide/13-notifications.md)
- [14 — Troubleshoot Common Problems](user-guide/14-troubleshoot.md)
- [15 — Use the Chat](user-guide/15-use-chat.md)
- [16 — Share and Copy a Conversation](user-guide/16-share-and-fork.md)

## Extend

- [Extend Index](extend/README.md)
- [Write an External AgentRuntime Module](extend/agent-runtime.md)
- [Connect a Model Provider That Is Not Built In](extend/model-provider.md)
- [Draw a Custom Card for a Tool Result](extend/tool-result-views.md)
- [Let Users Reference Your Data in a Message](extend/reference-sources.md)
- [Open the Side Panel from Your Plugin with a Prompt](extend/launch-from-your-plugin.md)
- [Let an External Worker Verify the Grant and Report Progress](extend/async-task-worker.md)

## Reference and Contracts

- [Reference Index](reference/README.md)
- [Configuration Reference](reference/configuration.md)
- [Permissions Reference](reference/permissions.md)
- [Security Reference](reference/security.md)
- [Public Interfaces](public-interfaces.md)

## Architecture, Observability, and Code Tour

- [Architecture](architecture.md)
- [Observability](observability.md)
- [Code Tour Index](code-tour/README.md)
