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

import { createDecipheriv } from 'node:crypto';
import { verifyAsyncTaskGrant } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { DELIVER_DELEGATION_RESULT_ACTION_ID } from '../application/delegation/startDelegation';
import {
  DelegationIdpTokenRequired,
  DelegationOAuthStateInvalid,
  DelegationOfflineTokenRequired,
} from '../domain';
import {
  createHarness,
  ENCRYPTION_KEY,
  GRANT_SECRET,
  makeJwtPayload,
  makeOfflineRefreshToken,
  NOW_ISO,
  owner,
} from './__testUtils__/delegation';

describe('Temporal delegation service & action', () => {
  it('runs OAuth2 PKCE authorize -> callback, seals only refreshToken into JWE without persisting plaintext, and uses read-only scopes for read-only plans', async () => {
    const tokenCalls: Array<{ url: string; body: string }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      tokenCalls.push({ url: String(input), body: String(init?.body ?? '') });
      return new Response(
        JSON.stringify({
          access_token: makeJwtPayload({ preferred_username: 'alice' }),
          refresh_token: 'offline-refresh-secret-token-xyz',
          id_token: makeJwtPayload({ preferred_username: 'alice' }),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const h = await createHarness({
      offlineAuthEnabled: true,
      fetchImpl: fakeFetch,
    });
    try {
      const proposed = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(proposed.mode).toBe('awaiting_confirm');
      if (proposed.mode !== 'awaiting_confirm' || !proposed.draft) {
        throw new Error('expected draft');
      }

      const auth = await h.service.beginOfflineAuth({
        sessionId: h.session.id,
        draftId: proposed.draft.id,
        principal: owner,
        redirectAfter: `/ai-chat/${h.session.id}`,
      });
      const authUrl = new URL(auth.authorizationUrl);
      const scopes = authUrl.searchParams.get('scope')?.split(' ') ?? [];
      expect(scopes).toEqual([
        'openid',
        'offline_access',
        'backstage-actions:read',
        'backstage-actions:deliver',
      ]);
      expect(scopes).not.toContain('backstage-actions:write');
      expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');

      const completed = await h.service.completeOfflineAuthCallback({
        state: auth.state,
        code: 'kc-auth-code-1',
      });
      expect(completed.redirectUrl).toBe(
        `http://localhost:3000/ai-chat/${h.session.id}?delegationAuth=ok`,
      );
      expect(h.wf.started).toHaveLength(1);
      expect(tokenCalls).toHaveLength(1);
      expect(tokenCalls[0].body).toContain('code=kc-auth-code-1');
      expect(tokenCalls[0].body).toContain('code_verifier=');

      const startedCall = h.wf.started[0];
      expect(startedCall.input.workspaceKey).toMatch(
        /^[a-z0-9][a-z0-9-]{0,62}$/,
      );
      expect(startedCall.input.resultDelivery).toEqual({
        pluginId: 'ai-chat',
        actionId: DELIVER_DELEGATION_RESULT_ACTION_ID,
        conversationId: h.session.id,
      });
      expect(startedCall.input.limits.maxTokens).toBe(10_000);
      expect(startedCall.input.limits.denyEntities).toEqual([
        'component:default/prod-*',
      ]);

      // Verify sealed JWE ticket decrypts to ONLY { refreshToken } and matches header claims.
      const ticket = startedCall.input.delegation?.ticket;
      expect(typeof ticket).toBe('string');
      const [
        encodedHeader,
        encryptedKey,
        encodedIv,
        encodedCipher,
        encodedTag,
      ] = ticket!.split('.');
      expect(encryptedKey).toBe('');
      const header = JSON.parse(
        Buffer.from(encodedHeader, 'base64url').toString('utf8'),
      ) as Record<string, unknown>;
      const decipher = createDecipheriv(
        'aes-256-gcm',
        ENCRYPTION_KEY,
        Buffer.from(encodedIv, 'base64url'),
      );
      decipher.setAAD(Buffer.from(encodedHeader, 'ascii'));
      decipher.setAuthTag(Buffer.from(encodedTag, 'base64url'));
      const plaintext = Buffer.concat([
        decipher.update(Buffer.from(encodedCipher, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
      const openedPayload = JSON.parse(plaintext) as Record<string, unknown>;
      expect(header).toMatchObject({
        alg: 'dir',
        enc: 'A256GCM',
        workflowId: startedCall.workflowId,
        requestedBy: owner.userRef,
        trigger: 'user',
      });
      expect(openedPayload).toEqual({
        refreshToken: 'offline-refresh-secret-token-xyz',
      });

      // Verify signed human-identity grant.
      const grant = startedCall.input.delegation!.grant!;
      const verified = await verifyAsyncTaskGrant({
        token: grant,
        secret: GRANT_SECRET,
        now: new Date(NOW_ISO),
        binding: {
          audience: 'code-agent-worker',
          action: 'temporal:start-workflow',
          taskId: startedCall.workflowId,
          requestedBy: owner.userRef,
        },
      });
      expect(verified.ok).toBe(true);

      // Plaintext offline refresh token must never exist in any DB table.
      const allDrafts = JSON.stringify(await h.db('delegation_drafts'));
      const allStates = JSON.stringify(await h.db('delegation_oauth_states'));
      const allRecords = JSON.stringify(await h.db('delegation_records'));
      expect(allDrafts + allStates + allRecords).not.toContain(
        'offline-refresh-secret-token-xyz',
      );
      expect(await h.db('delegation_oauth_states')).toHaveLength(0);

      // Replaying the consumed single-use state fails.
      await expect(
        h.service.completeOfflineAuthCallback({
          state: auth.state,
          code: 'kc-auth-code-1',
        }),
      ).rejects.toThrow(DelegationOAuthStateInvalid);
    } finally {
      await h.db.destroy();
    }
  });

  it('adds backstage-actions:write scope when the drafted plan has write steps or directWriteTools', async () => {
    const h = await createHarness({
      offlineAuthEnabled: true,
      planObj: {
        goal: 'Implement fix',
        steps: [
          {
            title: 'Patch repo',
            dod: 'Tests pass',
            kind: 'agent',
            role: 'coder',
            requiresApproval: true,
          },
        ],
        allowedTools: ['catalog:get-entity'],
        directWriteTools: [],
      },
    });
    try {
      const proposed = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      if (proposed.mode !== 'awaiting_confirm' || !proposed.draft) {
        throw new Error('expected draft');
      }
      const auth = await h.service.beginOfflineAuth({
        sessionId: h.session.id,
        draftId: proposed.draft.id,
        principal: owner,
      });
      const scopes =
        new URL(auth.authorizationUrl).searchParams.get('scope')?.split(' ') ??
        [];
      expect(scopes).toContain('backstage-actions:write');
    } finally {
      await h.db.destroy();
    }
  });

  it('returns PKCE authorizationUrl on 5-condition auto-approve without starting immediately, hides draft card, and blocks when circuit breaker tripped', async () => {
    const h = await createHarness({
      offlineAuthEnabled: true,
      canAutoApprove: true,
      sessionAutoApprove: true,
    });
    try {
      // First call: all 5 conditions hold -> returns authorizationUrl without starting or creating a visible confirmation card.
      const first = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(first.mode).toBe('auto_approved');
      expect(first.draft).toBeUndefined();
      expect(first.delegation).toBeUndefined();
      expect(first.authorizationUrl).toBeTruthy();
      expect(h.wf.started).toHaveLength(0);
      expect(
        await h.service.listDrafts({
          sessionId: h.session.id,
          principal: owner,
        }),
      ).toHaveLength(0);

      const firstState = new URL(first.authorizationUrl!).searchParams.get(
        'state',
      )!;
      const started = await h.service.completeOfflineAuthCallback({
        state: firstState,
        code: 'kc-auto-code-1',
      });
      expect(started.workflowId).toBeTruthy();
      expect(h.wf.started).toHaveLength(1);
      expect(h.wf.started[0].input.delegation?.ticket).toBeTruthy();

      const saved = await h.store.getRecord(started.delegationId!);
      expect(saved?.approvalMode).toBe('auto_approved');

      // Simulate Temporal reporting circuitBreakerTripped on that workflow.
      const wfId = h.wf.started[0].workflowId;
      h.wf.statuses.set(wfId, {
        ...h.wf.statuses.get(wfId)!,
        circuitBreakerTripped: true,
        circuitBreakerTrippedAt: Date.parse(NOW_ISO),
      });

      // Second call: condition #5 reads Temporal status and skips auto-approve.
      const second = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(second).toMatchObject({
        mode: 'awaiting_confirm',
        autoApproveSkippedReasons: expect.arrayContaining([
          'circuit_breaker_cooldown_active',
        ]),
      });
    } finally {
      await h.db.destroy();
    }
  });

  it('rejects confirmDraft without offline OAuth and rejects OAuth callback with missing, malformed, claimless, or mismatched owner tokens', async () => {
    const h = await createHarness({ offlineAuthEnabled: true });
    try {
      const proposed = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      if (proposed.mode !== 'awaiting_confirm' || !proposed.draft) {
        throw new Error('expected draft');
      }
      await expect(
        h.service.confirmDraft({
          sessionId: h.session.id,
          draftId: proposed.draft.id,
          principal: owner,
        }),
      ).rejects.toThrow(DelegationIdpTokenRequired);
    } finally {
      await h.db.destroy();
    }

    const badPayloads: Array<Record<string, unknown>> = [
      { refresh_token: 'rt-1' }, // missing id_token and access_token
      { refresh_token: 'rt-1', id_token: 'not-a-jwt' },
      { refresh_token: 'rt-1', id_token: makeJwtPayload({}) }, // missing sub and preferred_username
      {
        refresh_token: 'rt-1',
        id_token: makeJwtPayload({ preferred_username: 'bob' }),
      }, // mismatched owner
    ];
    for (const payload of badPayloads) {
      const badHarness = await createHarness({
        offlineAuthEnabled: true,
        fetchImpl: async () =>
          new Response(JSON.stringify(payload), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      });
      try {
        const proposed = await badHarness.service.proposePlan({
          sessionId: badHarness.session.id,
          principal: owner,
        });
        if (proposed.mode !== 'awaiting_confirm' || !proposed.draft) {
          throw new Error('expected draft');
        }
        const auth = await badHarness.service.beginOfflineAuth({
          sessionId: badHarness.session.id,
          draftId: proposed.draft.id,
          principal: owner,
        });
        await expect(
          badHarness.service.completeOfflineAuthCallback({
            state: auth.state,
            code: 'code-bad',
          }),
        ).rejects.toThrow(DelegationOAuthStateInvalid);
        expect(badHarness.wf.started).toHaveLength(0);
      } finally {
        await badHarness.db.destroy();
      }
    }
  });

  it('revokes newly exchanged offline refresh tokens when callback owner check, draft claim, or workflow start fails', async () => {
    const revokeCalls: Array<{ url: string; body: string }> = [];
    let tokenOwner = 'bob';
    let refreshSeq = 0;
    let revokeStatus = 200;

    const fetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/revoke')) {
        revokeCalls.push({ url, body: String(init?.body ?? '') });
        return new Response('', { status: revokeStatus });
      }
      refreshSeq += 1;
      return new Response(
        JSON.stringify({
          access_token: makeJwtPayload({ preferred_username: tokenOwner }),
          refresh_token: makeOfflineRefreshToken(`${refreshSeq}`),
          id_token: makeJwtPayload({ preferred_username: tokenOwner }),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const h = await createHarness({
      offlineAuthEnabled: true,
      fetchImpl,
    });
    try {
      // 1. Owner mismatch -> revokes token and throws DelegationOAuthStateInvalid.
      const proposed1 = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      const auth1 = await h.service.beginOfflineAuth({
        sessionId: h.session.id,
        draftId: proposed1.draft!.id,
        principal: owner,
      });
      await expect(
        h.service.completeOfflineAuthCallback({
          state: auth1.state,
          code: 'code-mismatch',
        }),
      ).rejects.toThrow(DelegationOAuthStateInvalid);
      expect(revokeCalls).toHaveLength(1);
      expect(revokeCalls[0].url).toBe(
        'https://kc.test/realms/demo/protocol/openid-connect/revoke',
      );
      expect(revokeCalls[0].body).toContain(
        `token=${makeOfflineRefreshToken('1')}`,
      );
      expect(revokeCalls[0].body).toContain('token_type_hint=refresh_token');

      // 2. Draft already rejected (claim conflict) -> revokes token and throws conflict.
      tokenOwner = 'alice';
      const auth2 = await h.service.beginOfflineAuth({
        sessionId: h.session.id,
        draftId: proposed1.draft!.id,
        principal: owner,
      });
      await h.service.rejectDraft({
        sessionId: h.session.id,
        draftId: proposed1.draft!.id,
        principal: owner,
      });
      await expect(
        h.service.completeOfflineAuthCallback({
          state: auth2.state,
          code: 'code-conflict',
        }),
      ).rejects.toThrow(/no longer awaiting confirmation/i);
      expect(revokeCalls).toHaveLength(2);
      expect(revokeCalls[1].body).toContain(
        `token=${makeOfflineRefreshToken('2')}`,
      );

      // 3. Workflow start fails (even when revoke returns 500) -> revokes, reverts draft, preserves original error.
      const proposed3 = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      const auth3 = await h.service.beginOfflineAuth({
        sessionId: h.session.id,
        draftId: proposed3.draft!.id,
        principal: owner,
      });
      const originalStart = h.wf.client.startDelegation;
      h.wf.client.startDelegation = async () => {
        throw new Error('Temporal cluster unavailable');
      };
      revokeStatus = 500;
      await expect(
        h.service.completeOfflineAuthCallback({
          state: auth3.state,
          code: 'code-start-fail',
        }),
      ).rejects.toThrow(/Temporal cluster unavailable/);
      expect(revokeCalls).toHaveLength(3);
      expect(revokeCalls[2].body).toContain(
        `token=${makeOfflineRefreshToken('3')}`,
      );
      const revertedDraft = await h.store.getDraft(proposed3.draft!.id);
      expect(revertedDraft?.status).toBe('awaiting_confirm');

      // 4. Successful callback does not revoke the token.
      h.wf.client.startDelegation = originalStart;
      revokeStatus = 200;
      const auth4 = await h.service.beginOfflineAuth({
        sessionId: h.session.id,
        draftId: proposed3.draft!.id,
        principal: owner,
      });
      const ok = await h.service.completeOfflineAuthCallback({
        state: auth4.state,
        code: 'code-ok',
      });
      expect(ok.delegationId).toBeDefined();
      expect(revokeCalls).toHaveLength(3);
    } finally {
      await h.db.destroy();
    }
  });

  it.each([
    ['typ Refresh', makeJwtPayload({ typ: 'Refresh' }), 'Refresh'],
    ['no typ', makeJwtPayload({ jti: 'x' }), 'unknown'],
    ['an opaque token', 'opaque-refresh-token', 'unknown'],
  ])(
    'does not revoke an unused refresh token with %s and warns without the token',
    async (_name, refreshToken, typ) => {
      const revokeCalls: string[] = [];
      const warnings: string[] = [];
      const fetchImpl: typeof fetch = async (input, init) => {
        if (String(input).endsWith('/revoke')) {
          revokeCalls.push(String(init?.body ?? ''));
          return new Response('', { status: 200 });
        }
        return new Response(
          JSON.stringify({
            access_token: makeJwtPayload({ preferred_username: 'bob' }),
            refresh_token: refreshToken,
            id_token: makeJwtPayload({ preferred_username: 'bob' }),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      };
      const h = await createHarness({
        offlineAuthEnabled: true,
        fetchImpl,
        logger: {
          info() {},
          warn: message => warnings.push(String(message)),
          error() {},
        },
      });
      try {
        const proposed = await h.service.proposePlan({
          sessionId: h.session.id,
          principal: owner,
        });
        const auth = await h.service.beginOfflineAuth({
          sessionId: h.session.id,
          draftId: proposed.draft!.id,
          principal: owner,
        });
        await expect(
          h.service.completeOfflineAuthCallback({
            state: auth.state,
            code: 'code-mismatch',
          }),
        ).rejects.toThrow(DelegationOAuthStateInvalid);
        expect(revokeCalls).toHaveLength(0);
        expect(warnings).toEqual(
          expect.arrayContaining([
            expect.stringContaining(
              `sign-in returned a refresh token with typ '${typ}'`,
            ),
            `OAuth token revocation skipped: refresh token typ is '${typ}', not 'Offline'`,
          ]),
        );
        expect(warnings.join('\n')).not.toContain(refreshToken);
      } finally {
        await h.db.destroy();
      }
    },
  );

  it.each([
    {
      name: 'an online refresh token',
      refreshToken: makeJwtPayload({ typ: 'Refresh' }),
      scope: 'openid offline_access',
      revokeOpaqueTokens: true,
      reason: 'online_refresh_typ',
      revoked: 0,
    },
    {
      name: 'a scope without offline_access',
      refreshToken: makeJwtPayload({ typ: 'Offline' }),
      scope: 'openid profile',
      revokeOpaqueTokens: false,
      reason: 'missing_offline_scope',
      revoked: 1,
    },
    {
      name: 'an opaque token',
      refreshToken: 'opaque-refresh-token',
      scope: 'openid offline_access',
      revokeOpaqueTokens: false,
      reason: 'unknown_typ',
      revoked: 0,
    },
  ])(
    'refuses to start with $name when requireOfflineToken is set',
    async ({ refreshToken, scope, revokeOpaqueTokens, reason, revoked }) => {
      const revokeCalls: string[] = [];
      const reasons: string[] = [];
      const fetchImpl: typeof fetch = async (input, init) => {
        if (String(input).endsWith('/revoke')) {
          revokeCalls.push(String(init?.body ?? ''));
          return new Response('', { status: 200 });
        }
        return new Response(
          JSON.stringify({
            access_token: makeJwtPayload({ preferred_username: 'alice' }),
            refresh_token: refreshToken,
            id_token: makeJwtPayload({ preferred_username: 'alice' }),
            scope,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      };
      const h = await createHarness({
        offlineAuthEnabled: true,
        requireOfflineToken: true,
        revokeOpaqueTokens,
        telemetry: { offlineAuthDegraded: value => reasons.push(value) },
        fetchImpl,
      });
      try {
        const proposed = await h.service.proposePlan({
          sessionId: h.session.id,
          principal: owner,
        });
        const auth = await h.service.beginOfflineAuth({
          sessionId: h.session.id,
          draftId: proposed.draft!.id,
          principal: owner,
        });
        await expect(
          h.service.completeOfflineAuthCallback({
            state: auth.state,
            code: 'code-strict',
          }),
        ).rejects.toThrow(DelegationOfflineTokenRequired);
        expect(reasons).toEqual([reason]);
        expect(revokeCalls).toHaveLength(revoked);
        expect(h.wf.started).toHaveLength(0);
      } finally {
        await h.db.destroy();
      }
    },
  );

  it('starts with an opaque token by default and counts the degraded sign-in', async () => {
    const reasons: string[] = [];
    const h = await createHarness({
      offlineAuthEnabled: true,
      telemetry: { offlineAuthDegraded: value => reasons.push(value) },
    });
    try {
      const proposed = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      const auth = await h.service.beginOfflineAuth({
        sessionId: h.session.id,
        draftId: proposed.draft!.id,
        principal: owner,
      });
      await expect(
        h.service.completeOfflineAuthCallback({
          state: auth.state,
          code: 'code-default',
        }),
      ).resolves.toEqual(expect.objectContaining({ sessionId: h.session.id }));
      expect(reasons).toEqual(['unknown_typ']);
    } finally {
      await h.db.destroy();
    }
  });
});
