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

import type { DelegationOfflineAuthConfig } from '../../domain';
import { DefaultDelegationOfflineAuthAdapter } from './OfflineOAuthAdapter';

const offlineAuth = {
  tokenUrl: 'https://kc.test/realms/demo/protocol/openid-connect/token',
  clientId: 'orchestrator',
  clientSecret: 'orch-secret',
  redirectUri: 'http://localhost/callback',
  timeoutMs: 5000,
} as DelegationOfflineAuthConfig;

function jwt(claims: Record<string, unknown>): string {
  const part = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${part({ alg: 'none' })}.${part(claims)}.sig`;
}

function setup(refreshToken: string, scope?: string) {
  const urls: string[] = [];
  const warnings: string[] = [];
  const fetchImpl: typeof fetch = async input => {
    urls.push(String(input));
    return new Response(
      JSON.stringify({ refresh_token: refreshToken, scope }),
      { status: 200 },
    );
  };
  const adapter = new DefaultDelegationOfflineAuthAdapter(
    {
      info() {},
      warn: message => warnings.push(message),
      error() {},
    },
    fetchImpl,
  );
  return { adapter, urls, warnings };
}

describe('DefaultDelegationOfflineAuthAdapter refresh token typ', () => {
  const exchange = (adapter: DefaultDelegationOfflineAuthAdapter) =>
    adapter.exchangeAuthorizationCode({
      offlineAuth,
      code: 'code',
      codeVerifier: 'verifier',
    });

  it('issues and revokes an offline token without a warning', async () => {
    const token = jwt({ typ: 'Offline' });
    const { adapter, urls, warnings } = setup(token);

    await expect(exchange(adapter)).resolves.toEqual({ refreshToken: token });
    await adapter.revokeRefreshToken({ offlineAuth, refreshToken: token });

    expect(urls[1]).toBe(
      'https://kc.test/realms/demo/protocol/openid-connect/revoke',
    );
    expect(warnings).toEqual([]);
  });

  it.each([
    ['typ Refresh', jwt({ typ: 'Refresh' }), 'Refresh'],
    ['no typ', jwt({}), 'unknown'],
    ['an opaque token', 'opaque-refresh-token', 'unknown'],
    ['a payload that is not JSON', 'aaa.bbb.ccc', 'unknown'],
    ['two parts', jwt({ typ: 'Offline' }).replace(/\.sig$/, ''), 'unknown'],
  ])(
    'issues a token with %s with a warning and does not revoke it',
    async (_name, token, typ) => {
      const { adapter, urls, warnings } = setup(token);

      await expect(exchange(adapter)).resolves.toEqual({
        refreshToken: token,
        degradedReason:
          typ === 'Refresh' ? 'online_refresh_typ' : 'unknown_typ',
      });
      await adapter.revokeRefreshToken({ offlineAuth, refreshToken: token });

      expect(urls).toEqual([offlineAuth.tokenUrl]);
      expect(warnings).toHaveLength(2);
      for (const warning of warnings) {
        expect(warning).toContain(`'${typ}'`);
        expect(warning).not.toContain(token);
      }
    },
  );

  it.each([
    ['no typ', jwt({})],
    ['an opaque token', 'opaque-refresh-token'],
  ])('revokes %s when revokeOpaqueTokens is set', async (_name, token) => {
    const { adapter, urls, warnings } = setup(token, 'openid offline_access');
    const config = { ...offlineAuth, revokeOpaqueTokens: true };

    await expect(
      adapter.exchangeAuthorizationCode({
        offlineAuth: config,
        code: 'code',
        codeVerifier: 'verifier',
      }),
    ).resolves.toEqual({ refreshToken: token });
    await adapter.revokeRefreshToken({
      offlineAuth: config,
      refreshToken: token,
    });

    expect(urls).toHaveLength(2);
    expect(warnings).toEqual([]);
  });

  it.each(['Refresh', 'Bearer'])(
    'never revokes typ %s, also when revokeOpaqueTokens is set',
    async typ => {
      const token = jwt({ typ });
      const { adapter, urls } = setup(token);

      await adapter.revokeRefreshToken({
        offlineAuth: { ...offlineAuth, revokeOpaqueTokens: true },
        refreshToken: token,
      });

      expect(urls).toEqual([]);
    },
  );

  it.each([
    ['typ Offline', jwt({ typ: 'Offline' }), 'missing_offline_scope'],
    ['an opaque token', 'opaque-refresh-token', 'missing_offline_scope'],
    ['typ Refresh', jwt({ typ: 'Refresh' }), 'online_refresh_typ'],
  ])(
    'reports %s with a scope without offline_access',
    async (_name, token, degradedReason) => {
      const { adapter, warnings } = setup(token, 'openid profile');

      await expect(exchange(adapter)).resolves.toEqual({
        refreshToken: token,
        degradedReason,
      });
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).not.toContain(token);
    },
  );
});
