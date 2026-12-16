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

import { ConfigReader } from '@backstage/config';
import {
  OAuth2ClientCredentialsTokenProvider,
  createOAuth2ClientCredentialsFetch,
  readProviderAuthConfig,
  type OAuth2ClientCredentialsAuthConfig,
} from './auth';

const CLIENT_SECRET = 'super-secret-oauth-client-secret';

const baseConfig: OAuth2ClientCredentialsAuthConfig = {
  type: 'oauth2-client-credentials',
  tokenUrl: 'https://idp.example.com/oauth2/token',
  clientId: 'ai-chat-client',
  clientSecret: CLIENT_SECRET,
  scope: 'llm.invoke',
  audience: 'https://llm.example.com',
  refreshSkewSeconds: 60,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeConfig(
  data: ConstructorParameters<typeof ConfigReader>[0],
): ConfigReader {
  return new ConfigReader(data);
}

describe('OAuth2ClientCredentialsTokenProvider', () => {
  it('caches tokens, sends scope/audience, and refreshes proactively before expiry', async () => {
    let now = 1_700_000_000_000;
    const bodies: URLSearchParams[] = [];
    let seq = 0;

    const provider = new OAuth2ClientCredentialsTokenProvider(baseConfig, {
      now: () => now,
      fetchImpl: async (_url, init) => {
        bodies.push(new URLSearchParams(String(init?.body ?? '')));
        seq += 1;
        return jsonResponse({ access_token: `tok-${seq}`, expires_in: 300 });
      },
    });

    expect(await provider.getToken()).toBe('tok-1');
    expect(bodies).toHaveLength(1);
    expect(bodies[0].get('grant_type')).toBe('client_credentials');
    expect(bodies[0].get('client_id')).toBe('ai-chat-client');
    expect(bodies[0].get('client_secret')).toBe(CLIENT_SECRET);
    expect(bodies[0].get('scope')).toBe('llm.invoke');
    expect(bodies[0].get('audience')).toBe('https://llm.example.com');

    // Hit cache just before 300 - 60 = 240 s.
    now += 239_000;
    expect(await provider.getToken()).toBe('tok-1');
    expect(bodies).toHaveLength(1);

    // Proactive refresh at 240 s.
    now += 1_000;
    expect(await provider.getToken()).toBe('tok-2');
    expect(bodies).toHaveLength(2);
  });

  it('clamps skew to half the TTL for short-lived tokens', async () => {
    let now = 1_700_000_000_000;
    let calls = 0;

    const provider = new OAuth2ClientCredentialsTokenProvider(
      { ...baseConfig, refreshSkewSeconds: 60 },
      {
        now: () => now,
        fetchImpl: async () => {
          calls += 1;
          return jsonResponse({
            access_token: `short-${calls}`,
            expires_in: 20,
          });
        },
      },
    );

    // TTL 20s with 60s skew -> clamped to 10s.
    expect(await provider.getToken()).toBe('short-1');
    now += 9_000;
    expect(await provider.getToken()).toBe('short-1');
    expect(calls).toBe(1);

    now += 1_000;
    expect(await provider.getToken()).toBe('short-2');
    expect(calls).toBe(2);
  });

  it('deduplicates concurrent token requests (single-flight)', async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });

    const provider = new OAuth2ClientCredentialsTokenProvider(baseConfig, {
      fetchImpl: async () => {
        calls += 1;
        await gate;
        return jsonResponse({ access_token: 'shared-token', expires_in: 300 });
      },
    });

    const promises = [
      provider.getToken(),
      provider.getToken(),
      provider.getToken(),
    ];
    expect(calls).toBe(1);
    release();
    expect(await Promise.all(promises)).toEqual([
      'shared-token',
      'shared-token',
      'shared-token',
    ]);
    expect(calls).toBe(1);
  });

  it('never leaks clientSecret or accessToken in error messages', async () => {
    const leakedAccess = 'eyJ.fake.secret-access-token';

    const p1 = new OAuth2ClientCredentialsTokenProvider(baseConfig, {
      fetchImpl: async () =>
        jsonResponse(
          {
            error: 'invalid_client',
            error_description: `secret=${CLIENT_SECRET} token=${leakedAccess}`,
          },
          401,
        ),
    });

    const err1 = await p1.getToken().catch(err => err);
    expect(err1).toBeInstanceOf(Error);
    expect(String(err1)).toMatch(/HTTP 401: invalid_client/);
    expect(String(err1)).not.toContain(CLIENT_SECRET);
    expect(String(err1)).not.toContain(leakedAccess);

    const p2 = new OAuth2ClientCredentialsTokenProvider(baseConfig, {
      fetchImpl: async () => {
        throw new Error(`network fail with ${CLIENT_SECRET}`);
      },
    });
    const err2 = await p2.getToken().catch(err => err);
    expect(err2).toBeInstanceOf(Error);
    expect(String(err2)).not.toContain(CLIENT_SECRET);
  });
});

