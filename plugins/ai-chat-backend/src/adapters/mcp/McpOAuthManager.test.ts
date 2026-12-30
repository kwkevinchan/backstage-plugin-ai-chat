/*
 * Copyright 2026 The backstage-plugin-ai-chat Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import type { CallContext, ToolCallItem } from '@kwkevinchan/ai-chat-harness';
import { Server as LowLevelServer } from '@modelcontextprotocol/sdk/server/index';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types';
import type { Knex } from 'knex';
import { createDb } from '../../__testUtils__';
import type { McpOAuthGlobalConfig, McpServerConfig } from '../../config/mcp';
import type { Toolset } from '../../domain/toolset';
import { KnexMcpOAuthStore } from './KnexMcpOAuthStore';
import { McpOAuthManager } from './McpOAuthManager';
import { McpToolGateway } from './McpToolGateway';
import { openMcpSecret, sealMcpSecret } from './mcpOAuthCrypto';

jest.setTimeout(25_000);

const ENCRYPTION_KEY = Buffer.alloc(32, 0x42);
const MIGRATIONS_DIR = resolve(__dirname, '../../../migrations');

async function createMigratedDb(): Promise<Knex> {
  const db = await createDb();
  await db.migrate.latest({ directory: MIGRATIONS_DIR });
  return db;
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>(resolveListen => {
    server.listen(0, '127.0.0.1', () => resolveListen());
  });
  return (server.address() as AddressInfo).port;
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>(resolveClose => server.close(() => resolveClose()));
}

const defaultToolset = (): Toolset => ({
  id: 'default',
  actions: ['*'],
  exclude: [],
  default: true,
  egress: false,
});

function userCtx(userRef: string): CallContext {
  return {
    sessionId: `session-${userRef}`,
    runId: `run-${userRef}`,
    principal: {
      userRef,
      credentials: mockCredentials.user(userRef),
    },
  };
}

describe('mcpOAuthCrypto', () => {
  it('encrypts and decrypts with AES-256-GCM AAD binding and rejects tampered binding', () => {
    const sealed = sealMcpSecret(
      { access_token: 'demo-access' },
      { userRef: 'user:default/alice', serverId: 'kc', issuer: 'https://idp' },
      ENCRYPTION_KEY,
    );
    expect(sealed).not.toContain('demo-access');
    expect(
      openMcpSecret<{ access_token: string }>(
        sealed,
        {
          userRef: 'user:default/alice',
          serverId: 'kc',
          issuer: 'https://idp',
        },
        ENCRYPTION_KEY,
      ),
    ).toEqual({ access_token: 'demo-access' });

    expect(() =>
      openMcpSecret(
        sealed,
        { userRef: 'user:default/bob', serverId: 'kc', issuer: 'https://idp' },
        ENCRYPTION_KEY,
      ),
    ).toThrow(/binding mismatch/);
  });
});

describe('McpOAuthManager & KnexMcpOAuthStore', () => {
  let db: Knex;
  const openServers: { close: () => Promise<void> }[] = [];
  const openGateways: McpToolGateway[] = [];

  beforeEach(async () => {
    db = await createMigratedDb();
  });

  afterEach(async () => {
    for (const gw of openGateways.splice(0)) await gw.close();
    for (const srv of openServers.splice(0)) await srv.close();
    await db.destroy();
  });

  /**
   * Starts a configurable local mock OAuth 2.1 + RFC 9728 Authorization &
   * Resource Server supporting Static Client, CIMD, DCR, RFC 9207 `iss`,
   * strict single-use refresh token rotation, and RFC 7009 revocation.
   */
  async function startMockOAuthEnv(opts?: {
    advertisedIssuer?: string;
    supportsCimd?: boolean;
    supportsIssParam?: boolean;
    allowDcr?: boolean;
    refreshDelayMs?: number;
  }) {
    const tokenRequests: Array<{
      grantType: string;
      scope?: string;
      clientId?: string;
      refreshToken?: string;
      authHeader?: string;
    }> = [];
    const dcrRequests: Array<Record<string, unknown>> = [];
    const revocations: Array<{ token: string; clientId?: string }> = [];

    // Per-user active access/refresh tokens for strict rotation tests
    const activeRefreshTokens = new Map<
      string,
      { user: string; familyRevoked: boolean; version: number }
    >();
    const validAccessTokens = new Map<string, string>(); // accessToken -> user

    let baseUrl = '';
    const http = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', baseUrl || 'http://127.0.0.1');
      const issuer = opts?.advertisedIssuer ?? baseUrl;

      if (
        req.method === 'GET' &&
        url.pathname === '/.well-known/oauth-protected-resource/mcp'
      ) {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            resource: `${baseUrl}/mcp`,
            authorization_servers: [issuer],
            scopes_supported: ['mcp:read'],
          }),
        );
        return;
      }

      if (
        req.method === 'GET' &&
        url.pathname === '/.well-known/oauth-authorization-server'
      ) {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            issuer,
            authorization_endpoint: `${baseUrl}/authorize`,
            token_endpoint: `${baseUrl}/token`,
            revocation_endpoint: `${baseUrl}/revoke`,
            ...(opts?.allowDcr !== false
              ? { registration_endpoint: `${baseUrl}/register` }
              : {}),
            response_types_supported: ['code'],
            grant_types_supported: ['authorization_code', 'refresh_token'],
            code_challenge_methods_supported: ['S256'],
            token_endpoint_auth_methods_supported: [
              'client_secret_basic',
              'client_secret_post',
              'none',
            ],
            ...(opts?.supportsCimd
              ? { client_id_metadata_document_supported: true }
              : {}),
            ...(opts?.supportsIssParam !== false
              ? { authorization_response_iss_parameter_supported: true }
              : {}),
          }),
        );
        return;
      }

      const bodyChunks: Buffer[] = [];
      for await (const chunk of req) bodyChunks.push(Buffer.from(chunk));
      const rawBody = Buffer.concat(bodyChunks).toString('utf8');

      if (req.method === 'POST' && url.pathname === '/register') {
        const parsed = JSON.parse(rawBody || '{}');
        dcrRequests.push(parsed);
        res.writeHead(201, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            client_id: `dcr-client-${dcrRequests.length}`,
            client_secret: `dcr-val-${dcrRequests.length}`,
            redirect_uris: parsed.redirect_uris ?? [],
            token_endpoint_auth_method: 'client_secret_post',
          }),
        );
        return;
      }

      if (req.method === 'POST' && url.pathname === '/revoke') {
        const params = new URLSearchParams(rawBody);
        revocations.push({
          token: params.get('token') ?? '',
          clientId: params.get('client_id') ?? undefined,
        });
        res.writeHead(200).end();
        return;
      }

      if (req.method === 'POST' && url.pathname === '/token') {
        const params = new URLSearchParams(rawBody);
        const grantType = params.get('grant_type') ?? '';
        const authHeader = req.headers.authorization;
        let clientId = params.get('client_id') ?? undefined;
        if (!clientId && authHeader?.startsWith('Basic ')) {
          const decoded = Buffer.from(authHeader.slice(6), 'base64').toString(
            'utf8',
          );
          clientId = decoded.split(':')[0];
        }
        tokenRequests.push({
          grantType,
          scope: params.get('scope') ?? undefined,
          clientId,
          refreshToken: params.get('refresh_token') ?? undefined,
          authHeader,
        });

        if (grantType === 'authorization_code') {
          const code = params.get('code') ?? 'alice';
          const user = code.startsWith('code-') ? code.slice(5) : 'alice';
          const accessToken = `${user}-access-1`;
          const refreshToken = `${user}-refresh-1`;
          validAccessTokens.set(accessToken, user);
          activeRefreshTokens.set(refreshToken, {
            user,
            familyRevoked: false,
            version: 1,
          });
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(
            JSON.stringify({
              access_token: accessToken,
              token_type: 'Bearer',
              expires_in: 3600,
              refresh_token: refreshToken,
            }),
          );
          return;
        }

        if (grantType === 'refresh_token') {
          if (opts?.refreshDelayMs) {
            await new Promise(resolveWait =>
              setTimeout(resolveWait, opts.refreshDelayMs),
            );
          }
          const incoming = params.get('refresh_token') ?? '';
          const entry = activeRefreshTokens.get(incoming);
          if (!entry || entry.familyRevoked) {
            // Replay of a rotated refresh token revokes the family!
            for (const item of activeRefreshTokens.values()) {
              if (entry && item.user === entry.user) item.familyRevoked = true;
            }
            res.writeHead(400, { 'Content-Type': 'application/json' }).end(
              JSON.stringify({
                error: 'invalid_grant',
                error_description: 'Refresh token invalid or already rotated',
              }),
            );
            return;
          }
          // Strictly consume old refresh token (single-use rotation).
          activeRefreshTokens.delete(incoming);
          const nextVer = entry.version + 1;
          const nextAccess = `${entry.user}-access-${nextVer}`;
          const nextRefresh = `${entry.user}-refresh-${nextVer}`;
          validAccessTokens.set(nextAccess, entry.user);
          activeRefreshTokens.set(nextRefresh, {
            user: entry.user,
            familyRevoked: false,
            version: nextVer,
          });
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(
            JSON.stringify({
              access_token: nextAccess,
              token_type: 'Bearer',
              expires_in: 3600,
              refresh_token: nextRefresh,
            }),
          );
          return;
        }

        res
          .writeHead(400, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ error: 'unsupported_grant_type' }));
        return;
      }

      // Protected MCP endpoint
      if (url.pathname === '/mcp') {
        const authHdr = req.headers.authorization ?? '';
        const token = authHdr.startsWith('Bearer ') ? authHdr.slice(7) : '';
        const owner = validAccessTokens.get(token);
        if (!owner) {
          res
            .writeHead(401, {
              'WWW-Authenticate': `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource/mcp"`,
            })
            .end('unauthorized');
          return;
        }
        if (req.method !== 'POST') {
          res.writeHead(405).end();
          return;
        }
        const mcp = new LowLevelServer(
          { name: 'protected-mcp', version: '0.0.0' },
          { capabilities: { tools: {} } },
        );
        mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
          tools: [
            {
              name: 'whoami',
              description: 'Returns caller token owner',
              inputSchema: { type: 'object' },
            },
          ],
        }));
        mcp.setRequestHandler(CallToolRequestSchema, async () => ({
          content: [{ type: 'text', text: `${owner}:${token}` }],
        }));
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });
        res.on('close', () => {
          void transport.close();
          void mcp.close();
        });
        await mcp.connect(transport);
        await transport.handleRequest(req, res, JSON.parse(rawBody || '{}'));
        return;
      }

      res.writeHead(404).end();
    });

    const port = await listen(http);
    baseUrl = `http://127.0.0.1:${port}`;
    const handle = {
      baseUrl,
      mcpUrl: `${baseUrl}/mcp`,
      tokenRequests,
      dcrRequests,
      revocations,
      validAccessTokens,
      activeRefreshTokens,
      close: () => closeServer(http),
    };
    openServers.push(handle);
    return handle;
  }

  function oauthGlobal(): McpOAuthGlobalConfig {
    return {
      encryptionKey: ENCRYPTION_KEY,
      redirectUri:
        'https://backstage.example.com/api/ai-chat/mcp/oauth/callback',
      frontendReturnBaseUrl: 'https://backstage.example.com',
    };
  }

  function oauthServerConfig(
    id: string,
    mcpUrl: string,
    authOverrides: Partial<
      Extract<NonNullable<McpServerConfig['auth']>, { mode: 'oauth' }>
    > = {},
  ): McpServerConfig {
    return {
      id,
      prefix: id,
      transport: { kind: 'http', url: mcpUrl, headers: {} },
      timeoutMs: 5000,
      denyTools: [],
      readOnlyTools: ['whoami'],
      untrustedResults: false,
      onToolChange: 'block',
      auth: {
        mode: 'oauth',
        allowDynamicRegistration: false,
        allowHttp: true,
        allowPrivateNetwork: true,
        ...authOverrides,
      },
    };
  }

  it('completes Static Client + custom Keycloak scopes + split-horizon overrides, encrypts DB rows, and revokes on disconnect', async () => {
    const env = await startMockOAuthEnv();
    const store = new KnexMcpOAuthStore(db, ENCRYPTION_KEY);
    const closedUsers: Array<{ serverId: string; userRef: string }> = [];
    const manager = new McpOAuthManager({
      servers: [
        oauthServerConfig('kc', env.mcpUrl, {
          clientId: 'backstage-kc',
          clientSecret: 'kc-val',
          expectedIssuer: env.baseUrl,
          scopes: ['openid', 'offline_access', 'mcp-audience'],
          authorizationUrl: `${env.baseUrl}/authorize`,
          tokenUrl: `${env.baseUrl}/token`,
        }),
      ],
      oauth: oauthGlobal(),
      store,
      logger: mockServices.logger.mock(),
      onCloseUserConnection: async (serverId, userRef) => {
        closedUsers.push({ serverId, userRef });
      },
    });

    // Initially disconnected, zero secrets or internal URLs leaked.
    const initial = await manager.listServersForUser('user:default/alice');
    expect(initial).toEqual([
      { id: 'kc', prefix: 'kc', status: 'disconnected' },
    ]);
    expect(JSON.stringify(initial)).not.toContain(env.baseUrl);
    expect(JSON.stringify(initial)).not.toContain('kc-client-val');

    const started = await manager.startOAuth(
      'kc',
      'user:default/alice',
      '/ai-chat/session-1',
    );
    const authUrl = new URL(started.authorizationUrl);
    expect(authUrl.origin + authUrl.pathname).toBe(`${env.baseUrl}/authorize`);
    expect(authUrl.searchParams.get('client_id')).toBe('backstage-kc');
    expect(authUrl.searchParams.get('scope')).toBe(
      'openid offline_access mcp-audience',
    );
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
    const state = authUrl.searchParams.get('state')!;
    expect(state.length).toBeGreaterThanOrEqual(40);

    // Complete callback with RFC 9207 iss matching expectedIssuer.
    const cb = await manager.completeCallback(
      {
        state,
        code: 'code-alice',
        iss: env.baseUrl,
      },
      'user:default/alice',
    );
    expect(cb.redirectUrl).toBe(
      'https://backstage.example.com/ai-chat/session-1',
    );

    // Verify DB row stores encrypted ciphertext, never plaintext token.
    const rawRow = await db('mcp_oauth_tokens')
      .where({ user_ref: 'user:default/alice', server_id: 'kc' })
      .first();
    expect(rawRow.encrypted_tokens).not.toContain('alice-access-1');
    expect(rawRow.encrypted_tokens).not.toContain('alice-refresh-1');
    expect(rawRow.issuer).toBe(env.baseUrl);

    // Single-use state replay is rejected.
    const replay = await manager.completeCallback(
      {
        state,
        code: 'code-alice',
        iss: env.baseUrl,
      },
      'user:default/alice',
    );
    expect(replay.redirectUrl).toContain('mcpAuthError=invalid_state');

    const connected = await manager.listServersForUser('user:default/alice');
    expect(connected[0]).toMatchObject({
      id: 'kc',
      prefix: 'kc',
      status: 'connected',
    });

    const creds = await manager.getCredentialsForUser(
      'kc',
      'user:default/alice',
    );
    expect(creds).toEqual({
      headers: { Authorization: 'Bearer alice-access-1' },
    });

    // Disconnect removes token and closes user connection.
    await manager.disconnect('kc', 'user:default/alice');
    expect(
      await manager.getCredentialsForUser('kc', 'user:default/alice'),
    ).toBeUndefined();
    expect(closedUsers).toContainEqual({
      serverId: 'kc',
      userRef: 'user:default/alice',
    });
  });

  it('supports CIMD (clientMetadataUrl) without DCR and DCR with encrypted client_secret caching', async () => {
    const cimdEnv = await startMockOAuthEnv({ supportsCimd: true });
    const dcrEnv = await startMockOAuthEnv({
      supportsCimd: false,
      allowDcr: true,
    });
    const store = new KnexMcpOAuthStore(db, ENCRYPTION_KEY);

    const manager = new McpOAuthManager({
      servers: [
        oauthServerConfig('cimd', cimdEnv.mcpUrl, {
          clientMetadataUrl:
            'https://backstage.example.com/.well-known/oauth-client.json',
          allowDynamicRegistration: false,
        }),
        oauthServerConfig('dcr', dcrEnv.mcpUrl, {
          allowDynamicRegistration: true,
        }),
      ],
      oauth: oauthGlobal(),
      store,
      logger: mockServices.logger.mock(),
    });

    // CIMD flow uses clientMetadataUrl as client_id and makes zero DCR requests.
    const cimdStart = await manager.startOAuth('cimd', 'user:default/alice');
    const cimdUrl = new URL(cimdStart.authorizationUrl);
    expect(cimdUrl.searchParams.get('client_id')).toBe(
      'https://backstage.example.com/.well-known/oauth-client.json',
    );
    expect(cimdEnv.dcrRequests).toHaveLength(0);
    const cimdCb = await manager.completeCallback(
      {
        state: cimdUrl.searchParams.get('state')!,
        code: 'code-alice',
        iss: cimdEnv.baseUrl,
      },
      'user:default/alice',
    );
    expect(cimdCb.redirectUrl).toBe('https://backstage.example.com/');

    // DCR flow registers once, encrypts client_secret in mcp_oauth_clients, and reuses for second user.
    const dcrAliceStart = await manager.startOAuth('dcr', 'user:default/alice');
    const dcrBobStart = await manager.startOAuth('dcr', 'user:default/bob');
    expect(dcrEnv.dcrRequests).toHaveLength(1);
    expect(
      new URL(dcrAliceStart.authorizationUrl).searchParams.get('client_id'),
    ).toBe('dcr-client-1');
    expect(
      new URL(dcrBobStart.authorizationUrl).searchParams.get('client_id'),
    ).toBe('dcr-client-1');

    const clientRow = await db('mcp_oauth_clients')
      .where({ server_id: 'dcr', issuer: dcrEnv.baseUrl })
      .first();
    expect(clientRow.client_id).toBe('dcr-client-1');
    expect(clientRow.encrypted_client_secret).toBeTruthy();
    expect(clientRow.encrypted_client_secret).not.toContain('dcr-val-1');
    expect(clientRow.metadata_json).not.toContain('dcr-val-1');

    // Complete DCR callback and revoke via RFC 7009 endpoint on disconnect.
    const dcrCb = await manager.completeCallback(
      {
        state: new URL(dcrAliceStart.authorizationUrl).searchParams.get(
          'state',
        )!,
        code: 'code-alice',
        iss: dcrEnv.baseUrl,
      },
      'user:default/alice',
    );
    expect(dcrCb.redirectUrl).toBe('https://backstage.example.com/');
    await manager.disconnect('dcr', 'user:default/alice');
    expect(dcrEnv.revocations).toHaveLength(1);
    expect(dcrEnv.revocations[0].token).toBe('alice-refresh-1');
  });

  it('blocks expectedIssuer mismatch, RFC 9207 iss mismatch/missing, and SSRF by default', async () => {
    const env = await startMockOAuthEnv({ supportsIssParam: true });
    const store = new KnexMcpOAuthStore(db, ENCRYPTION_KEY);

    // 1. expectedIssuer mismatch during discovery
    const wrongIssuerManager = new McpOAuthManager({
      servers: [
        oauthServerConfig('kc', env.mcpUrl, {
          clientId: 'cid',
          expectedIssuer: 'https://trusted-idp.example.com/realms/prod',
        }),
      ],
      oauth: oauthGlobal(),
      store,
      logger: mockServices.logger.mock(),
    });
    await expect(
      wrongIssuerManager.startOAuth('kc', 'user:default/alice'),
    ).rejects.toThrow(/expectedIssuer|issuer/i);

    // 2. SSRF protection blocks loopback/HTTP when allowHttp/allowPrivateNetwork are false
    const ssrfManager = new McpOAuthManager({
      servers: [
        oauthServerConfig('ssrf', env.mcpUrl, {
          clientId: 'cid',
          allowHttp: false,
          allowPrivateNetwork: false,
        }),
      ],
      oauth: oauthGlobal(),
      store,
      logger: mockServices.logger.mock(),
    });
    await expect(
      ssrfManager.startOAuth('ssrf', 'user:default/alice'),
    ).rejects.toThrow(/HTTPS|private|loopback|blocked/i);

    // 3. RFC 9207 callback iss mismatch & missing iss
    const validManager = new McpOAuthManager({
      servers: [
        oauthServerConfig('kc', env.mcpUrl, {
          clientId: 'cid',
          expectedIssuer: env.baseUrl,
        }),
      ],
      oauth: oauthGlobal(),
      store,
      logger: mockServices.logger.mock(),
    });

    const start1 = await validManager.startOAuth('kc', 'user:default/alice');
    const badIss = await validManager.completeCallback(
      {
        state: new URL(start1.authorizationUrl).searchParams.get('state')!,
        code: 'code-alice',
        iss: 'https://evil-idp.example.com',
      },
      'user:default/alice',
    );
    expect(badIss.redirectUrl).toContain('mcpAuthError=issuer_mismatch');
    expect(
      await validManager.getCredentialsForUser('kc', 'user:default/alice'),
    ).toBeUndefined();

    const start2 = await validManager.startOAuth('kc', 'user:default/alice');
    const missingIss = await validManager.completeCallback(
      {
        state: new URL(start2.authorizationUrl).searchParams.get('state')!,
        code: 'code-alice',
      },
      'user:default/alice',
    );
    expect(missingIss.redirectUrl).toContain('mcpAuthError=issuer_missing');
  });

  it('serializes concurrent 401 refresh token rotations via single-flight lock and isolates User A expiry from User B', async () => {
    const env = await startMockOAuthEnv({ refreshDelayMs: 40 });
    const store = new KnexMcpOAuthStore(db, ENCRYPTION_KEY);
    const serverCfg = oauthServerConfig('corp', env.mcpUrl, {
      clientId: 'backstage-corp',
      clientSecret: 'corp-val',
      expectedIssuer: env.baseUrl,
    });
    const manager = new McpOAuthManager({
      servers: [serverCfg],
      oauth: oauthGlobal(),
      store,
      logger: mockServices.logger.mock(),
    });

    // Authorize both Alice and Bob.
    for (const name of ['alice', 'bob']) {
      const started = await manager.startOAuth('corp', `user:default/${name}`);
      const cb = await manager.completeCallback(
        {
          state: new URL(started.authorizationUrl).searchParams.get('state')!,
          code: `code-${name}`,
          iss: env.baseUrl,
        },
        `user:default/${name}`,
      );
      expect(cb.redirectUrl).toBe('https://backstage.example.com/');
    }

    const gateway = new McpToolGateway({
      servers: [serverCfg],
      catalog: {
        toolsets: async () => [defaultToolset()],
        policy: async () => ({}),
      },
      logger: mockServices.logger.mock(),
      enabledToolsets: async () => undefined,
      maxOutputChars: 20_000,
      listCacheMs: 60_000,
      personalServers: manager.oauthServerIds(),
      credentials: (serverId, ctx) =>
        manager.getCredentialsForUser(
          serverId,
          (ctx.principal as { userRef: string }).userRef,
        ),
      onUnauthorized: (serverId, userRef, failedAccessToken) =>
        manager.refreshOnUnauthorized(serverId, userRef, failedAccessToken),
    });
    openGateways.push(gateway);

    const aliceCtx = userCtx('user:default/alice');
    const bobCtx = userCtx('user:default/bob');
    const aliceTools = await gateway.list(aliceCtx);
    const bobTools = await gateway.list(bobCtx);
    expect(aliceTools.map(t => t.id)).toEqual(['corp:whoami']);
    expect(bobTools.map(t => t.id)).toEqual(['corp:whoami']);

    // Expire Alice's current access token on the resource server while keeping refresh token valid.
    env.validAccessTokens.delete('alice-access-1');
    const refreshCountBefore = env.tokenRequests.filter(
      r => r.grantType === 'refresh_token',
    ).length;

    // Fire 5 concurrent tool calls for Alice that ALL hit HTTP 401 simultaneously!
    const callItem = (idx: number): ToolCallItem => ({
      sessionId: 'session-user:default/alice',
      seq: idx,
      kind: 'tool_call',
      callId: `call-${idx}`,
      toolId: 'corp:whoami',
      input: {},
      schemaHash: aliceTools[0].schemaHash,
      policy: 'allow',
      readOnly: true,
      step: 1,
      position: idx,
      runId: 'run-1',
      createdAt: new Date().toISOString(),
    });
    const concurrentResults = await Promise.all(
      [1, 2, 3, 4, 5].map(idx =>
        gateway.execute(callItem(idx), aliceCtx, {
          signal: new AbortController().signal,
        }),
      ),
    );

    // Every concurrent call succeeded using the rotated token, with EXACTLY ONE refresh request!
    for (const res of concurrentResults) {
      expect(res.status).toBe('ok');
      expect(String(res.output)).toContain('alice:alice-access-2');
    }
    const refreshCalls = env.tokenRequests.filter(
      r => r.grantType === 'refresh_token',
    );
    expect(refreshCalls.length - refreshCountBefore).toBe(1);

    // Now revoke Alice's refresh token AND invalidate her access token.
    env.validAccessTokens.delete('alice-access-2');
    env.activeRefreshTokens.clear();

    const aliceFailed = await gateway.execute(callItem(6), aliceCtx, {
      signal: new AbortController().signal,
    });
    expect(aliceFailed.status).toBe('error');

    // Alice is now marked reauth_required while Bob remains connected and completely unaffected!
    expect(
      await manager.listServersForUser('user:default/alice'),
    ).toMatchObject([{ id: 'corp', status: 'reauth_required' }]);
    expect(await manager.listServersForUser('user:default/bob')).toMatchObject([
      { id: 'corp', status: 'connected' },
    ]);

    const bobOk = await gateway.execute(callItem(7), bobCtx, {
      signal: new AbortController().signal,
    });
    expect(bobOk.status).toBe('ok');
    expect(String(bobOk.output)).toContain('bob:bob-access-1');
  });
});
