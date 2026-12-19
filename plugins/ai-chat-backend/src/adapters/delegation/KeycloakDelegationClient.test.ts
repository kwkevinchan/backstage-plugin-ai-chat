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

import { DelegationTokenError } from '../../application/ports';
import { DelegationJweCrypto } from './DelegationJweCrypto';
import {
  KeycloakBearerBackstageClient,
  KeycloakDelegationTokenClient,
} from './KeycloakDelegationClient';

function fakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256' })).toString(
    'base64url',
  );
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.signature`;
}

describe('DelegationJweCrypto', () => {
  const keyA = Buffer.alloc(32, 0xaa);
  const keyB = Buffer.alloc(32, 0xbb);
  const header = {
    delegationId: 'del-1',
    chainId: 'chain-1',
    ownerRef: 'user:default/alice',
    exchangeClientId: 'ai-chat-delegation',
  };

  it('encrypts and decrypts refresh tokens and binds header AAD', () => {
    const crypto = new DelegationJweCrypto(keyA);
    const canary = 'rt-canary-secret-token-987654';
    const compact = crypto.encryptRefreshToken(canary, header);
    expect(compact.split('.')).toHaveLength(5);
    expect(compact).not.toContain(canary);

    expect(crypto.decryptRefreshToken(compact, header)).toBe(canary);

    // Wrong key fails authentication tag.
    const wrongKey = new DelegationJweCrypto(keyB);
    expect(() => wrongKey.decryptRefreshToken(compact, header)).toThrow();

    // Swapping header expectation fails.
    expect(() =>
      crypto.decryptRefreshToken(compact, {
        ...header,
        delegationId: 'del-other',
      }),
    ).toThrow(/mismatch/);

    // Truncated IV or auth tag is rejected explicitly.
    const parts = compact.split('.');
    const badIv = [
      parts[0],
      '',
      Buffer.alloc(8).toString('base64url'),
      parts[3],
      parts[4],
    ].join('.');
    expect(() => crypto.decryptRefreshToken(badIv, header)).toThrow(/12 bytes/);
    const badTag = [
      parts[0],
      '',
      parts[2],
      parts[3],
      Buffer.alloc(12).toString('base64url'),
    ].join('.');
    expect(() => crypto.decryptRefreshToken(badTag, header)).toThrow(
      /16 bytes/,
    );
  });
});

describe('KeycloakDelegationTokenClient', () => {
  const tokenUrl =
    'https://kc.example.com/realms/demo/protocol/openid-connect/token';
  const revocationUrl =
    'https://kc.example.com/realms/demo/protocol/openid-connect/revoke';

  it('exchanges, refreshes, and revokes with RFC 8693 / RFC 7009 form parameters', async () => {
    const calls: Array<{ url: string; params: Record<string, string> }> = [];
    const expSec = 1_800_000_300;
    const accessJwt = fakeJwt({ sid: 'sso-sid-1', exp: expSec });
    const refreshJwt = fakeJwt({ sid: 'sso-sid-1', typ: 'Refresh' });

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const params = Object.fromEntries(
        new URLSearchParams(String(init?.body ?? '')).entries(),
      );
      calls.push({ url, params });
      if (url === revocationUrl) {
        return new Response('', { status: 200 });
      }
      return new Response(
        JSON.stringify({
          access_token: accessJwt,
          refresh_token: refreshJwt,
          expires_in: 300,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const client = new KeycloakDelegationTokenClient({
      tokenUrl,
      revocationUrl,
      clientId: 'ai-chat-delegation',
      clientSecret: 'del-secret',
      audience: 'ai-chat-delegation',
      timeoutMs: 5000,
      fetch: fakeFetch,
      now: () => new Date('2026-06-01T00:00:00.000Z'),
    });

    const ex = await client.exchangeFromSubject({
      subjectToken: 'subject-access-token',
      scopes: ['email', 'profile'],
    });
    expect(ex.accessToken).toBe(accessJwt);
    expect(ex.refreshToken).toBe(refreshJwt);
    expect(ex.sid).toBe('sso-sid-1');
    expect(ex.accessExpiresAt?.getTime()).toBeLessThanOrEqual(expSec * 1000);
    expect(calls[0]).toEqual({
      url: tokenUrl,
      params: {
        grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
        subject_token: 'subject-access-token',
        subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
        requested_token_type: 'urn:ietf:params:oauth:token-type:refresh_token',
        audience: 'ai-chat-delegation',
        client_id: 'ai-chat-delegation',
        client_secret: 'del-secret',
        scope: 'email profile',
      },
    });

    // Dedicated sub-delegation client override
    await client.exchangeFromSubject({
      subjectToken: 'parent-access',
      client: {
        clientId: 'ai-chat-delegation-sub',
        clientSecret: 'sub-secret',
        audience: 'ai-chat-delegation-sub',
      },
    });
    expect(calls[1].params.client_id).toBe('ai-chat-delegation-sub');
    expect(calls[1].params.audience).toBe('ai-chat-delegation-sub');

    await client.refresh({ refreshToken: 'rt-1' });
    expect(calls[2]).toEqual({
      url: tokenUrl,
      params: {
        grant_type: 'refresh_token',
        refresh_token: 'rt-1',
        client_id: 'ai-chat-delegation',
        client_secret: 'del-secret',
      },
    });

    await client.revoke({ refreshToken: 'rt-1' });
    expect(calls[3]).toEqual({
      url: revocationUrl,
      params: {
        token: 'rt-1',
        token_type_hint: 'refresh_token',
        client_id: 'ai-chat-delegation',
        client_secret: 'del-secret',
      },
    });
  });

  it('classifies 400 invalid_grant as permanent and redacts upstream bodies and canary tokens', async () => {
    const canary = 'canary-secret-token-xyz';
    const fakeFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          error: 'invalid_grant',
          error_description: `Session expired for ${canary}`,
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      );

    const client = new KeycloakDelegationTokenClient({
      tokenUrl,
      revocationUrl,
      clientId: 'ai-chat-delegation',
      clientSecret: 'del-secret',
      audience: 'ai-chat-delegation',
      timeoutMs: 5000,
      fetch: fakeFetch,
    });

    let caught: unknown;
    try {
      await client.refresh({ refreshToken: canary });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DelegationTokenError);
    const err = caught as DelegationTokenError;
    expect(err.code).toBe('invalid_grant');
    expect(err.permanent).toBe(true);
    expect(err.status).toBe(400);
    expect(err.message).not.toContain(canary);
    expect(err.message).not.toContain('Session expired');
  });

  it('classifies HTTP 503 as transient (permanent: false)', async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response('temporarily unavailable', { status: 503 });
    const client = new KeycloakDelegationTokenClient({
      tokenUrl,
      revocationUrl,
      clientId: 'ai-chat-delegation',
      clientSecret: 'del-secret',
      audience: 'ai-chat-delegation',
      timeoutMs: 5000,
      fetch: fakeFetch,
    });

    await expect(
      client.refresh({ refreshToken: 'rt-1' }),
    ).rejects.toMatchObject({
      code: 'http_error',
      status: 503,
      permanent: false,
    });
  });

  it('classifies HTTP 401 and 400 invalid_client as retryable client_config_error', async () => {
    const fetch401: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          error: 'invalid_client',
          error_description: 'Invalid client credentials',
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      );
    const client401 = new KeycloakDelegationTokenClient({
      tokenUrl,
      revocationUrl,
      clientId: 'ai-chat-delegation',
      clientSecret: 'bad-secret',
      audience: 'ai-chat-delegation',
      timeoutMs: 5000,
      fetch: fetch401,
    });
    await expect(
      client401.refresh({ refreshToken: 'rt-1' }),
    ).rejects.toMatchObject({
      code: 'client_config_error',
      status: 401,
      permanent: false,
    });

    const fetch400InvalidClient: typeof fetch = async () =>
      new Response(JSON.stringify({ error: 'invalid_client' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    const client400 = new KeycloakDelegationTokenClient({
      tokenUrl,
      revocationUrl,
      clientId: 'ai-chat-delegation',
      clientSecret: 'bad-secret',
      audience: 'ai-chat-delegation',
      timeoutMs: 5000,
      fetch: fetch400InvalidClient,
    });
    await expect(
      client400.refresh({ refreshToken: 'rt-1' }),
    ).rejects.toMatchObject({
      code: 'client_config_error',
      status: 400,
      permanent: false,
    });
  });
});

describe('KeycloakBearerBackstageClient', () => {
  it('calls /api/auth/keycloak-bearer/refresh with Bearer token and returns Backstage user token', async () => {
    const now = new Date('2026-06-01T00:00:00.000Z');
    const bsExpSec = Math.floor(now.getTime() / 1000) + 1800;
    const bsJwt = fakeJwt({ sub: 'user:default/alice', exp: bsExpSec });
    let seenUrl = '';
    let seenAuth = '';

    const fakeFetch: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      seenAuth = String(
        (init?.headers as Record<string, string>)?.Authorization ?? '',
      );
      return new Response(
        JSON.stringify({
          backstageIdentity: {
            token: bsJwt,
            expiresInSeconds: 3600,
            identity: { type: 'user', userEntityRef: 'user:default/alice' },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const client = new KeycloakBearerBackstageClient({
      discovery: {
        getBaseUrl: async pluginId => `http://internal:7007/api/${pluginId}`,
      },
      fetch: fakeFetch,
      now: () => now,
    });

    const result = await client.exchangeForBackstageUserToken({
      keycloakAccessToken: 'kc-access-123',
    });
    expect(seenUrl).toBe(
      'http://internal:7007/api/auth/keycloak-bearer/refresh',
    );
    expect(seenAuth).toBe('Bearer kc-access-123');
    expect(result.token).toBe(bsJwt);
    expect(result.userEntityRef).toBe('user:default/alice');
    expect(result.expiresAt.getTime()).toBe(bsExpSec * 1000);
  });
});
