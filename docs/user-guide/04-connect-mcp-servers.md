English | [繁體中文](../zh-TW/user-guide/04-connect-mcp-servers.md)

# 04 — Connect MCP Servers

## Goal

Add tools from external MCP servers to AI Chat alongside Backstage actions. Control which tools are exposed, which tools are read-only, and how to stop a server from silently changing tool definitions.

**When to use**

- You want the model to use internal or external MCP servers for document search, monitoring, ticketing, or similar tasks.
- Those tools are not Backstage actions and you do not want to write a Backstage plugin for them.

**When not to use**

- The capability is already a Backstage action: see [03 — Add Backstage Actions as Toolsets](03-add-backstage-actions.md).
- You do not trust the operator of the MCP server: the server controls tool descriptions and input schemas sent to the model. Narrow scope with `allowTools` and pin reviewed definitions with `toolHashes`.

**Per-user authentication**

- Shared static credentials (`headers` / `env`) work out of the box when every user can share one service credential.
- When each user must connect with their own identity, configure `auth.mode: oauth` (standard MCP OAuth 2.1 with Authorization Code + PKCE for internal Keycloak 26.8.2 or external SaaS MCP servers), or install a backend module using `aiChatMcpCredentialsExtensionPoint` from `@kwkevinchan/backstage-plugin-ai-chat-node` for custom Vault or token-exchange flows.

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

8. (Optional) Configure per-user OAuth 2.1 (`auth.mode: oauth`). Use this when each user must authorize with their own account against an internal IdP (such as Keycloak 26.8.2) or an external SaaS MCP server:

   ```yaml
   aiChat:
     mcp:
       boundarySecret: ${MCP_BOUNDARY_SECRET}
       oauth:
         encryptionKey: ${MCP_OAUTH_ENCRYPTION_KEY}
         redirectUri: https://portal.example.com/api/ai-chat/mcp/oauth/callback
         frontendReturnBaseUrl: https://portal.example.com
     mcpServers:
       corp:
         url: https://mcp.corp.internal/mcp
         auth:
           mode: oauth
           clientId: backstage-mcp
           clientSecret: ${MCP_CORP_CLIENT_SECRET}
           expectedIssuer: https://idp.corp.internal/realms/platform
           scopes: ['openid', 'offline_access', 'mcp-audience']
   ```

   - Generate a 32-byte base64 `encryptionKey` (for example `openssl rand -base64 32`). Tokens and dynamic client secrets are encrypted at rest with AES-256-GCM; the backend fails fast on startup if any OAuth server is enabled without `encryptionKey`.
   - Client registration priority: pre-registered static client (`clientId` / `clientSecret`) > Client ID Metadata Document (`clientMetadataUrl`) > Dynamic Client Registration (`allowDynamicRegistration: true`, default `false`).
   - For Keycloak 26.8.2 (which does not enable RFC 8707 `resource` indicators by default), list the Keycloak Client Scope that carries your Audience Mapper in `scopes`. For Docker or Kubernetes split-horizon setups, override `authorizationUrl` and `tokenUrl` explicitly while keeping `expectedIssuer` locked.
   - Discovery, token, registration, and revocation URLs enforce HTTPS and block private network addresses by default (`allowHttp: false`, `allowPrivateNetwork: false`). Set them to `true` only for trusted internal or local development networks.
   - When at least one OAuth MCP server is configured, signed-in users see an **MCP accounts** control in the chat toolbar showing each server's status (`Not connected`, `Connected`, `Reconnect required`) with **Connect**, **Reconnect**, and **Disconnect** actions. Returning from authorization automatically refreshes the session's tool list; failed callbacks display a dismissible error banner (`?mcpAuthError=`). When no OAuth MCP servers are configured, the chat toolbar stays unchanged.
   - The sign-in must finish in the browser that started it: the start request sets the Backstage user cookie, and the callback checks it. The host of `redirectUri` must be the host of the backend. When the app and the backend have different origins, `backend.cors.credentials` must be `true`, as in the Backstage default. The same applies to the per-user sign-in of A2A agents.

9. Restart the backend and verify the connection. If connecting fails, logs show `MCP server <id> could not connect: <reason>`. Static servers connect on demand or startup; OAuth servers stay fail-closed and never pre-connect without a signed-in user's token. The first time a Session lists tools (for example when opening a Session), the logs print each tool's hash line (see Step 5).

   Check the tool list with `GET /api/ai-chat/sessions/<session id>/tools` and personal OAuth server status with `GET /api/ai-chat/mcp/servers`. Each MCP tool's `readOnly` field reflects `readOnlyTools`.

