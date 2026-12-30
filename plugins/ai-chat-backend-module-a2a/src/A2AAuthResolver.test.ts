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

import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  createServiceFactory,
  resolvePackagePath,
  type BackstageCredentials,
} from '@backstage/backend-plugin-api';
import { actionsRegistryServiceRef } from '@backstage/backend-plugin-api/alpha';
import {
  mockCredentials,
  mockServices,
  startTestBackend,
  TestDatabases,
} from '@backstage/backend-test-utils';
import {
  aiChatHarnessExtensionPoint,
  aiChatTokenExchangeExtensionPoint,
  type AgentRuntime,
  type AiChatTokenExchangeHandle,
  type ExternalRuntimeEvent,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { Knex } from 'knex';
import request from 'supertest';
import { A2AAuthRequiredError, A2AAuthResolver } from './A2AAuthResolver';
import { A2AOAuthManager } from './A2AOAuthManager';
import { createA2AClientResolver } from './a2aClient';
import { createA2AAgentRuntimeWithAuth } from './a2aRuntime';
import { registerA2AActionsWithAuth, type A2AActionTarget } from './actions';
import { parseA2ARuntimeOptions, readA2AOAuthConfig } from './config';
import {
  A2A_OAUTH_MIGRATIONS_TABLE,
  KnexA2AOAuthStore,
} from './KnexA2AOAuthStore';
import { aiChatA2AModule } from './module';

const POSTGRES_URL_VARIABLE =
  'BACKSTAGE_TEST_DATABASE_POSTGRES18_CONNECTION_STRING';
const databaseId = process.env[POSTGRES_URL_VARIABLE]
  ? 'POSTGRES_18'
  : 'SQLITE_3';
const databases = TestDatabases.create({ ids: [databaseId] });

const ENCRYPTION_KEY_BUF = Buffer.alloc(32, 0x42);
const ENCRYPTION_KEY_B64 = ENCRYPTION_KEY_BUF.toString('base64');

async function createMigratedDb(): Promise<Knex> {
  const db = await databases.init(databaseId);
  await db.migrate.latest({
    directory: resolvePackagePath(
      '@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a',
      'migrations',
    ),
    tableName: A2A_OAUTH_MIGRATIONS_TABLE,
  });
  return db;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Local test server combining an A2A v1.0 JSON-RPC agent (with Agent Card
 * `securitySchemes.oauth2SecurityScheme`) and an OAuth 2.1 authorization
 * server supporting RFC 8414 metadata, client_credentials, authorization_code,
 * strict single-use refresh_token rotation, and RFC 7009 revocation.
 */
async function startTestA2AAndOAuthServer(options?: {
  metadataIssuerOverride?: string;
  requireBearerValidation?: boolean;
}) {
  const tokenRequests: Array<{
    grantType: string;
    clientId?: string;
    scope?: string;
    refreshToken?: string;
  }> = [];
  const revocations: string[] = [];
  const receivedAuthHeaders: string[] = [];
  const validAccessTokens = new Map<string, string>();
  const validRefreshTokens = new Map<string, string>();
  let nextSeq = 0;

  let baseUrl = '';
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', baseUrl || 'http://127.0.0.1');
    const body = await readBody(req);

    if (
      req.method === 'GET' &&
      (url.pathname === '/.well-known/agent-card.json' ||
        url.pathname === '/.well-known/agent.json')
    ) {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          name: 'Enterprise A2A Agent',
          description: 'Protected enterprise agent',
          version: '1.0.0',
          supportedInterfaces: [
            {
              url: `${baseUrl}/a2a`,
              protocolBinding: 'JSONRPC',
              protocolVersion: '1.0',
            },
          ],
          capabilities: { streaming: false },
          defaultInputModes: ['text/plain'],
          defaultOutputModes: ['text/plain'],
          skills: [],
          securitySchemes: {
            oauth2: {
              oauth2SecurityScheme: {
                oauth2MetadataUrl: `${baseUrl}/.well-known/oauth-authorization-server`,
                flows: {
                  authorizationCode: {
                    authorizationUrl: `${baseUrl}/authorize`,
                    tokenUrl: `${baseUrl}/token`,
                    scopes: { 'a2a:invoke': 'Invoke A2A agent' },
                  },
                },
              },
            },
          },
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
          issuer: options?.metadataIssuerOverride ?? baseUrl,
          authorization_endpoint: `${baseUrl}/authorize`,
          token_endpoint: `${baseUrl}/token`,
          revocation_endpoint: `${baseUrl}/revoke`,
          authorization_response_iss_parameter_supported: true,
          response_types_supported: ['code'],
          grant_types_supported: [
            'authorization_code',
            'refresh_token',
            'client_credentials',
          ],
          code_challenge_methods_supported: ['S256'],
        }),
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/token') {
      const params = new URLSearchParams(body);
      const grantType = params.get('grant_type') ?? '';
      tokenRequests.push({
        grantType,
        clientId: params.get('client_id') ?? undefined,
        scope: params.get('scope') ?? undefined,
        refreshToken: params.get('refresh_token') ?? undefined,
      });

      if (grantType === 'client_credentials') {
        nextSeq += 1;
        const access = `cc-tok-${nextSeq}`;
        validAccessTokens.set(access, 'service:m2m');
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            access_token: access,
            token_type: 'Bearer',
            expires_in: 3600,
          }),
        );
        return;
      }

      if (grantType === 'authorization_code') {
        const code = params.get('code') ?? '';
        const owner = code.startsWith('code-') ? code.slice(5) : 'alice';
        nextSeq += 1;
        const access = `u-${owner}-a${nextSeq}`;
        const refresh = `u-${owner}-r${nextSeq}`;
        validAccessTokens.set(access, owner);
        validRefreshTokens.set(refresh, owner);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            access_token: access,
            token_type: 'Bearer',
            expires_in: 3600,
            refresh_token: refresh,
          }),
        );
        return;
      }

      if (grantType === 'refresh_token') {
        const incoming = params.get('refresh_token') ?? '';
        const owner = validRefreshTokens.get(incoming);
        if (!owner) {
          res
            .writeHead(400, { 'Content-Type': 'application/json' })
            .end(JSON.stringify({ error: 'invalid_grant' }));
          return;
        }
        // Strict single-use rotation: consume old refresh token immediately.
        validRefreshTokens.delete(incoming);
        // Simulate realistic async latency so concurrent 401 callers overlap.
        await new Promise(resolve => setTimeout(resolve, 40));
        nextSeq += 1;
        const nextAccess = `u-${owner}-a${nextSeq}`;
        const nextRefresh = `u-${owner}-r${nextSeq}`;
        validAccessTokens.set(nextAccess, owner);
        validRefreshTokens.set(nextRefresh, owner);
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

      res.writeHead(400).end();
      return;
    }

    if (req.method === 'POST' && url.pathname === '/revoke') {
      const params = new URLSearchParams(body);
      const tok = params.get('token') ?? '';
      revocations.push(tok);
      validRefreshTokens.delete(tok);
      validAccessTokens.delete(tok);
      res.writeHead(200).end();
      return;
    }

    if (req.method === 'POST' && url.pathname === '/a2a') {
      const authHeader = req.headers.authorization ?? '';
      receivedAuthHeaders.push(authHeader);
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';

      if (options?.requireBearerValidation) {
        if (!validAccessTokens.has(token)) {
          res
            .writeHead(401, { 'Content-Type': 'application/json' })
            .end(JSON.stringify({ error: 'unauthorized' }));
          return;
        }
      }

      const rpc = JSON.parse(body) as {
        id: string | number;
        method: string;
        params?: Record<string, unknown>;
      };
      const owner = validAccessTokens.get(token) ?? authHeader;

      if (rpc.method === 'SendMessage' || rpc.method === 'message/send') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: {
              task: {
                id: 'task-1',
                contextId: 'ctx-1',
                status: {
                  state: 'TASK_STATE_COMPLETED',
                  message: {
                    messageId: 'm-1',
                    role: 'ROLE_AGENT',
                    parts: [{ text: `ok:${owner}` }],
                  },
                },
              },
            },
          }),
        );
        return;
      }

      if (rpc.method === 'GetTask' || rpc.method === 'tasks/get') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: {
              id: 'task-1',
              contextId: 'ctx-1',
              status: {
                state: 'TASK_STATE_COMPLETED',
                message: {
                  messageId: 'm-2',
                  role: 'ROLE_AGENT',
                  parts: [{ text: `status:${owner}` }],
                },
              },
            },
          }),
        );
        return;
      }

      if (rpc.method === 'CancelTask' || rpc.method === 'tasks/cancel') {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: {
              id: 'task-1',
              contextId: 'ctx-1',
              status: {
                state: 'TASK_STATE_CANCELED',
                message: {
                  messageId: 'm-3',
                  role: 'ROLE_AGENT',
                  parts: [{ text: `canceled:${owner}` }],
                },
              },
            },
          }),
        );
        return;
      }
    }

    res.writeHead(404).end();
  });

  await new Promise<void>(resolve =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  const port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    tokenRequests,
    revocations,
    receivedAuthHeaders,
    validAccessTokens,
    validRefreshTokens,
    expireAccessTokensFor(owner: string) {
      for (const [tok, who] of validAccessTokens.entries()) {
        if (who === owner) validAccessTokens.delete(tok);
      }
    },
    revokeRefreshTokensFor(owner: string) {
      for (const [tok, who] of validRefreshTokens.entries()) {
        if (who === owner) validRefreshTokens.delete(tok);
      }
    },
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}

