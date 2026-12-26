English | [繁體中文](../zh-TW/user-guide/04-connect-mcp-servers.md)

# 04 — Connect MCP Servers

## Goal

Add tools from external MCP servers to AI Chat alongside Backstage actions. Control which tools are exposed, which tools are read-only, and how to stop a server from silently changing tool definitions.

**When to use**

- You want the model to use internal or external MCP servers for document search, monitoring, ticketing, or similar tasks.
- Those tools are not Backstage actions and you do not want to write a Backstage plugin for them.

**When not to use**

- The capability is already a Backstage action: see [03 — Add Backstage Actions as Toolsets](03-add-backstage-actions.md).
- Each user must connect to the MCP server with their own identity: currently only static `headers` in config are supported, shared across all users. AI Chat does not implement OAuth or per-user tokens for MCP servers.
- You do not trust the operator of the MCP server: the server controls tool descriptions and input schemas sent to the model. Narrow scope with `allowTools` and pin reviewed definitions with `toolHashes`.

## Prerequisites

- Completed [01 — Install and Connect a Model](01-install-and-connect.md).
- An MCP server URL (Streamable HTTP, or SSE at the same URL) or a local command to run it.
- Credentials stored in environment variables if the server requires authentication.
- For terms, see the [Glossary](../glossary.md): MCP server, MCP tool, toolset, read-only, egress, approval.

## Steps

1. Define the server under `aiChat.mcpServers` in `app-config.yaml`. Each key is a server id:

   ```yaml
   aiChat:
     mcp:
       boundarySecret: ${MCP_BOUNDARY_SECRET}
     mcpServers:
       docs:
         url: https://mcp.example.com/mcp
         headers:
           Authorization: Bearer ${MCP_DOCS_TOKEN}
         timeoutSeconds: 30
         allowTools: ['get_*', 'search_*', 'update_*']
         denyTools: ['update_secret*']
         readOnlyTools: ['get_*', 'search_*']
   ```

   - Set either `url` or `command` on each server, never both and never neither.
   - `url` must use `http:` or `https:`. The backend tries Streamable HTTP first and falls back to SSE at the same URL if rejected.
   - `headers` values are secret fields. Inject them with `${ENV_VAR}` instead of hardcoding. Every request sends them, shared by all users.
   - `timeoutSeconds` is the wait limit for connecting or calling a tool: integer from 1 to 600, default 30.

2. Choose which remote tools to expose. `allowTools` and `denyTools` match remote tool names, where `*` matches any characters:

   - Omit `allowTools`: expose every tool not blocked by `denyTools`.
   - `allowTools: []`: expose no tools.
   - Tool matches both `allowTools` and `denyTools`: `denyTools` wins and hides the tool.
   - Keep the exposed set as small as possible. Tools outside `allowTools` are never listed, validated, or called.

3. Choose which tools are read-only. List confirmed read-only remote tool name patterns in `readOnlyTools`. Read-only MCP tools run directly; all other MCP tools require user approval.

   A remote server's own `readOnlyHint` or `destructiveHint` only appears in tool descriptions and logs. It never marks a tool read-only; only `readOnlyTools` does.

4. Add MCP tools to a toolset. An MCP tool id has the form `<prefix>:<remote tool name>`. When `prefix` is unset, it defaults to the server id (for example `docs:get_page` and `docs:search_pages`). Match those ids in `aiChat.toolsets`:

   ```yaml
   aiChat:
     toolsets:
       docs:
         title: Documentation (MCP)
         actions: ['docs:*']
         default: true
         egress: true
   ```

   - MCP tools outside every toolset are not offered to the model. When `aiChat.toolsets` is unset, the implicit `default` toolset includes all tools, including MCP tools.
   - If the MCP server is outside your organization, set `egress: true`. Tool inputs are sent to that server, so every tool in that toolset asks for approval even when read-only.
   - `prefix` must start with a letter, use only letters, digits, `-`, and `_`, be at most 64 characters, and be unique across servers.
   - The model adapter replaces `:` with `_` and shortens names longer than 64 characters, so keep `prefix` short.

5. (Recommended) Pin tool definitions. The MCP server controls tool descriptions and input schemas sent to the model. A silent change could inject malicious instructions. The backend computes a SHA-256 hash for each tool:

   - On first sight of a tool, the backend records its definition as the baseline and logs `MCP server <id> tool <name> definition sha256:<hash>` at `info`.
   - If the definition changes later, the default (`onToolChange: block`) hides the tool until it matches the baseline again. `onToolChange: warn` logs the change and accepts the new definition.
   - Baselines live in memory only. After a backend restart, the backend trusts the definition returned at that time.
   - To avoid that, set `toolHashes` with your reviewed hashes. When `toolHashes` is set, only listed tools whose hashes match are exposed; unlisted tools are hidden.

   ```yaml
   aiChat:
     mcpServers:
       docs:
         url: https://mcp.example.com/mcp
         toolHashes:
           get_page: sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
           search_pages: sha256:fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210
         onToolChange: block
   ```

   The hashes above are placeholders. Real hashes are 64 hex digits, with or without the `sha256:` prefix. Start once without `toolHashes`, review the server's tool definitions, then copy the hashes from the backend logs.

6. Set `aiChat.mcp.boundarySecret`. The backend wraps MCP tool output between randomized boundary markers before sending it to the model so the model treats it as external data, not instructions. `boundarySecret` derives those markers. If unset, the backend uses a fixed fallback, which lets someone who knows the Session id and call id forge markers. Set a long random string.

