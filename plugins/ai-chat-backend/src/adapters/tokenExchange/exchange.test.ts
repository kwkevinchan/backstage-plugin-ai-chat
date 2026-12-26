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

import { KeycloakTokenExchange, TokenExchangeError } from './exchange';
import { encryptTicket } from './jwe';
import { decryptTicket } from './__testUtils__/decryptTicket';

const KEY = Buffer.from('0123456789abcdef0123456789abcdef');

describe('KeycloakTokenExchange', () => {
  it('posts a token exchange and returns the access and refresh tokens', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init: init ?? {} });
      return new Response(
        JSON.stringify({
          access_token: 'orch-access',
          refresh_token: 'orch-refresh',
          expires_in: 60,
          extra: 'do-not-log',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;
    const client = new KeycloakTokenExchange({
      tokenUrl:
        'http://keycloak.test/realms/demo/protocol/openid-connect/token',
      clientId: 'exchange-client',
      clientSecret: 'exchange-secret',
      audience: 'orchestrator',
      timeoutMs: 5000,
      fetchImpl,
    });
    await expect(client.exchange('user-access')).resolves.toEqual({
      accessToken: 'orch-access',
      refreshToken: 'orch-refresh',
      expiresIn: 60,
    });
    const body = String(calls[0].init.body);
    expect(calls[0].url).toContain('/token');
    expect(body).toContain(
      'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Atoken-exchange',
    );
    expect(body).toContain('subject_token=user-access');
    expect(body).toContain(
      'subject_token_type=urn%3Aietf%3Aparams%3Aoauth%3Atoken-type%3Aaccess_token',
    );
    expect(body).toContain('audience=orchestrator');
    expect(body).toContain('client_id=exchange-client');
    expect(body).toContain('client_secret=exchange-secret');
    expect(body).toContain(
      'requested_token_type=urn%3Aietf%3Aparams%3Aoauth%3Atoken-type%3Arefresh_token',
    );
  });

  it('fails with the status only and does not keep the body', async () => {
    const fetchImpl = (async () =>
      new Response('secret-body-token', { status: 400 })) as typeof fetch;
    const client = new KeycloakTokenExchange({
      tokenUrl: 'http://keycloak.test/token',
      clientId: 'c',
      clientSecret: 's',
      audience: 'a',
      timeoutMs: 1000,
      fetchImpl,
    });
    const error = await client.exchange('user-access').then(
      () => undefined,
      (cause: unknown) => cause,
    );
    expect(error).toBeInstanceOf(TokenExchangeError);
    expect((error as Error).message).toBe('Token exchange failed (400)');
    expect((error as Error).message).not.toContain('secret-body-token');
  });
});

describe('encryptTicket', () => {
  it('is a direct A256GCM JWE that only the same key opens', () => {
    const compact = encryptTicket(
      {
        workflowId: 'wf-1',
        requestedBy: 'user:default/jane',
        exp: 1_800_000_000,
        trigger: 'user',
        accessToken: 'orch-access',
        refreshToken: 'orch-refresh',
      },
      KEY,
    );
    const parts = compact.split('.');
    expect(parts).toHaveLength(5);
    expect(parts[1]).toBe('');
    const header = JSON.parse(
      Buffer.from(parts[0], 'base64url').toString('utf8'),
    );
    expect(header).toEqual({
      alg: 'dir',
      enc: 'A256GCM',
      workflowId: 'wf-1',
      requestedBy: 'user:default/jane',
      exp: 1_800_000_000,
      trigger: 'user',
    });
    expect(decryptTicket(compact, KEY)).toMatchObject({
      accessToken: 'orch-access',
      refreshToken: 'orch-refresh',
    });
    expect(() => decryptTicket(compact, Buffer.alloc(32, 3))).toThrow();
  });
});
