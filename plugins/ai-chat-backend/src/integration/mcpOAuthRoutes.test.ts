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
import { createServiceFactory } from '@backstage/backend-plugin-api';
import { actionsServiceRef } from '@backstage/backend-plugin-api/alpha';
import {
  mockCredentials,
  mockServices,
  startTestBackend,
} from '@backstage/backend-test-utils';
import { catalogServiceMock } from '@backstage/plugin-catalog-node/testUtils';
import request from 'supertest';
import { createDb, FakeActions } from '../__testUtils__';
import { aiChatPlugin } from '../plugin';

jest.setTimeout(25_000);

const ENCRYPTION_KEY_B64 = Buffer.alloc(32, 0x37).toString('base64');

async function startSimpleOAuthServer() {
  let baseUrl = '';
  const revoked: string[] = [];
  const http: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', baseUrl || 'http://127.0.0.1');
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.from(c));
    const body = Buffer.concat(chunks).toString('utf8');

    if (
      req.method === 'GET' &&
      url.pathname === '/.well-known/oauth-protected-resource/mcp'
    ) {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          resource: `${baseUrl}/mcp`,
          authorization_servers: [baseUrl],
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
          issuer: baseUrl,
          authorization_endpoint: `${baseUrl}/authorize`,
          token_endpoint: `${baseUrl}/token`,
          revocation_endpoint: `${baseUrl}/revoke`,
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256'],
          authorization_response_iss_parameter_supported: true,
        }),
      );
      return;
    }
    if (req.method === 'POST' && url.pathname === '/token') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          access_token: 'tok-a',
          token_type: 'Bearer',
          expires_in: 3600,
          refresh_token: 'ref-a',
        }),
      );
      return;
    }
    if (req.method === 'POST' && url.pathname === '/revoke') {
      const params = new URLSearchParams(body);
      revoked.push(params.get('token') ?? '');
      res.writeHead(200).end();
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>(resolveListen => {
    http.listen(0, '127.0.0.1', () => resolveListen());
  });
  const port = (http.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    mcpUrl: `${baseUrl}/mcp`,
    revoked,
    close: () =>
      new Promise<void>(resolveClose => http.close(() => resolveClose())),
  };
}

