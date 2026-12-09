English | [繁體中文](../zh-TW/user-guide/02-configure-agents-toolsets-and-skills.md)

# 02 — Configure Agents, Toolsets, and Skills

## Goal

Define named agents, enable built-in or MCP toolsets, and load Markdown skills.

## Prerequisites

- Completed [01 — Install and Connect](01-install-and-connect.md).

## Steps

1. Configure named agents under `aiChat.agents` in `app-config.yaml`:

   ```yaml
   aiChat:
     agents:
       default:
         title: Platform Assistant
         systemPrompt: Answer platform engineering questions concisely.
         toolsets:
           - catalog
   ```

2. Configure MCP servers under `aiChat.mcpServers` if you want remote MCP tools:

   ```yaml
   aiChat:
     mcpServers:
       docs:
         transport: streamable-http
         url: https://mcp.example.com/sse
   ```

3. Configure reusable Markdown skills under `aiChat.skills.paths` if your team maintains skill files.
4. Restart the backend and check `GET /api/ai-chat/toolsets`.

## Result

The chat composer lists the configured agents and enabled toolsets. Skills load on demand during a run.

## Troubleshooting

- If an MCP server does not appear in `/toolsets`, inspect backend logs for connection or SSRF rejection messages.
- If a toolset is missing for a user, check `ai-chat.toolset.use` in [Permissions Reference](../reference/permissions.md).

---

Previous: [01 — Install and Connect](01-install-and-connect.md) | Next: [03 — Configure Permissions and Approvals](03-configure-permissions-and-approvals.md) | Back to [User Guide](README.md)
