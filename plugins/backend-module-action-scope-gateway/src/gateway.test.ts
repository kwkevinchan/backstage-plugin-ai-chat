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

import http from 'node:http';
import {
  coreServices,
  createBackendModule,
  createBackendPlugin,
  createServiceFactory,
} from '@backstage/backend-plugin-api';
import {
  actionsRegistryServiceRef,
  actionsServiceRef,
} from '@backstage/backend-plugin-api/alpha';
import { createBackend } from '@backstage/backend-defaults';
import { mockServices } from '@backstage/backend-test-utils';
import { NotAllowedError } from '@backstage/errors';
import authPlugin from '@backstage/plugin-auth-backend';
import {
  authProvidersExtensionPoint,
  createProxyAuthenticator,
  createProxyAuthProviderFactory,
} from '@backstage/plugin-auth-node';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import {
  AuthorizeResult,
  createPermission,
} from '@backstage/plugin-permission-common';
import { authModuleKeycloakBearerProvider } from '@kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider';
import express from 'express';
import { exportJWK, generateKeyPair, SignJWT, type KeyLike } from 'jose';
import { ConfigReader } from '@backstage/config';
import {
  classifyActionAttributes,
  HttpActionAttributesResolver,
} from './actionAttributes';
import { readActionScopeGatewayConfig } from './config';
import { createActionScopeGatewayMiddleware } from './middleware';
import { actionScopeGatewayRootHttpRouterServiceFactory } from './serviceFactory';

const DEMO_FORBIDDEN_WRITE_PERMISSION = createPermission({
  name: 'demo.write.forbidden',
  attributes: { action: 'update' },
});

describe('classifyActionAttributes', () => {
  it('treats omitted destructive as destructive unless readOnly is true', () => {
    expect(classifyActionAttributes({ readOnly: true })).toBe('read');
    expect(
      classifyActionAttributes({ readOnly: true, destructive: false }),
    ).toBe('read');
    expect(
      classifyActionAttributes({ readOnly: false, destructive: false }),
    ).toBe('write');
    expect(classifyActionAttributes({ readOnly: false })).toBe('destructive');
    expect(classifyActionAttributes({})).toBe('destructive');
    expect(classifyActionAttributes(undefined)).toBe('destructive');
    expect(
      classifyActionAttributes({ readOnly: true, destructive: true }),
    ).toBe('destructive');
  });
});