describe('aiChatPlugin MCP OAuth 2.1 HTTP routes', () => {
  const alice = mockCredentials.user.header('user:default/alice');
  const bob = mockCredentials.user.header('user:default/bob');

  it('serves GET /mcp/servers, POST /oauth/start, unauthenticated GET /mcp/oauth/callback, and DELETE /oauth', async () => {
    const idp = await startSimpleOAuthServer();
    const db = await createDb();
    let backend: Awaited<ReturnType<typeof startTestBackend>> | undefined;
    try {
      backend = await startTestBackend({
        features: [
          aiChatPlugin,
          catalogServiceMock.factory(),
          mockServices.rootConfig.factory({
            data: {
              app: { baseUrl: 'https://portal.example.com' },
              backend: { baseUrl: 'https://api.example.com' },
              aiChat: {
                llm: { baseUrl: 'http://127.0.0.1:9', model: 'test-model' },
                mcp: {
                  oauth: {
                    encryptionKey: ENCRYPTION_KEY_B64,
                  },
                },
                mcpServers: {
                  github: {
                    url: idp.mcpUrl,
                    prefix: 'gh',
                    auth: {
                      mode: 'oauth',
                      clientId: 'backstage-gh',
                      clientSecret: 'gh-val',
                      expectedIssuer: idp.baseUrl,
                      scopes: ['repo', 'read:user'],
                      allowHttp: true,
                      allowPrivateNetwork: true,
                    },
                  },
                  plain: {
                    url: 'http://127.0.0.1:9/static-mcp',
                  },
                },
              },
            },
          }),
          mockServices.database.factory({ knex: db }),
          mockServices.httpAuth.factory({
            defaultCredentials: mockCredentials.none(),
          }),
          createServiceFactory({
            service: actionsServiceRef,
            deps: {},
            factory: () => new FakeActions([]),
          }),
        ],
      });

      // Unauthenticated GET /mcp/servers is rejected with 401.
      await request(backend.server).get('/api/ai-chat/mcp/servers').expect(401);

      // Authenticated GET /mcp/servers lists only OAuth servers with zero secrets/URLs.
      const before = await request(backend.server)
        .get('/api/ai-chat/mcp/servers')
        .set('Authorization', alice)
        .expect(200);
      expect(before.body).toEqual({
        servers: [{ id: 'github', prefix: 'gh', status: 'disconnected' }],
      });
      expect(JSON.stringify(before.body)).not.toContain(idp.baseUrl);
      expect(JSON.stringify(before.body)).not.toContain('gh-val');

      // Starting OAuth on a static or unknown server returns 404.
      await request(backend.server)
        .post('/api/ai-chat/mcp/servers/plain/oauth/start')
        .set('Authorization', alice)
        .send({})
        .expect(404);
      await request(backend.server)
        .post('/api/ai-chat/mcp/servers/missing/oauth/start')
        .set('Authorization', alice)
        .send({})
        .expect(404);

      // POST /mcp/servers/github/oauth/start returns authorizationUrl.
      const started = await request(backend.server)
        .post('/api/ai-chat/mcp/servers/github/oauth/start')
        .set('Authorization', alice)
        .send({ redirectAfter: '/ai-chat/s1' })
        .expect(200);
      const authUrl = new URL(started.body.authorizationUrl);
      expect(authUrl.searchParams.get('client_id')).toBe('backstage-gh');
      expect(authUrl.searchParams.get('scope')).toBe('repo read:user');
      const state = authUrl.searchParams.get('state')!;

      // The callback stores tokens only for the browser that started the flow.
      expect(String(started.headers['set-cookie'])).toContain(
        mockCredentials.limitedUser.cookie('user:default/alice'),
      );
      for (const cookie of [
        undefined,
        mockCredentials.limitedUser.cookie('user:default/bob'),
      ]) {
        const other = await request(backend.server)
          .post('/api/ai-chat/mcp/servers/github/oauth/start')
          .set('Authorization', alice)
          .send({ redirectAfter: '/ai-chat/s1' })
          .expect(200);
        const call = request(backend.server)
          .get('/api/ai-chat/mcp/oauth/callback')
          .query({
            state: new URL(other.body.authorizationUrl).searchParams.get(
              'state',
            )!,
            code: 'demo-code',
            iss: idp.baseUrl,
          });
        if (cookie) void call.set('Cookie', cookie);
        const refused = await call.expect(302);
        expect(refused.headers.location).toBe(
          'https://portal.example.com/ai-chat/s1?mcpAuthError=user_mismatch',
        );
      }
      const notConnected = await request(backend.server)
        .get('/api/ai-chat/mcp/servers')
        .set('Authorization', alice)
        .expect(200);
      expect(notConnected.body.servers[0].status).toBe('disconnected');

      // GET /mcp/oauth/callback succeeds with the cookie, without a token.
      const cb = await request(backend.server)
        .get('/api/ai-chat/mcp/oauth/callback')
        .set('Cookie', mockCredentials.limitedUser.cookie('user:default/alice'))
        .query({ state, code: 'demo-code', iss: idp.baseUrl })
        .expect(302);
      expect(cb.headers.location).toBe('https://portal.example.com/ai-chat/s1');

      // Replaying the same state redirects with ?mcpAuthError=invalid_state.
      const replay = await request(backend.server)
        .get('/api/ai-chat/mcp/oauth/callback')
        .query({ state, code: 'demo-code', iss: idp.baseUrl })
        .expect(302);
      expect(replay.headers.location).toBe(
        'https://portal.example.com/?mcpAuthError=invalid_state',
      );

      // Alice is connected, Bob is still disconnected.
      const aliceAfter = await request(backend.server)
        .get('/api/ai-chat/mcp/servers')
        .set('Authorization', alice)
        .expect(200);
      expect(aliceAfter.body.servers[0]).toMatchObject({
        id: 'github',
        prefix: 'gh',
        status: 'connected',
      });
      const bobAfter = await request(backend.server)
        .get('/api/ai-chat/mcp/servers')
        .set('Authorization', bob)
        .expect(200);
      expect(bobAfter.body).toEqual({
        servers: [{ id: 'github', prefix: 'gh', status: 'disconnected' }],
      });

      // DELETE /mcp/servers/github/oauth revokes, deletes DB row, and returns 204.
      await request(backend.server)
        .delete('/api/ai-chat/mcp/servers/github/oauth')
        .set('Authorization', alice)
        .expect(204);
      expect(idp.revoked).toEqual(['ref-a']);

      const aliceDisconnected = await request(backend.server)
        .get('/api/ai-chat/mcp/servers')
        .set('Authorization', alice)
        .expect(200);
      expect(aliceDisconnected.body).toEqual({
        servers: [{ id: 'github', prefix: 'gh', status: 'disconnected' }],
      });
    } finally {
      await backend?.stop();
      await db.destroy();
      await idp.close();
    }
  });
});