## Result

- MCP tools follow the same rules as Backstage actions: toolsets, tool policy, approval, output redaction (`toolOutput`), write limit (`writesPerMinute`), and auditing.
- Read-only MCP tools run immediately. All other MCP tools pause the Run in `waiting_approval`.
- A slow, down, or disconnected MCP server only hides its own tools and does not block other tools. Static connections retry with backoff from 0.5 seconds up to 30 seconds; per-user HTTP 401/403 responses are isolated to that user and never trigger global backoff for other users.
- Tool lists are cached for up to 30 seconds. When the server sends `tools/list_changed`, the backend clears the cache and reloads on the next list call.
- Outputs are wrapped in boundary markers by default (`untrustedResults: true`). Built-in Backstage actions are not wrapped.
- External content is capped. Tool descriptions are trimmed to 2,000 characters (titles to 200) before reaching the model. Tool results are read up to 1,000,000 characters before `maxToolOutputChars` applies.
- Per-user connections are pooled by user identity (`userRef`), closed after `aiChat.mcp.endpointIdleMs` (default 15 minutes) of inactivity, and capped at `aiChat.mcp.maxEndpoints` (default 32) per server; Streamable HTTP rotates `Authorization` headers without reconnecting, and concurrent 401 token refreshes are serialized per `(serverId, userRef)`.
- MCP tools enter the on-demand tool directory by default so connecting servers with many tools does not send every schema on every step. Use `aiChat.toolLoading.hints` to add short source descriptions, bind domain tools in Skills (`tools`), or pin frequently used tools in `aiChat.toolLoading.alwaysLoad`. See [20 — Manage Many Tools and Bind Tools to Skills](20-manage-many-tools.md).

Keys used in this guide:

| Key                                             | Default                                    | Description                                                                          |
| ----------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------ |
| `mcpServers.<id>.url`                           | None                                       | Streamable HTTP URL. Mutually exclusive with `command`                               |
| `mcpServers.<id>.command`                       | None                                       | Command for a stdio server (development only)                                        |
| `mcpServers.<id>.headers`                       | Empty                                      | Static headers sent on every request; secret values                                  |
| `mcpServers.<id>.auth.mode`                     | `static`                                   | `static` (shared headers/env) or `oauth` (per-user OAuth 2.1)                        |
| `mcpServers.<id>.auth.clientId`                 | Unset                                      | Pre-registered static OAuth client id                                                |
| `mcpServers.<id>.auth.clientSecret`             | Unset                                      | Pre-registered static OAuth client secret                                            |
| `mcpServers.<id>.auth.clientMetadataUrl`        | Unset                                      | Client ID Metadata Document (CIMD) URL                                               |
| `mcpServers.<id>.auth.allowDynamicRegistration` | `false`                                    | Allow RFC 7591 Dynamic Client Registration fallback                                  |
| `mcpServers.<id>.auth.expectedIssuer`           | Unset                                      | Expected OAuth issuer URL verified against discovery metadata and callback `iss`     |
| `mcpServers.<id>.auth.scopes`                   | Unset                                      | Scopes requested during OAuth authorization (for example Keycloak audience scopes)   |
| `mcpServers.<id>.auth.authorizationUrl`         | Unset                                      | Optional static override for the authorization endpoint                              |
| `mcpServers.<id>.auth.tokenUrl`                 | Unset                                      | Optional static override for the token endpoint                                      |
| `mcpServers.<id>.auth.allowHttp`                | `false`                                    | Allow `http://` OAuth endpoints (development only)                                   |
| `mcpServers.<id>.auth.allowPrivateNetwork`      | `false`                                    | Allow private/loopback OAuth endpoints (internal/dev networks)                       |
| `mcpServers.<id>.timeoutSeconds`                | 30                                         | Integer from 1 to 600                                                                |
| `mcpServers.<id>.prefix`                        | Server id                                  | Tool id prefix                                                                       |
| `mcpServers.<id>.allowTools`                    | All                                        | Remote tool name patterns to expose; `[]` exposes none                               |
| `mcpServers.<id>.denyTools`                     | Empty                                      | Patterns never exposed; overrides `allowTools`                                       |
| `mcpServers.<id>.readOnlyTools`                 | Empty                                      | Patterns treated as read-only; all others require approval                           |
| `mcpServers.<id>.untrustedResults`              | `true`                                     | Whether to wrap tool output in boundary markers                                      |
| `mcpServers.<id>.toolHashes`                    | Unset                                      | Pinned definition hashes; `{}` exposes none                                          |
| `mcpServers.<id>.onToolChange`                  | `block`                                    | Action when a definition changes: `block` or `warn`                                  |
| `mcp.boundarySecret`                            | Fallback                                   | Secret used to derive output boundary markers                                        |
| `mcp.maxEndpoints`                              | 32                                         | Maximum cached per-user connections per MCP server                                   |
| `mcp.endpointIdleMs`                            | 900000                                     | Idle timeout (ms) before closing an inactive per-user connection                     |
| `mcp.oauth.encryptionKey`                       | Unset                                      | Required 32-byte key (base64 or 64-char hex) when any server uses `auth.mode: oauth` |
| `mcp.oauth.redirectUri`                         | `<backend>/api/ai-chat/mcp/oauth/callback` | OAuth callback URL registered with the authorization server                          |
| `mcp.oauth.frontendReturnBaseUrl`               | `app.baseUrl`                              | Base URL used when redirecting users back to Backstage after OAuth callback          |