7. (Development only) Start a local stdio MCP server:

   ```yaml
   aiChat:
     mcpServers:
       local:
         command: node
         args: ['./tools/mcp-server.js']
         env:
           API_TOKEN: ${LOCAL_MCP_TOKEN}
   ```

   - The backend runs only the `command` in config. Model input never starts a process.
   - `args` is passed as an argument list, not through a shell.
   - The child process does not inherit the backend's environment. It receives only a minimal default set (such as `PATH`) plus `env`.
   - A stdio server cannot set `headers`. An HTTP server cannot set `args` or `env`.

8. Restart the backend and verify the connection. If connecting fails, logs show `MCP server <id> could not connect: <reason>`. If it succeeds, nothing prints immediately. The first time a Session lists tools (for example when opening a Session), the logs print each tool's hash line (see Step 5).

   Check the tool list with `GET /api/ai-chat/sessions/<session id>/tools`. Each MCP tool's `readOnly` field reflects `readOnlyTools`.

## Result

- MCP tools follow the same rules as Backstage actions: toolsets, tool policy, approval, output redaction (`toolOutput`), write limit (`writesPerMinute`), and auditing.
- Read-only MCP tools run immediately. All other MCP tools pause the Run in `waiting_approval`.
- A slow, down, or disconnected MCP server only hides its own tools and does not block other tools. The backend retries with backoff from 0.5 seconds up to 30 seconds.
- Tool lists are cached for up to 30 seconds. When the server sends `tools/list_changed`, the backend clears the cache and reloads on the next list call.
- Outputs are wrapped in boundary markers by default (`untrustedResults: true`). Built-in Backstage actions are not wrapped.
- External content is capped. Tool descriptions are trimmed to 2,000 characters (titles to 200) before reaching the model. Tool results are read up to 1,000,000 characters before `maxToolOutputChars` applies.
- Extra-credential connections for a server are closed after 15 minutes of inactivity, and each server keeps at most 32 such connections (closing the least recently used when full); the shared connection stays open.
- MCP tools enter the on-demand tool directory by default so connecting servers with many tools does not send every schema on every step. Use `aiChat.toolLoading.hints` to add short source descriptions, bind domain tools in Skills (`tools`), or pin frequently used tools in `aiChat.toolLoading.alwaysLoad`. See [20 — Manage Many Tools and Bind Tools to Skills](20-manage-many-tools.md).

Keys used in this guide:

| Key                                | Default   | Description                                                |
| ---------------------------------- | --------- | ---------------------------------------------------------- |
| `mcpServers.<id>.url`              | None      | Streamable HTTP URL. Mutually exclusive with `command`     |
| `mcpServers.<id>.command`          | None      | Command for a stdio server (development only)              |
| `mcpServers.<id>.headers`          | Empty     | Headers sent on every request; secret values               |
| `mcpServers.<id>.timeoutSeconds`   | 30        | Integer from 1 to 600                                      |
| `mcpServers.<id>.prefix`           | Server id | Tool id prefix                                             |
| `mcpServers.<id>.allowTools`       | All       | Remote tool name patterns to expose; `[]` exposes none     |
| `mcpServers.<id>.denyTools`        | Empty     | Patterns never exposed; overrides `allowTools`             |
| `mcpServers.<id>.readOnlyTools`    | Empty     | Patterns treated as read-only; all others require approval |
| `mcpServers.<id>.untrustedResults` | `true`    | Whether to wrap tool output in boundary markers            |
| `mcpServers.<id>.toolHashes`       | Unset     | Pinned definition hashes; `{}` exposes none                |
| `mcpServers.<id>.onToolChange`     | `block`   | Action when a definition changes: `block` or `warn`        |
| `mcp.boundarySecret`               | Fallback  | Secret used to derive output boundary markers              |

`aiChat.mcp` has only `boundarySecret`. It does not set timeouts or retries. For all keys, see the [Configuration Reference](../reference/configuration.md).

## Troubleshooting

| Symptom                                                                                                                    | Cause and action                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Backend fails to start with `aiChat.mcpServers.<id> must set url or command`                                               | Neither `url` nor `command` is set. Add one of them                                                                                                                            |
| Backend fails to start with `aiChat.mcpServers.<id> must set url or command, not both`                                     | Both `url` and `command` are set. Remove one                                                                                                                                   |
| Backend fails to start with `aiChat.mcpServers.<id>.prefix duplicates <other id>`                                          | Two servers share a `prefix`. Rename one                                                                                                                                       |
| Backend fails to start with `aiChat.mcpServers.<id> must not set headers on a stdio server`                                | A stdio server cannot set `headers`. Use `env` instead                                                                                                                         |
| Logs show `MCP server <id> could not connect: ...`                                                                         | Connection failed. Check `url`, network, and `headers` credentials. For a stdio server, `ENOENT` means `command` was not found                                                 |
| Logs show `MCP server <id> did not accept Streamable HTTP; trying SSE`                                                     | The server rejected Streamable HTTP, so the backend fell back to SSE. If it connects afterward, this is normal                                                                 |
| The model cannot see an MCP tool                                                                                           | Check in order: the server connected; the tool is not blocked by `denyTools` and is in `allowTools`; it matches a toolset; it is listed in `toolHashes` with a matching hash   |
| Logs show `MCP server <id> tool <name> changed its description or input schema since it was first seen; it is not offered` | The server changed the tool definition. Review it; if trusted, restart the backend, set `onToolChange: warn`, or update `toolHashes`. Also emits audit event `mcp-tool-change` |
| A read-only MCP tool still asks for approval                                                                               | Its name does not match `readOnlyTools`, or its toolset has `egress: true`                                                                                                     |
| Logs show `MCP tool <id> is provided by more than one server; the first one is used`                                       | Two servers expose the same tool id. Change one server's `prefix`                                                                                                              |

---

Previous: [03 — Add Backstage Actions as Toolsets](03-add-backstage-actions.md) | Next: [05 — Add Skills](05-add-skills.md) | Back to [User Guide](README.md)