describe('actionScopeGatewayRootHttpRouterServiceFactory (end-to-end)', () => {
  let jwksServer: http.Server;
  let jwksPort: number;
  let privateKey: KeyLike;

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256');
    privateKey = pair.privateKey;
    const publicJwk = await exportJWK(pair.publicKey);
    publicJwk.kid = 'gw-key-1';
    publicJwk.use = 'sig';
    publicJwk.alg = 'RS256';

    jwksServer = http.createServer((req, res) => {
      if (req.url === '/realms/demo/protocol/openid-connect/certs') {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          Connection: 'close',
        });
        res.end(JSON.stringify({ keys: [publicJwk] }));
        return;
      }
      res.writeHead(404, { Connection: 'close' });
      res.end();
    });

    await new Promise<void>(resolve => {
      jwksServer.listen(0, '127.0.0.1', () => {
        const addr = jwksServer.address();
        jwksPort = typeof addr === 'object' && addr ? addr.port : 0;
        resolve();
      });
    });
  });

  afterAll(async () => {
    jwksServer.closeAllConnections();
    await new Promise<void>(resolve => jwksServer.close(() => resolve()));
  });

  async function startGatewayBackend(options?: {
    enforceDelegatedScope?: boolean;
  }) {
    const issuer = `http://127.0.0.1:${jwksPort}/realms/demo`;
    const executedActions: string[] = [];
    let serviceTokenFn: (() => Promise<string>) | undefined;

    const demoPlugin = createBackendPlugin({
      pluginId: 'demo',
      register(env) {
        env.registerInit({
          deps: {
            actionsRegistry: actionsRegistryServiceRef,
            permissions: coreServices.permissions,
            httpRouter: coreServices.httpRouter,
            auth: coreServices.auth,
          },
          async init({ actionsRegistry, permissions, httpRouter, auth }) {
            serviceTokenFn = async () => {
              const { token } = await auth.getPluginRequestToken({
                onBehalfOf: await auth.getOwnServiceCredentials(),
                targetPluginId: 'demo',
              });
              return token;
            };

            actionsRegistry.register({
              name: 'read-thing',
              title: 'Read thing',
              description: 'Read-only action',
              attributes: { readOnly: true, destructive: false },
              schema: {
                input: z => z.object({}),
                output: z => z.object({ ok: z.boolean() }),
              },
              action: async () => {
                executedActions.push('demo:read-thing');
                return { output: { ok: true } };
              },
            });

            actionsRegistry.register({
              name: 'write-thing',
              title: 'Write thing',
              description: 'Non-destructive write action',
              attributes: { readOnly: false, destructive: false },
              schema: {
                input: z => z.object({}),
                output: z => z.object({ ok: z.boolean() }),
              },
              action: async () => {
                executedActions.push('demo:write-thing');
                return { output: { ok: true } };
              },
            });

            actionsRegistry.register({
              name: 'write-denied-by-policy',
              title: 'Policy-denied write thing',
              description: 'Write action blocked by PermissionPolicy',
              attributes: { readOnly: false, destructive: false },
              schema: {
                input: z => z.object({}),
                output: z => z.object({ ok: z.boolean() }),
              },
              action: async ({ credentials }) => {
                const [decision] = await permissions.authorize(
                  [{ permission: DEMO_FORBIDDEN_WRITE_PERMISSION }],
                  { credentials },
                );
                if (decision.result !== AuthorizeResult.ALLOW) {
                  throw new NotAllowedError('Denied by PermissionPolicy');
                }
                executedActions.push('demo:write-denied-by-policy');
                return { output: { ok: true } };
              },
            });

            actionsRegistry.register({
              name: 'delete-thing',
              title: 'Delete thing',
              description: 'Destructive action (omits destructive attribute)',
              attributes: { readOnly: false },
              schema: {
                input: z => z.object({}),
                output: z => z.object({ ok: z.boolean() }),
              },
              action: async () => {
                executedActions.push('demo:delete-thing');
                return { output: { ok: true } };
              },
            });

            // Minimal interactive token helper route for test assertions (not a production route).
            const router = express.Router();
            router.get('/health', (_req, res) => res.json({ ok: true }));
            httpRouter.use(router);
          },
        });
      },
    });

    // Minimal MCP actions simulator mounted at /api/mcp-actions that calls
    // ActionsService (which internally issues a vnd.backstage.plugin token to
    // call /api/demo/.backstage/actions/v1/actions/:id/invoke) and maps
    // NotAllowedError to MCP's HTTP 200 `{ isError: true }` format.
    const mcpActionsSimPlugin = createBackendPlugin({
      pluginId: 'mcp-actions',
      register(env) {
        env.registerInit({
          deps: {
            httpRouter: coreServices.httpRouter,
            httpAuth: coreServices.httpAuth,
            actions: actionsServiceRef,
          },
          async init({ httpRouter, httpAuth, actions }) {
            const router = express.Router();
            router.use(express.json());
            router.post('/v1', async (req, res) => {
              const credentials = await httpAuth.credentials(req, {
                allow: ['user', 'service'],
              });
              const body = req.body as {
                id?: unknown;
                method?: string;
                params?: { name?: string; arguments?: Record<string, unknown> };
              };
              if (body.method === 'tools/list') {
                const { actions: list } = await actions.list({ credentials });
                res.json({
                  jsonrpc: '2.0',
                  id: body.id ?? 1,
                  result: {
                    tools: list.map(a => ({ name: `${a.pluginId}.${a.name}` })),
                  },
                });
                return;
              }
              if (body.method === 'tools/call') {
                const toolName = body.params?.name ?? '';
                const actionId = toolName.replace('.', ':');
                try {
                  const result = await actions.invoke({
                    id: actionId,
                    input: (body.params?.arguments ?? {}) as any,
                    credentials,
                  });
                  res.json({
                    jsonrpc: '2.0',
                    id: body.id ?? 1,
                    result: {
                      isError: false,
                      content: [
                        { type: 'text', text: JSON.stringify(result.output) },
                      ],
                    },
                  });
                } catch (err) {
                  res.json({
                    jsonrpc: '2.0',
                    id: body.id ?? 1,
                    result: {
                      isError: true,
                      content: [
                        {
                          type: 'text',
                          text:
                            err instanceof Error ? err.message : String(err),
                        },
                      ],
                    },
                  });
                }
                return;
              }
              res.status(400).json({ error: 'unsupported method' });
            });
            httpRouter.use(router);
          },
        });
      },
    });

    const aliceEntity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'User',
      metadata: { name: 'alice', namespace: 'default' },
      spec: { profile: { email: 'alice@example.com' } },
    };

    const mockCatalogFactory = createServiceFactory({
      service: catalogServiceRef,
      deps: {},
      factory: () =>
        ({
          getEntityByRef: async (ref: unknown) => {
            if (
              typeof ref === 'string' &&
              ref.toLowerCase() === 'user:default/alice'
            ) {
              return aliceEntity;
            }
            if (
              ref &&
              typeof ref === 'object' &&
              (ref as { name?: string }).name === 'alice'
            ) {
              return aliceEntity;
            }
            return undefined;
          },
          getEntities: async () => ({ items: [aliceEntity] }),
        } as any),
    });

    const mockPermissionsFactory = createServiceFactory({
      service: coreServices.permissions,
      deps: {},
      factory: () =>
        mockServices.permissions.mock({
          authorize: async requests =>
            requests.map(req =>
              req.permission.name === DEMO_FORBIDDEN_WRITE_PERMISSION.name
                ? { result: AuthorizeResult.DENY }
                : { result: AuthorizeResult.ALLOW },
            ),
        }),
    });

    // Allocate a free ephemeral port up front so discovery, auth issuer, and
    // rootHttpRouter all agree on the exact listening port.
    const freePort = await new Promise<number>((resolve, reject) => {
      const probe = http.createServer();
      probe.once('error', reject);
      probe.listen(0, '127.0.0.1', () => {
        const addr = probe.address();
        const p = typeof addr === 'object' && addr ? addr.port : 0;
        probe.close(() => resolve(p));
      });
    });

    const testInteractiveAuthModule = createBackendModule({
      pluginId: 'auth',
      moduleId: 'test-interactive-provider',
      register(reg) {
        reg.registerInit({
          deps: { providers: authProvidersExtensionPoint },
          async init({ providers }) {
            providers.registerProvider({
              providerId: 'interactive-test',
              factory: createProxyAuthProviderFactory({
                authenticator: createProxyAuthenticator({
                  defaultProfileTransform: async () => ({ profile: {} }),
                  initialize: () => ({}),
                  authenticate: async () => ({
                    result: { user: 'alice' },
                    providerInfo: { sub: 'alice' },
                  }),
                }),
                signInResolver: async (_info, ctx) =>
                  ctx.issueToken({
                    claims: {
                      sub: 'user:default/alice',
                      ent: ['user:default/alice'],
                    },
                  }),
              }),
            });
          },
        });
      },
    });

    const backend = createBackend();
    backend.add(actionScopeGatewayRootHttpRouterServiceFactory);
    backend.add(authPlugin);
    backend.add(authModuleKeycloakBearerProvider);
    backend.add(testInteractiveAuthModule);
    backend.add(demoPlugin);
    backend.add(mcpActionsSimPlugin);
    backend.add(mockCatalogFactory);
    backend.add(mockPermissionsFactory);
    backend.add(mockServices.rootLogger.factory());
    backend.add(
      mockServices.rootConfig.factory({
        data: {
          app: { baseUrl: 'http://localhost:3000' },
          backend: {
            baseUrl: `http://127.0.0.1:${freePort}`,
            listen: { host: '127.0.0.1', port: freePort },
            database: {
              client: 'better-sqlite3',
              connection: ':memory:',
            },
            actions: { pluginSources: ['demo'] },
            auth: {
              keys: [{ secret: 'test-plugin-signing-secret-0123456789' }],
            },
          },
          auth: {
            environment: 'development',
            providers: {
              'interactive-test': {},
              'keycloak-bearer': {
                issuer,
                audience: 'orchestrator',
                authorizedParties: ['orchestrator'],
                signIn: {
                  resolvers: [
                    { resolver: 'preferredUsernameMatchingUserEntityName' },
                  ],
                },
              },
            },
          },
          actionScopeGateway: {
            enabled: true,
            enforceDelegatedScope: options?.enforceDelegatedScope ?? false,
            scopes: {
              read: 'backstage-actions:read',
              write: 'backstage-actions:write',
              destructive: 'backstage-actions:destructive',
            },
          },
        },
      }),
    );

    await backend.start();
    const baseUrl = `http://127.0.0.1:${freePort}`;

    const interactiveTokenFn = async () => {
      const res = await fetch(`${baseUrl}/api/auth/interactive-test/refresh`);
      if (res.status !== 200) {
        throw new Error(
          `interactive-test refresh failed: ${res.status} ${await res.text()}`,
        );
      }
      const body = (await res.json()) as {
        backstageIdentity: { token: string };
      };
      return body.backstageIdentity.token;
    };

    const exchangeKeycloakToken = async (scope?: string): Promise<string> => {
      const kcJwt = await new SignJWT({
        sub: 'kc-alice',
        email: 'alice@example.com',
        preferred_username: 'alice',
        azp: 'orchestrator',
        typ: 'Bearer',
        ...(scope !== undefined ? { scope } : {}),
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'gw-key-1' })
        .setIssuer(issuer)
        .setAudience('orchestrator')
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);

      const res = await fetch(`${baseUrl}/api/auth/keycloak-bearer/refresh`, {
        headers: { Authorization: `Bearer ${kcJwt}` },
      });
      if (res.status !== 200) {
        throw new Error(
          `keycloak-bearer refresh failed: ${res.status} ${await res.text()}`,
        );
      }
      const body = (await res.json()) as {
        backstageIdentity: { token: string };
      };
      return body.backstageIdentity.token;
    };

    const invokeV1 = (actionId: string, token: string) =>
      fetch(
        `${baseUrl}/api/demo/.backstage/actions/v1/actions/${encodeURIComponent(
          actionId,
        )}/invoke`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({}),
        },
      );

    const invokeV2 = (actionId: string, token: string) =>
      fetch(
        `${baseUrl}/api/demo/.backstage/actions/v2/actions/${encodeURIComponent(
          actionId,
        )}/invoke`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ input: {} }),
        },
      );

    const mcpCall = (toolName: string, token: string) =>
      fetch(`${baseUrl}/api/mcp-actions/v1`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: toolName, arguments: {} },
        }),
      });

    return {
      backend,
      baseUrl,
      executedActions,
      exchangeKeycloakToken,
      getInteractiveToken: interactiveTokenFn,
      getServiceToken: serviceTokenFn!,
      invokeV1,
      invokeV2,
      mcpCall,
    };
  }

  it('enforces read/write/destructive scopes consistently across invoke v1, invoke v2, and MCP while keeping PermissionPolicy, service tokens, and interactive tokens working', async () => {
    const ctx = await startGatewayBackend({ enforceDelegatedScope: false });
    try {
      const readToken = await ctx.exchangeKeycloakToken(
        'openid backstage-actions:read',
      );
      const readWriteToken = await ctx.exchangeKeycloakToken(
        'openid backstage-actions:read backstage-actions:write',
      );
      const allScopesToken = await ctx.exchangeKeycloakToken(
        'openid backstage-actions:read backstage-actions:write backstage-actions:destructive',
      );
      const delegatedNoScopeToken = await ctx.exchangeKeycloakToken(undefined);
      const delegatedOidcOnlyToken = await ctx.exchangeKeycloakToken(
        'openid profile email',
      );
      const interactiveToken = await ctx.getInteractiveToken();
      const serviceToken = await ctx.getServiceToken();

      // 1. Read-only scope: readOnly -> 200, write -> 403, destructive -> 403 across invoke v1, v2, and MCP.
      expect((await ctx.invokeV1('demo:read-thing', readToken)).status).toBe(
        200,
      );
      expect((await ctx.invokeV2('demo:read-thing', readToken)).status).toBe(
        200,
      );
      const mcpReadRes = await ctx.mcpCall('demo.read-thing', readToken);
      expect(mcpReadRes.status).toBe(200);
      expect(((await mcpReadRes.json()) as any).result.isError).toBe(false);

      expect((await ctx.invokeV1('demo:write-thing', readToken)).status).toBe(
        403,
      );
      expect((await ctx.invokeV2('demo:write-thing', readToken)).status).toBe(
        403,
      );
      expect((await ctx.mcpCall('demo.write-thing', readToken)).status).toBe(
        403,
      );

      expect((await ctx.invokeV1('demo:delete-thing', readToken)).status).toBe(
        403,
      );
      expect((await ctx.invokeV2('demo:delete-thing', readToken)).status).toBe(
        403,
      );
      expect((await ctx.mcpCall('demo.delete-thing', readToken)).status).toBe(
        403,
      );

      // 1b. Uppercase MCP path must not bypass scope enforcement (Express routing is case-insensitive).
      const upperMcpWriteRes = await fetch(
        `${ctx.baseUrl}/API/MCP-ACTIONS/V1`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${readToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 99,
            method: 'tools/call',
            params: { name: 'demo.delete-thing', arguments: {} },
          }),
        },
      );
      expect(upperMcpWriteRes.status).toBe(403);
      expect(ctx.executedActions).not.toContain('demo:delete-thing');

      // 2. Read + Write scope: readOnly & write -> 200, destructive STILL 403 across both entrypoints.
      expect(
        (await ctx.invokeV1('demo:write-thing', readWriteToken)).status,
      ).toBe(200);
      expect(
        (await ctx.invokeV2('demo:write-thing', readWriteToken)).status,
      ).toBe(200);
      const mcpWriteRes = await ctx.mcpCall('demo.write-thing', readWriteToken);
      expect(mcpWriteRes.status).toBe(200);
      expect(((await mcpWriteRes.json()) as any).result.isError).toBe(false);

      expect(
        (await ctx.invokeV1('demo:delete-thing', readWriteToken)).status,
      ).toBe(403);
      expect(
        (await ctx.invokeV2('demo:delete-thing', readWriteToken)).status,
      ).toBe(403);
      expect(
        (await ctx.mcpCall('demo.delete-thing', readWriteToken)).status,
      ).toBe(403);

      // 3. PermissionPolicy denial still blocks write even when write scope is present.
      expect(
        (await ctx.invokeV1('demo:write-denied-by-policy', readWriteToken))
          .status,
      ).toBe(403);
      const mcpPolicyDenied = await ctx.mcpCall(
        'demo.write-denied-by-policy',
        readWriteToken,
      );
      expect(mcpPolicyDenied.status).toBe(200);
      expect(((await mcpPolicyDenied.json()) as any).result.isError).toBe(true);
      expect(ctx.executedActions).not.toContain('demo:write-denied-by-policy');

      // 4. Destructive scope allows destructive action.
      expect(
        (await ctx.invokeV1('demo:delete-thing', allScopesToken)).status,
      ).toBe(200);

      // 5. Internal service token (vnd.backstage.plugin) passes through gateway.
      expect(
        (await ctx.invokeV1('demo:delete-thing', serviceToken)).status,
      ).toBe(200);

      // 6. Interactive user token (no scope, no delegated) passes through gateway.
      expect(
        (await ctx.invokeV1('demo:delete-thing', interactiveToken)).status,
      ).toBe(200);

      // 7. Delegated tokens without mapped action scopes (absent or only standard OIDC scopes
      //    like `openid profile email`) pass when enforceDelegatedScope is false (default).
      expect(
        (await ctx.invokeV1('demo:write-thing', delegatedNoScopeToken)).status,
      ).toBe(200);
      expect(
        (await ctx.invokeV1('demo:read-thing', delegatedOidcOnlyToken)).status,
      ).toBe(200);
      expect(
        (await ctx.invokeV1('demo:write-thing', delegatedOidcOnlyToken)).status,
      ).toBe(200);

      // 8. MCP tools/list passes through for scoped tokens.
      const listRes = await fetch(`${ctx.baseUrl}/api/mcp-actions/v1`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${readToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/list',
          params: {},
        }),
      });
      expect(listRes.status).toBe(200);

      // 9. MCP JSON-RPC batch containing a disallowed write is rejected with 403.
      const batchRes = await fetch(`${ctx.baseUrl}/api/mcp-actions/v1`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${readToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'demo.read-thing', arguments: {} },
          },
          {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: 'demo.write-thing', arguments: {} },
          },
        ]),
      });
      expect(batchRes.status).toBe(403);
    } finally {
      await ctx.backend.stop();
    }
  });

  it('rejects delegated tokens without mapped action scopes when enforceDelegatedScope is true', async () => {
    const ctx = await startGatewayBackend({ enforceDelegatedScope: true });
    try {
      const delegatedNoScopeToken = await ctx.exchangeKeycloakToken(undefined);
      const delegatedOidcOnlyToken = await ctx.exchangeKeycloakToken(
        'openid profile email',
      );
      const interactiveToken = await ctx.getInteractiveToken();

      expect(
        (await ctx.invokeV1('demo:read-thing', delegatedNoScopeToken)).status,
      ).toBe(403);
      expect(
        (await ctx.mcpCall('demo.read-thing', delegatedNoScopeToken)).status,
      ).toBe(403);
      expect(
        (await ctx.invokeV1('demo:read-thing', delegatedOidcOnlyToken)).status,
      ).toBe(403);
      expect(
        (await ctx.mcpCall('demo.read-thing', delegatedOidcOnlyToken)).status,
      ).toBe(403);

      // Interactive browser token (no delegated claim) still passes.
      expect(
        (await ctx.invokeV1('demo:read-thing', interactiveToken)).status,
      ).toBe(200);
    } finally {
      await ctx.backend.stop();
    }
  });

  it('uses DiscoveryService to resolve HTTPS or non-loopback plugin URLs', async () => {
    const requestedUrls: string[] = [];
    const resolver = new HttpActionAttributesResolver({
      discovery: {
        getBaseUrl: async pluginId =>
          `https://internal-plugins.example.com/custom/${pluginId}`,
        getExternalBaseUrl: async pluginId =>
          `https://public.example.com/api/${pluginId}`,
      },
      cacheTtlMs: 30_000,
      pluginSources: ['demo'],
      fetchImpl: async input => {
        requestedUrls.push(String(input));
        return new Response(
          JSON.stringify({
            actions: [
              {
                id: 'demo:read-thing',
                name: 'read-thing',
                attributes: { readOnly: true, destructive: false },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const lookup = await resolver.resolveInvokeAction({
      pluginId: 'demo',
      actionId: 'demo:read-thing',
      authorizationHeader: 'Bearer test-token',
    });
    expect(lookup).toEqual({
      status: 'found',
      actionId: 'demo:read-thing',
      attributes: { readOnly: true, destructive: false },
    });
    expect(requestedUrls).toEqual([
      'https://internal-plugins.example.com/custom/demo/.backstage/actions/v1/actions',
    ]);
  });

  it('honors per-action actionScopes override so read-only delegation tokens can invoke result delivery without write scope', async () => {
    const config = readActionScopeGatewayConfig(
      new ConfigReader({
        actionScopeGateway: {
          enabled: true,
          enforceDelegatedScope: true,
          actionScopes: {
            'ai-chat:deliver-delegation-result': [
              'backstage-actions:deliver',
              'backstage-actions:write',
            ],
          },
        },
        backend: { actions: { pluginSources: ['demo', 'ai-chat'] } },
      }),
    );

    expect(config.actionScopes).toEqual({
      'ai-chat:deliver-delegation-result': [
        'backstage-actions:deliver',
        'backstage-actions:write',
      ],
    });

    const app = express();
    app.use(
      createActionScopeGatewayMiddleware({
        config,
        logger: mockServices.logger.mock(),
        actionAttributesResolver: {
          async resolveInvokeAction({ actionId }) {
            if (actionId === 'ai-chat:deliver-delegation-result') {
              return {
                status: 'found',
                actionId,
                attributes: { readOnly: false, destructive: false },
              };
            }
            if (actionId === 'demo:write-thing') {
              return {
                status: 'found',
                actionId,
                attributes: { readOnly: false, destructive: false },
              };
            }
            return { status: 'not-found' };
          },
          async resolveMcpTool() {
            return { status: 'not-found' };
          },
        },
      }),
    );
    app.post('*', (_req, res) => res.status(200).json({ ok: true }));

    const server = await new Promise<import('node:http').Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const makeJwt = (payload: Record<string, unknown>) =>
      `${Buffer.from(
        JSON.stringify({ alg: 'none', typ: 'vnd.backstage.user' }),
      ).toString('base64url')}.${Buffer.from(JSON.stringify(payload)).toString(
        'base64url',
      )}.sig`;

    const readAndDeliverToken = makeJwt({
      sub: 'user:default/alice',
      delegated: true,
      scope:
        'openid offline_access backstage-actions:read backstage-actions:deliver',
    });

    try {
      const deliverRes = await fetch(
        `http://127.0.0.1:${port}/api/ai-chat/.backstage/actions/v1/actions/${encodeURIComponent(
          'ai-chat:deliver-delegation-result',
        )}/invoke`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${readAndDeliverToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({}),
        },
      );
      expect(deliverRes.status).toBe(200);

      // Same action is unconditionally blocked via MCP even with deliver scope or interactive token.
      const mcpDeliverRes = await fetch(
        `http://127.0.0.1:${port}/api/mcp-actions/v1`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${readAndDeliverToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name: 'ai-chat.deliver-delegation-result',
              arguments: {},
            },
          }),
        },
      );
      expect(mcpDeliverRes.status).toBe(403);

      const interactiveToken = makeJwt({
        sub: 'user:default/alice',
      });
      const mcpInteractiveRes = await fetch(
        `http://127.0.0.1:${port}/api/mcp-actions/v1`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${interactiveToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: {
              name: 'ai-chat.deliver-delegation-result',
              arguments: {},
            },
          }),
        },
      );
      expect(mcpInteractiveRes.status).toBe(403);

      // Same token still cannot call a general write action!
      const writeRes = await fetch(
        `http://127.0.0.1:${port}/api/demo/.backstage/actions/v1/actions/${encodeURIComponent(
          'demo:write-thing',
        )}/invoke`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${readAndDeliverToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({}),
        },
      );
      expect(writeRes.status).toBe(403);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('blocks the memory write actions on MCP by default and keeps memory.list', async () => {
    const makeJwt = (payload: Record<string, unknown>) =>
      `${[{ alg: 'none', typ: 'vnd.backstage.user' }, payload]
        .map(part => Buffer.from(JSON.stringify(part)).toString('base64url'))
        .join('.')}.sig`;
    const passThrough = makeJwt({ sub: 'user:default/alice' });
    const scopedUser = makeJwt({
      sub: 'user:default/alice',
      delegated: true,
      scope: 'backstage-actions:read backstage-actions:write',
    });
    const writes = ['memory.save', 'memory.update', 'memory.delete'];

    const start = async (
      data: ConstructorParameters<typeof ConfigReader>[0],
    ) => {
      const attributesOf = (actionId: string) => ({
        status: 'found' as const,
        actionId,
        attributes: {
          readOnly: actionId === 'ai-chat:memory.list',
          destructive: false,
        },
      });
      const app = express();
      app.use(
        createActionScopeGatewayMiddleware({
          config: readActionScopeGatewayConfig(new ConfigReader(data)),
          logger: mockServices.logger.mock(),
          actionAttributesResolver: {
            async resolveInvokeAction({ actionId }) {
              return attributesOf(actionId);
            },
            async resolveMcpTool({ toolName }) {
              return attributesOf(toolName.replace('.', ':'));
            },
          },
        }),
      );
      app.post('*', (_req, res) => res.status(200).json({ ok: true }));
      const server = await new Promise<import('node:http').Server>(resolve => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const post = async (path: string, token: string, body: object) =>
        (
          await fetch(`http://127.0.0.1:${port}${path}`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
          })
        ).status;
      return {
        mcp: (action: string, token: string) =>
          post('/api/mcp-actions/v1', token, {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: `ai-chat.${action}`, arguments: {} },
          }),
        invoke: (action: string, token: string) =>
          post(
            `/api/ai-chat/.backstage/actions/v1/actions/${encodeURIComponent(
              `ai-chat:${action}`,
            )}/invoke`,
            token,
            {},
          ),
        close: () =>
          new Promise<void>(resolve => server.close(() => resolve())),
      };
    };

    const byDefault = await start({});
    try {
      for (const token of [passThrough, scopedUser]) {
        for (const action of writes) {
          expect(await byDefault.mcp(action, token)).toBe(403);
          expect(await byDefault.invoke(action, token)).toBe(200);
        }
        expect(await byDefault.mcp('memory.list', token)).toBe(200);
      }
    } finally {
      await byDefault.close();
    }

    const overridden = await start({
      actionScopeGateway: { mcpDeniedActions: [] },
    });
    try {
      expect(await overridden.mcp('memory.save', passThrough)).toBe(200);
      expect(await overridden.mcp('memory.save', scopedUser)).toBe(200);
    } finally {
      await overridden.close();
    }
  });

  it('blocks the conversation actions on MCP for delegated tokens only', async () => {
    const makeJwt = (payload: Record<string, unknown>) =>
      `${[{ alg: 'none', typ: 'vnd.backstage.user' }, payload]
        .map(part => Buffer.from(JSON.stringify(part)).toString('base64url'))
        .join('.')}.sig`;
    const passThrough = makeJwt({ sub: 'user:default/alice' });
    const delegated = makeJwt({ sub: 'user:default/alice', delegated: true });
    const scopedUser = makeJwt({
      sub: 'user:default/alice',
      delegated: true,
      scope: 'backstage-actions:read backstage-actions:write',
    });
    const readOnly = ['list-sessions', 'get-session', 'get-run'];
    const actions = [...readOnly, 'ask-session', 'cancel-run'];

    const start = async (
      data: ConstructorParameters<typeof ConfigReader>[0],
    ) => {
      const attributesOf = (actionId: string) => ({
        status: 'found' as const,
        actionId,
        attributes: {
          readOnly: readOnly.includes(actionId.split(':')[1]),
          destructive: false,
        },
      });
      const app = express();
      app.use(
        createActionScopeGatewayMiddleware({
          config: readActionScopeGatewayConfig(new ConfigReader(data)),
          logger: mockServices.logger.mock(),
          actionAttributesResolver: {
            async resolveInvokeAction({ actionId }) {
              return attributesOf(actionId);
            },
            async resolveMcpTool({ toolName }) {
              return attributesOf(toolName.replace('.', ':'));
            },
          },
        }),
      );
      app.post('*', (_req, res) => res.status(200).json({ ok: true }));
      const server = await new Promise<import('node:http').Server>(resolve => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      return {
        mcp: async (action: string, token: string) =>
          (
            await fetch(`http://127.0.0.1:${port}/api/mcp-actions/v1`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: { name: `ai-chat.${action}`, arguments: {} },
              }),
            })
          ).status,
        close: () =>
          new Promise<void>(resolve => server.close(() => resolve())),
      };
    };

    const byDefault = await start({});
    try {
      for (const action of actions) {
        expect(await byDefault.mcp(action, delegated)).toBe(403);
        expect(await byDefault.mcp(action, scopedUser)).toBe(403);
        expect(await byDefault.mcp(action, passThrough)).toBe(200);
      }
    } finally {
      await byDefault.close();
    }

    // Opened to a subagent; the scopes still apply.
    const opened = await start({
      actionScopeGateway: { delegatedMcpDeniedActions: ['ai-chat:cancel-run'] },
    });
    try {
      const reader = makeJwt({
        sub: 'user:default/alice',
        delegated: true,
        scope: 'backstage-actions:read',
      });
      expect(await opened.mcp('ask-session', scopedUser)).toBe(200);
      expect(await opened.mcp('ask-session', reader)).toBe(403);
      expect(await opened.mcp('get-session', reader)).toBe(200);
      expect(await opened.mcp('cancel-run', scopedUser)).toBe(403);
    } finally {
      await opened.close();
    }
  });
});