For all keys, see the [Configuration Reference](../reference/configuration.md).

## Troubleshooting

| Symptom                                                                                                                    | Cause and action                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend fails to start with `aiChat.mcpServers.<id> must set url or command`                                               | Neither `url` nor `command` is set. Add one of them                                                                                                                                                                                     |
| Backend fails to start with `aiChat.mcpServers.<id> must set url or command, not both`                                     | Both `url` and `command` are set. Remove one                                                                                                                                                                                            |
| Backend fails to start with `aiChat.mcpServers.<id>.prefix duplicates <other id>`                                          | Two servers share a `prefix`. Rename one                                                                                                                                                                                                |
| Backend fails to start with `aiChat.mcpServers.<id> must not set headers on a stdio server`                                | A stdio server cannot set `headers`. Use `env` instead                                                                                                                                                                                  |
| Backend fails to start with `aiChat.mcp.oauth.encryptionKey` error                                                         | At least one server uses `auth.mode: oauth`, but `encryptionKey` is missing or not 32 bytes. Provide a 32-byte base64 or hex key via env var                                                                                            |
| Banner shows `MCP authorization failed issuer verification` (`?mcpAuthError=issuer_mismatch`)                              | Discovery metadata or callback `iss` did not match `expectedIssuer`. Verify `expectedIssuer` matches the authorization server's exact issuer string                                                                                     |
| Banner shows `MCP authorization failed (user_mismatch)`                                                                    | The callback arrived without the user cookie of the user who started the sign-in. Start it again from this browser, and check `redirectUri` and `backend.cors.credentials`                                                              |
| MCP account status shows `Reconnect required`                                                                              | The user's refresh token was rejected or revoked. Click **Reconnect** in **MCP accounts** to authorize again                                                                                                                            |
| Logs show `MCP server <id> could not connect: ...`                                                                         | Connection failed. Check `url`, network, and `headers` credentials. For a stdio server, `ENOENT` means `command` was not found                                                                                                          |
| Logs show `MCP server <id> did not accept Streamable HTTP; trying SSE`                                                     | The server rejected Streamable HTTP, so the backend fell back to SSE. If it connects afterward, this is normal                                                                                                                          |
| The model cannot see an MCP tool                                                                                           | Check in order: the server connected (and user connected in **MCP accounts** for OAuth servers); the tool is not blocked by `denyTools` and is in `allowTools`; it matches a toolset; it is listed in `toolHashes` with a matching hash |
| Logs show `MCP server <id> tool <name> changed its description or input schema since it was first seen; it is not offered` | The server changed the tool definition. Review it; if trusted, restart the backend, set `onToolChange: warn`, or update `toolHashes`. Also emits audit event `mcp-tool-change`                                                          |
| A read-only MCP tool still asks for approval                                                                               | Its name does not match `readOnlyTools`, or its toolset has `egress: true`                                                                                                                                                              |
| Logs show `MCP tool <id> is provided by more than one server; the first one is used`                                       | Two servers expose the same tool id. Change one server's `prefix`                                                                                                                                                                       |

---

Previous: [03 — Add Backstage Actions as Toolsets](03-add-backstage-actions.md) | Next: [05 — Add Skills](05-add-skills.md) | Back to [User Guide](README.md)