function makeFakeActionRegistry() {
  const handlers = new Map<
    string,
    (ctx: {
      input: Record<string, unknown>;
      credentials?: BackstageCredentials;
    }) => Promise<{ output: Record<string, unknown> }>
  >();
  return {
    registry: {
      register: jest.fn((def: { name: string; action: any }) => {
        handlers.set(def.name, def.action);
      }),
    },
    invoke(
      name: string,
      input: Record<string, unknown>,
      userRef?: string,
    ): Promise<{ output: Record<string, unknown> }> {
      const handler = handlers.get(name);
      if (!handler) throw new Error(`Action ${name} not registered`);
      return handler({
        input,
        credentials: userRef
          ? mockCredentials.user(userRef)
          : mockCredentials.none(),
      });
    },
  };
}

async function collectEvents(
  iter: AsyncIterable<ExternalRuntimeEvent>,
): Promise<ExternalRuntimeEvent[]> {
  const out: ExternalRuntimeEvent[] = [];
  for await (const ev of iter) out.push(ev);
  return out;
}

describe('A2AAuthResolver & A2AOAuthManager enterprise authentication', () => {
  it('supports oauth2-client-credentials and oauth2-token-exchange identically across runtime: a2a and a2a:* Actions', async () => {
    const env = await startTestA2AAndOAuthServer({
      requireBearerValidation: true,
    });
    try {
      // 1. oauth2-client-credentials (M2M)
      const ccOptions: A2AActionTarget = parseA2ARuntimeOptions({
        agentCardUrl: env.baseUrl,
        allowHttp: true,
        allowPrivateNetwork: true,
        auth: {
          type: 'oauth2-client-credentials',
          tokenUrl: `${env.baseUrl}/token`,
          clientId: 'm2m-client',
          clientSecret: 'm2m-val',
          scope: 'a2a:invoke',
        },
      });
      const ccResolver = new A2AAuthResolver();
      const ccRuntime = createA2AAgentRuntimeWithAuth({}, ccResolver);
      const ccActions = makeFakeActionRegistry();
      registerA2AActionsWithAuth(
        {
          actionsRegistry: ccActions.registry as any,
          targets: { m2m: ccOptions },
        },
        ccResolver,
      );

      const rtEvents = await collectEvents(
        ccRuntime.runTurn({
          sessionId: 's-1',
          runId: 'r-1',
          agentId: 'm2m',
          message: { text: 'hi' },
          isFirstTurn: true,
          context: { userEntityRef: 'user:default/alice' },
          options: ccOptions as unknown as Record<string, unknown>,
          signal: new AbortController().signal,
        }),
      );
      expect(rtEvents).toContainEqual({
        type: 'text.delta',
        text: 'ok:service:m2m',
      });

      const actRes = await ccActions.invoke(
        'a2a:send-message',
        { target: 'm2m', message: 'hi' },
        'user:default/alice',
      );
      expect(actRes.output.summary).toBe('ok:service:m2m');
      // Cached M2M token shared between runtime and actions (only 1 token request).
      expect(
        env.tokenRequests.filter(r => r.grantType === 'client_credentials'),
      ).toHaveLength(1);

      // 2. oauth2-token-exchange (RFC 8693)
      env.validAccessTokens.set('ex-tok-1', 'user:alice-exchanged');
      const exchangeMock = jest.fn(async req => {
        expect(req.audience).toBe('a2a-deploy-bot');
        return { accessToken: 'ex-tok-1', expiresIn: 300 };
      });
      const tokenExchange: AiChatTokenExchangeHandle = {
        exchange: exchangeMock,
      };
      const exOptions: A2AActionTarget = parseA2ARuntimeOptions({
        agentCardUrl: env.baseUrl,
        allowHttp: true,
        allowPrivateNetwork: true,
        auth: {
          type: 'oauth2-token-exchange',
          audience: 'a2a-deploy-bot',
        },
      });
      const exResolver = new A2AAuthResolver({ tokenExchange });
      const exRuntime = createA2AAgentRuntimeWithAuth({}, exResolver);
      const exActions = makeFakeActionRegistry();
      registerA2AActionsWithAuth(
        {
          actionsRegistry: exActions.registry as any,
          targets: { corp: exOptions },
        },
        exResolver,
      );

      const exRtEvents = await collectEvents(
        exRuntime.runTurn({
          sessionId: 's-2',
          runId: 'r-2',
          agentId: 'corp',
          message: { text: 'deploy' },
          isFirstTurn: true,
          context: {
            userEntityRef: 'user:default/alice',
            idpToken: 'sub-tok',
          },
          options: exOptions as unknown as Record<string, unknown>,
          signal: new AbortController().signal,
        }),
      );
      expect(exRtEvents).toContainEqual({
        type: 'text.delta',
        text: 'ok:user:alice-exchanged',
      });
      expect(exchangeMock).toHaveBeenCalledWith(
        expect.objectContaining({
          audience: 'a2a-deploy-bot',
          subjectToken: 'sub-tok',
        }),
      );

      const exActRes = await exActions.invoke(
        'a2a:get-task',
        { target: 'corp', taskId: 'task-1' },
        'user:default/alice',
      );
      expect(exActRes.output.summary).toBe('status:user:alice-exchanged');
      expect(exchangeMock).toHaveBeenCalledTimes(2);
    } finally {
      await env.close();
    }
  });

  it('fails fast on startup when oauth2-user target lacks aiChat.a2a.oauth.encryptionKey and blocks SSRF/issuer mismatch', async () => {
    const missingKeyCfg = mockServices.rootConfig({
      data: {
        backend: { baseUrl: 'https://api.example.com' },
      },
    });
    expect(() =>
      readA2AOAuthConfig(missingKeyCfg, { requireKey: true }),
    ).toThrow(/encryptionKey/);

    const badIssuerEnv = await startTestA2AAndOAuthServer({
      metadataIssuerOverride: 'https://evil-idp.example.com',
    });
    const db = await createMigratedDb();
    try {
      const targetOptions = parseA2ARuntimeOptions({
        agentCardUrl: badIssuerEnv.baseUrl,
        allowHttp: true,
        allowPrivateNetwork: true,
        auth: {
          type: 'oauth2-user',
          clientId: 'a2a-cli',
          expectedIssuer: badIssuerEnv.baseUrl,
          allowHttp: true,
          allowPrivateNetwork: true,
        },
      });
      const cardResolver = createA2AClientResolver({});
      const store = new KnexA2AOAuthStore(db, ENCRYPTION_KEY_BUF);
      const manager = new A2AOAuthManager({
        oauth: {
          encryptionKey: ENCRYPTION_KEY_BUF,
          redirectUri: 'https://api.example.com/api/ai-chat/a2a/oauth/callback',
          frontendReturnBaseUrl: 'https://portal.example.com',
        },
        store,
        targets: new Map([
          [
            'corp',
            {
              id: 'corp',
              options: targetOptions,
              auth: targetOptions.auth as any,
            },
          ],
        ]),
        resolveAgentCard: opts => cardResolver.resolveCard(opts),
      });

      await expect(
        manager.startAuthorization('corp', 'user:default/alice'),
      ).rejects.toThrow(/issuer mismatch/i);

      // SSRF guard blocks private/http endpoints when allowHttp/allowPrivateNetwork are false.
      const ssrfTarget = parseA2ARuntimeOptions({
        agentCardUrl: badIssuerEnv.baseUrl,
        allowHttp: true,
        allowPrivateNetwork: true,
        auth: {
          type: 'oauth2-user',
          clientId: 'a2a-cli',
          authorizationUrl: 'http://127.0.0.1:9999/authorize',
          tokenUrl: 'http://127.0.0.1:9999/token',
        },
      });
      const ssrfManager = new A2AOAuthManager({
        oauth: {
          encryptionKey: ENCRYPTION_KEY_BUF,
          redirectUri: 'https://api.example.com/api/ai-chat/a2a/oauth/callback',
          frontendReturnBaseUrl: 'https://portal.example.com',
        },
        store,
        targets: new Map([
          [
            'ssrf',
            { id: 'ssrf', options: ssrfTarget, auth: ssrfTarget.auth as any },
          ],
        ]),
      });
      await expect(
        ssrfManager.startAuthorization('ssrf', 'user:default/alice'),
      ).rejects.toThrow(/https/i);
    } finally {
      await db.destroy();
      await badIssuerEnv.close();
    }
  });

  it('enforces encrypted DB storage, single-flight 401 refresh rotation, user isolation, fail-closed auth.required, and HTTP OAuth routes', async () => {
    const env = await startTestA2AAndOAuthServer({
      requireBearerValidation: true,
    });
    const db = await createMigratedDb();
    let backend: Awaited<ReturnType<typeof startTestBackend>> | undefined;

    try {
      const registeredRuntimes: AgentRuntime[] = [];
      const actionsReg = makeFakeActionRegistry();

      const agentOptionsRaw = {
        agentCardUrl: env.baseUrl,
        allowHttp: true,
        allowPrivateNetwork: true,
        auth: {
          type: 'oauth2-user',
          clientId: 'backstage-a2a',
          clientSecret: 'cli-val',
          expectedIssuer: env.baseUrl,
          scopes: ['openid', 'a2a-audience'],
          allowHttp: true,
          allowPrivateNetwork: true,
        },
      };

      backend = await startTestBackend({
        extensionPoints: [
          [
            aiChatHarnessExtensionPoint,
            {
              addAgent: jest.fn(),
              addSkill: jest.fn(),
              addModelClient: jest.fn(),
              addContextProvider: jest.fn(),
              addAgentRuntime: jest.fn((rt: AgentRuntime) =>
                registeredRuntimes.push(rt),
              ),
            },
          ],
          [
            aiChatTokenExchangeExtensionPoint,
            {
              getTokenExchangeHandle: () => ({
                exchange: jest.fn(async () => ({ accessToken: 'tok-ex' })),
              }),
            },
          ],
        ],
        features: [
          createServiceFactory({
            service: actionsRegistryServiceRef,
            deps: {},
            factory: () => actionsReg.registry as any,
          }),
          mockServices.database.factory({ knex: db }),
          mockServices.httpAuth.factory({
            defaultCredentials: mockCredentials.none(),
          }),
          mockServices.rootConfig.factory({
            data: {
              app: { baseUrl: 'https://portal.example.com/backstage' },
              backend: { baseUrl: 'https://api.example.com' },
              aiChat: {
                a2a: {
                  oauth: {
                    encryptionKey: ENCRYPTION_KEY_B64,
                  },
                  targets: {
                    'corp-agent': agentOptionsRaw,
                  },
                },
              },
            },
          }),
          aiChatA2AModule,
        ],
      });

      const aliceAuth = mockCredentials.user.header('user:default/alice');
      const bobAuth = mockCredentials.user.header('user:default/bob');
      const runtime = registeredRuntimes[0];

      // 1. Unauthenticated GET /a2a/targets rejected with 401.
      await request(backend.server).get('/api/ai-chat/a2a/targets').expect(401);

      // 2. Disconnected user fails closed on BOTH runtime and actions!
      const unauthEvents = await collectEvents(
        runtime.runTurn({
          sessionId: 's-1',
          runId: 'r-1',
          agentId: 'corp-agent',
          message: { text: 'hi' },
          isFirstTurn: true,
          context: { userEntityRef: 'user:default/alice' },
          thread: { externalTaskId: 'task-prev', awaitingInput: true },
          options: agentOptionsRaw,
          signal: new AbortController().signal,
        }),
      );
      expect(unauthEvents).toContainEqual(
        expect.objectContaining({
          type: 'thread.state',
          externalTaskId: 'task-prev',
          awaitingInput: true,
        }),
      );
      expect(unauthEvents).toContainEqual(
        expect.objectContaining({
          type: 'auth.required',
          targetId: 'corp-agent',
          canAuthorize: true,
        }),
      );
      await expect(
        actionsReg.invoke(
          'a2a:send-message',
          { target: 'corp-agent', message: 'hi' },
          'user:default/alice',
        ),
      ).rejects.toBeInstanceOf(A2AAuthRequiredError);

      // 3. Connect Alice & Bob through HTTP OAuth routes (Agent Card discovery!).
      const connectUser = async (
        header: string,
        ownerName: string,
        externalTaskId?: string,
      ) => {
        const started = await request(backend!.server)
          .post('/api/ai-chat/a2a/targets/corp-agent/oauth/start')
          .set('Authorization', header)
          .send({
            redirectAfter: '/ai-chat/s-1',
            ...(externalTaskId ? { externalTaskId } : {}),
          })
          .expect(200);
        const authUrl = new URL(started.body.authorizationUrl);
        expect(authUrl.searchParams.get('scope')).toBe('openid a2a-audience');
        const state = authUrl.searchParams.get('state')!;

        // Callback succeeds with the cookie of the start, without a token.
        const cb = await request(backend!.server)
          .get('/api/ai-chat/a2a/oauth/callback')
          .set(
            'Cookie',
            mockCredentials.limitedUser.cookie(`user:default/${ownerName}`),
          )
          .query({ state, code: `code-${ownerName}`, iss: env.baseUrl })
          .expect(302);
        return { state, location: cb.headers.location };
      };

      const aliceCb = await connectUser(aliceAuth, 'alice', 'task-prev');
      expect(aliceCb.location).toBe(
        'https://portal.example.com/backstage/ai-chat/s-1?a2aAuthConnected=corp-agent&a2aTaskId=task-prev',
      );

      // Replay of consumed state is rejected with ?a2aAuthError=invalid_state.
      const replay = await request(backend.server)
        .get('/api/ai-chat/a2a/oauth/callback')
        .query({ state: aliceCb.state, code: 'code-alice', iss: env.baseUrl })
        .expect(302);
      expect(replay.headers.location).toBe(
        'https://portal.example.com/backstage/ai-chat?a2aAuthError=invalid_state',
      );

      // Callback with mismatched RFC 9207 `iss` is rejected.
      const badIssStart = await request(backend.server)
        .post('/api/ai-chat/a2a/targets/corp-agent/oauth/start')
        .set('Authorization', bobAuth)
        .send({ redirectAfter: '/ai-chat/s-2' })
        .expect(200);
      const badState = new URL(
        badIssStart.body.authorizationUrl,
      ).searchParams.get('state')!;
      const badIssCb = await request(backend.server)
        .get('/api/ai-chat/a2a/oauth/callback')
        .set('Cookie', mockCredentials.limitedUser.cookie('user:default/bob'))
        .query({
          state: badState,
          code: 'code-bob',
          iss: 'https://evil.example.com',
        })
        .expect(302);
      expect(badIssCb.headers.location).toBe(
        'https://portal.example.com/backstage/ai-chat/s-2?a2aAuthError=issuer_mismatch',
      );

      // A browser of another user, or without the cookie, cannot finish the
      // sign-in that Bob started.
      for (const cookie of [
        undefined,
        mockCredentials.limitedUser.cookie('user:default/alice'),
      ]) {
        const otherStart = await request(backend.server)
          .post('/api/ai-chat/a2a/targets/corp-agent/oauth/start')
          .set('Authorization', bobAuth)
          .send({ redirectAfter: '/ai-chat/s-2' })
          .expect(200);
        const call = request(backend.server)
          .get('/api/ai-chat/a2a/oauth/callback')
          .query({
            state: new URL(otherStart.body.authorizationUrl).searchParams.get(
              'state',
            )!,
            code: 'code-alice',
            iss: env.baseUrl,
          });
        if (cookie) void call.set('Cookie', cookie);
        const refused = await call.expect(302);
        expect(refused.headers.location).toBe(
          'https://portal.example.com/backstage/ai-chat/s-2?a2aAuthError=user_mismatch',
        );
      }
      expect(
        await db('a2a_oauth_tokens').where({ user_ref: 'user:default/bob' }),
      ).toEqual([]);

      // Now connect Bob properly.
      await connectUser(bobAuth, 'bob');

      // Verify DB encrypts tokens (no plaintext access/refresh token in column).
      const aliceRow = await db('a2a_oauth_tokens')
        .where({ user_ref: 'user:default/alice', target_id: 'corp-agent' })
        .first();
      expect(aliceRow.encrypted_tokens).not.toContain('u-alice-');

      // 4. Dual-entry consistency: both runtime and actions work with personal tokens.
      const aliceRt = await collectEvents(
        runtime.runTurn({
          sessionId: 's-1',
          runId: 'r-2',
          agentId: 'corp-agent',
          message: { text: 'hello' },
          isFirstTurn: false,
          context: { userEntityRef: 'user:default/alice' },
          options: agentOptionsRaw,
          signal: new AbortController().signal,
        }),
      );
      expect(aliceRt).toContainEqual({
        type: 'text.delta',
        text: 'ok:alice',
      });
      const bobAct = await actionsReg.invoke(
        'a2a:get-task',
        { target: 'corp-agent', taskId: 'task-1' },
        'user:default/bob',
      );
      expect(bobAct.output.summary).toBe('status:bob');

      // 5. Concurrent 401 single-flight refresh rotation (5 concurrent Alice calls -> ONLY 1 refresh request!).
      env.expireAccessTokensFor('alice');
      const refreshBefore = env.tokenRequests.filter(
        r => r.grantType === 'refresh_token',
      ).length;
      const concurrentResults = await Promise.all(
        Array.from({ length: 5 }, () =>
          actionsReg.invoke(
            'a2a:get-task',
            { target: 'corp-agent', taskId: 'task-1' },
            'user:default/alice',
          ),
        ),
      );
      for (const res of concurrentResults) {
        expect(res.output.summary).toBe('status:alice');
      }
      const refreshAfter = env.tokenRequests.filter(
        r => r.grantType === 'refresh_token',
      ).length;
      expect(refreshAfter - refreshBefore).toBe(1);

      // 6. User isolation: Alice's refresh token revoked -> Alice gets reauth_required & auth.required, Bob still succeeds!
      env.expireAccessTokensFor('alice');
      env.revokeRefreshTokensFor('alice');
      const aliceFailed = await collectEvents(
        runtime.runTurn({
          sessionId: 's-1',
          runId: 'r-3',
          agentId: 'corp-agent',
          message: { text: 'retry' },
          isFirstTurn: false,
          context: { userEntityRef: 'user:default/alice' },
          options: agentOptionsRaw,
          signal: new AbortController().signal,
        }),
      );
      expect(aliceFailed).toContainEqual(
        expect.objectContaining({
          type: 'auth.required',
          targetId: 'corp-agent',
        }),
      );

      const aliceTargets = await request(backend.server)
        .get('/api/ai-chat/a2a/targets')
        .set('Authorization', aliceAuth)
        .expect(200);
      expect(aliceTargets.body.targets).toEqual([
        expect.objectContaining({
          id: 'corp-agent',
          status: 'reauth_required',
        }),
      ]);

      // Bob is completely unaffected!
      const bobStillOk = await actionsReg.invoke(
        'a2a:cancel-task',
        { target: 'corp-agent', taskId: 'task-1' },
        'user:default/bob',
      );
      expect(bobStillOk.output.summary).toBe('canceled:bob');

      // 7. DELETE /a2a/targets/corp-agent/oauth revokes token and removes DB row.
      await request(backend.server)
        .delete('/api/ai-chat/a2a/targets/corp-agent/oauth')
        .set('Authorization', bobAuth)
        .expect(204);
      expect(env.revocations.length).toBeGreaterThanOrEqual(1);

      const bobTargetsAfter = await request(backend.server)
        .get('/api/ai-chat/a2a/targets')
        .set('Authorization', bobAuth)
        .expect(200);
      expect(bobTargetsAfter.body.targets).toEqual([
        { id: 'corp-agent', status: 'disconnected' },
      ]);
    } finally {
      await backend?.stop();
      await db.destroy();
      await env.close();
    }
  });
});
