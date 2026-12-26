---
'@kwkevinchan/backstage-plugin-ai-chat-backend': minor
---

Add MCP OAuth 2.1 backend support with AES-256-GCM encrypted token and DCR client persistence (`20260120000000_mcp_oauth.js`), `aiChat.mcp.oauth` and `aiChat.mcpServers.<id>.auth` configuration (Static Client, CIMD, DCR, Keycloak scope/split-horizon overrides), `expectedIssuer` and RFC 9207 `iss` validation, SSRF-safe discovery/token calls, per-`(serverId, userRef)` single-flight 401 refresh rotation locking, and four `/mcp/*` HTTP endpoints.