describe('createOAuth2ClientCredentialsFetch', () => {
  it('injects Bearer token, strips SDK API key headers unconditionally, and retries once on HTTP 401', async () => {
    let tokenSeq = 0;
    let upstreamCalls = 0;
    const seenHeaders: Array<{
      auth: string | null;
      apiKey: string | null;
      xApiKey: string | null;
      xGoogApiKey: string | null;
      custom: string | null;
    }> = [];

    const authFetch = createOAuth2ClientCredentialsFetch(baseConfig, {
      fetchImpl: (async (url: string | URL, init?: RequestInit) => {
        if (String(url) === baseConfig.tokenUrl) {
          tokenSeq += 1;
          return jsonResponse({
            access_token: `tok-${tokenSeq}`,
            expires_in: 300,
          });
        }
        upstreamCalls += 1;
        const headers = new Headers(init?.headers);
        seenHeaders.push({
          auth: headers.get('authorization'),
          apiKey: headers.get('api-key'),
          xApiKey: headers.get('x-api-key'),
          xGoogApiKey: headers.get('x-goog-api-key'),
          custom: headers.get('x-trace-id'),
        });
        if (upstreamCalls === 1) {
          return jsonResponse({ error: 'unauthorized' }, 401);
        }
        return jsonResponse({ ok: true }, 200);
      }) as typeof fetch,
    });

    const res = await authFetch('https://llm.example.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer placeholder-from-sdk',
        'api-key': 'any-azure-placeholder',
        'x-api-key': 'any-anthropic-placeholder',
        'x-goog-api-key': 'any-google-placeholder',
        'x-trace-id': 'trace-123',
      },
      body: JSON.stringify({ model: 'm' }),
    });

    expect(res.status).toBe(200);
    expect(tokenSeq).toBe(2);
    expect(upstreamCalls).toBe(2);
    expect(seenHeaders).toEqual([
      {
        auth: 'Bearer tok-1',
        apiKey: null,
        xApiKey: null,
        xGoogApiKey: null,
        custom: 'trace-123',
      },
      {
        auth: 'Bearer tok-2',
        apiKey: null,
        xApiKey: null,
        xGoogApiKey: null,
        custom: 'trace-123',
      },
    ]);
  });

  it('retries at most once on persistent 401', async () => {
    let tokenSeq = 0;
    let upstreamCalls = 0;

    const authFetch = createOAuth2ClientCredentialsFetch(baseConfig, {
      fetchImpl: (async (url: string | URL) => {
        if (String(url) === baseConfig.tokenUrl) {
          tokenSeq += 1;
          return jsonResponse({
            access_token: `tok-${tokenSeq}`,
            expires_in: 300,
          });
        }
        upstreamCalls += 1;
        return jsonResponse({ error: 'unauthorized' }, 401);
      }) as typeof fetch,
    });

    const res = await authFetch('https://llm.example.com/v1/embeddings', {
      method: 'POST',
      body: '{}',
    });
    expect(res.status).toBe(401);
    expect(tokenSeq).toBe(2);
    expect(upstreamCalls).toBe(2);
  });
});

describe('readProviderAuthConfig', () => {
  it('parses valid oauth2-client-credentials config and rejects apiKey + auth conflicts without leaking secrets', () => {
    const parsed = readProviderAuthConfig(
      makeConfig({
        auth: {
          type: 'oauth2-client-credentials',
          tokenUrl: 'https://idp.example.com/token',
          clientId: 'cid',
          clientSecret: CLIENT_SECRET,
          scope: 's1',
          audience: 'a1',
          refreshSkewSeconds: 30,
        },
      }),
      'aiChat.llm',
    );
    expect(parsed).toEqual({
      type: 'oauth2-client-credentials',
      tokenUrl: 'https://idp.example.com/token',
      clientId: 'cid',
      clientSecret: CLIENT_SECRET,
      scope: 's1',
      audience: 'a1',
      refreshSkewSeconds: 30,
    });

    // Rejects setting both apiKey and auth without echoing either value.
    const staticKey = 'sk-static-secret-key';
    let caught: unknown;
    try {
      readProviderAuthConfig(
        makeConfig({
          auth: {
            type: 'oauth2-client-credentials',
            tokenUrl: 'https://idp.example.com/token',
            clientId: 'cid',
            clientSecret: CLIENT_SECRET,
          },
        }),
        'aiChat.llm',
        staticKey,
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(String(caught)).toMatch(/cannot set both apiKey and auth/);
    expect(String(caught)).not.toContain(staticKey);
    expect(String(caught)).not.toContain(CLIENT_SECRET);
  });
});
