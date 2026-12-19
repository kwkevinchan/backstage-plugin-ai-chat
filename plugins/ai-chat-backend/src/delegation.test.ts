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

import {
  coreServices,
  createServiceFactory,
  resolvePackagePath,
} from '@backstage/backend-plugin-api';
import { actionsServiceRef } from '@backstage/backend-plugin-api/alpha';
import {
  mockCredentials,
  mockServices,
  startTestBackend,
} from '@backstage/backend-test-utils';
import { createDb, FakeActions } from './__testUtils__';
import {
  DelegationJweCrypto,
  KeycloakBearerBackstageClient,
  KeycloakDelegationTokenClient,
} from './adapters/delegation';
import {
  KnexAttachmentStore,
  KnexDelegationRepository,
  KnexSessionRepository,
} from './adapters/persistence';
import {
  DelegatedIdentityResolver,
  DelegationGrantService,
  RenewDelegations,
} from './application';
import type {
  AuditEvent,
  AuditLog,
  DelegationExpiredNotice,
  DelegationNotifier,
} from './application/ports';
import { aiChatPlugin } from './plugin';

function fakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256' })).toString(
    'base64url',
  );
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.sig`;
}

describe('Delegated-run grants, sub-delegation, renewal, identity cache, and ref-counted revocation', () => {
  const migrationConfig = {
    directory: resolvePackagePath(
      '@kwkevinchan/backstage-plugin-ai-chat-backend',
      'migrations',
    ),
  };

  async function setup(options?: {
    subDelegationClient?: {
      clientId: string;
      clientSecret: string;
      audience: string;
    };
    subDelegationScopes?: string[];
    maxDepth?: number;
    backstageTokenBufferSeconds?: number;
    batchSize?: number;
    omitSid?: boolean;
    bsUserEntityRef?: string;
    omitBsUserEntityRef?: boolean;
    onBsFetch?: () => Promise<void> | void;
    onRefresh?: (params: Record<string, string>) => Response | undefined;
  }) {
    const db = await createDb();
    await db.migrate.latest(migrationConfig);

    let nowMs = Date.parse('2026-06-01T00:00:00.000Z');
    const clock = {
      now: () => new Date(nowMs),
      advanceSeconds: (sec: number) => {
        nowMs += sec * 1000;
      },
    };
    let seq = 0;
    const ids = { next: () => `id-${++seq}` };

    const logCalls: unknown[] = [];
    const logger = {
      debug: jest.fn((...args: unknown[]) => logCalls.push(args)),
      info: jest.fn((...args: unknown[]) => logCalls.push(args)),
      warn: jest.fn((...args: unknown[]) => logCalls.push(args)),
      error: jest.fn((...args: unknown[]) => logCalls.push(args)),
    };

    const auditEvents: AuditEvent[] = [];
    const audit: AuditLog = {
      begin: async event => {
        auditEvents.push(event);
        return { success: async () => {}, fail: async () => {} };
      },
    };

    const notices: DelegationExpiredNotice[] = [];
    const notifier: DelegationNotifier = {
      notifyDelegationExpired: async notice => {
        notices.push(notice);
        return true;
      },
    };

    const invalidatedEvents: Array<{
      chainId: string;
      delegationIds: string[];
      reason: string;
    }> = [];

    const sessions = new KnexSessionRepository(
      db,
      clock,
      ids,
      logger,
      new KnexAttachmentStore(db, clock, ids),
    );
    const session = await sessions.create({
      ownerRef: 'user:default/alice',
      agentId: 'default',
      title: 'Nightly audit',
    });

    const repo = new KnexDelegationRepository(db);
    const crypto = new DelegationJweCrypto(Buffer.alloc(32, 0x42));

    const tokenUrl =
      'https://kc.example.com/realms/demo/protocol/openid-connect/token';
    const revocationUrl =
      'https://kc.example.com/realms/demo/protocol/openid-connect/revoke';

    let kcCounter = 0;
    let kcAccessLifetimeSeconds = 300;
    let bsAccessLifetimeSeconds = 3600;
    let refreshFailureMode:
      | undefined
      | 'invalid_grant'
      | 'http_401'
      | 'invalid_client';
    const revokedTokens: string[] = [];
    const exchangeRequests: Array<Record<string, string>> = [];
    const refreshRequests: Array<Record<string, string>> = [];
    let bsRefreshCount = 0;

    const buildAccessToken = (expSec: number, counter: number) =>
      options?.omitSid
        ? fakeJwt({ exp: expSec, jti: `kc-at-${counter}` })
        : fakeJwt({
            sid: 'sso-sid-1',
            exp: expSec,
            jti: `kc-at-${counter}`,
          });

    const fakeKcFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const params = Object.fromEntries(
        new URLSearchParams(String(init?.body ?? '')).entries(),
      );
      if (url === revocationUrl) {
        revokedTokens.push(params.token);
        return new Response('', { status: 200 });
      }
      if (params.grant_type === 'refresh_token') {
        refreshRequests.push(params);
        const customRefresh = options?.onRefresh?.(params);
        if (customRefresh) {
          return customRefresh;
        }
        if (refreshFailureMode === 'invalid_grant') {
          refreshFailureMode = undefined;
          return new Response(
            JSON.stringify({
              error: 'invalid_grant',
              error_description: `Refresh rejected for ${params.refresh_token}`,
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (refreshFailureMode === 'http_401') {
          return new Response(
            JSON.stringify({
              error: 'invalid_client',
              error_description: 'Bad client secret',
            }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (refreshFailureMode === 'invalid_client') {
          return new Response(
            JSON.stringify({
              error: 'invalid_client',
              error_description: 'Unknown client',
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        }
        kcCounter += 1;
        const expSec = Math.floor(nowMs / 1000) + kcAccessLifetimeSeconds;
        return new Response(
          JSON.stringify({
            access_token: buildAccessToken(expSec, kcCounter),
            refresh_token: `rt-rotated-${kcCounter}-canary-secret`,
            expires_in: kcAccessLifetimeSeconds,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      exchangeRequests.push(params);
      kcCounter += 1;
      const expSec = Math.floor(nowMs / 1000) + kcAccessLifetimeSeconds;
      return new Response(
        JSON.stringify({
          access_token: buildAccessToken(expSec, kcCounter),
          refresh_token: `rt-issued-${kcCounter}-canary-secret`,
          expires_in: kcAccessLifetimeSeconds,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const fakeBsFetch: typeof fetch = async () => {
      bsRefreshCount += 1;
      await options?.onBsFetch?.();
      const expSec = Math.floor(nowMs / 1000) + bsAccessLifetimeSeconds;
      const userRef = options?.bsUserEntityRef ?? 'user:default/alice';
      return new Response(
        JSON.stringify({
          backstageIdentity: {
            token: fakeJwt({
              sub: userRef,
              exp: expSec,
              jti: `bs-${bsRefreshCount}`,
            }),
            expiresInSeconds: bsAccessLifetimeSeconds,
            ...(options?.omitBsUserEntityRef
              ? {}
              : { identity: { type: 'user', userEntityRef: userRef } }),
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const tokenClient = new KeycloakDelegationTokenClient({
      tokenUrl,
      revocationUrl,
      clientId: 'ai-chat-delegation',
      clientSecret: 'del-secret',
      audience: 'ai-chat-delegation',
      timeoutMs: 5000,
      fetch: fakeKcFetch,
      now: () => clock.now(),
    });
    const backstageTokenClient = new KeycloakBearerBackstageClient({
      discovery: { getBaseUrl: async () => 'http://internal:7007/api/auth' },
      fetch: fakeBsFetch,
      now: () => clock.now(),
    });

    const onChainInvalidated = (evt: {
      chainId: string;
      delegationIds: string[];
      reason: string;
    }) => {
      invalidatedEvents.push(evt);
    };

    const identityResolver = new DelegatedIdentityResolver({
      delegations: repo,
      crypto,
      tokenClient,
      backstageTokenClient,
      audit,
      notifier,
      clock,
      logger,
      renewBeforeIdleSeconds: 900,
      backstageTokenBufferSeconds: options?.backstageTokenBufferSeconds ?? 30,
      notificationLinkPath: '/ai-chat',
      subDelegationClient: options?.subDelegationClient,
      getSessionTitle: async id => (await sessions.get(id))?.title,
      onChainInvalidated,
    });

    const grants = new DelegationGrantService({
      delegations: repo,
      crypto,
      tokenClient,
      identityResolver,
      audit,
      clock,
      ids,
      logger,
      maxDepth: options?.maxDepth ?? 2,
      renewBeforeIdleSeconds: 900,
      subDelegation: {
        client: options?.subDelegationClient,
        scopes: options?.subDelegationScopes ?? [],
      },
      onChainInvalidated,
    });
    identityResolver.setRevokeHelper(
      grants.revokeKeycloakIfUnshared.bind(grants),
    );

    const renew = new RenewDelegations({
      delegations: repo,
      crypto,
      tokenClient,
      identityResolver,
      grants,
      audit,
      notifier,
      clock,
      logger,
      renewBeforeIdleSeconds: 900,
      notificationLinkPath: '/ai-chat',
      ...(options?.batchSize !== undefined && { batchSize: options.batchSize }),
      subDelegationClient: options?.subDelegationClient,
      getSessionTitle: async id => (await sessions.get(id))?.title,
      onChainInvalidated,
    });

    return {
      db,
      clock,
      session,
      repo,
      crypto,
      grants,
      identityResolver,
      renew,
      logger,
      auditEvents,
      notices,
      logCalls,
      invalidatedEvents,
      revokedTokens,
      exchangeRequests,
      refreshRequests,
      getBsRefreshCount: () => bsRefreshCount,
      setLifetimes: (kcSec: number, bsSec: number) => {
        kcAccessLifetimeSeconds = kcSec;
        bsAccessLifetimeSeconds = bsSec;
      },
      failNextRefresh: () => {
        refreshFailureMode = 'invalid_grant';
      },
      setRefreshFailureMode: (
        mode: undefined | 'invalid_grant' | 'http_401' | 'invalid_client',
      ) => {
        refreshFailureMode = mode;
      },
    };
  }

  it('mints encrypted grants, supports sub-delegation up to maxDepth, and leaks no canary secrets', async () => {
    const env = await setup({ subDelegationScopes: ['email'] });
    try {
      const expiresAt = '2026-06-01T02:00:00.000Z';
      const subjectCanary = 'user-idp-subject-canary-token';
      const { chain, delegation: root } = await env.grants.issueGrant({
        rootSessionId: env.session.id,
        ownerRef: env.session.ownerRef,
        subjectToken: subjectCanary,
        useCase: 'subagent',
        approvalMode: 'manual',
        planJson: JSON.stringify({
          steps: [{ id: 'step-1', title: 'Check', dod: 'Done' }],
        }),
        budget: {
          maxTotalTokens: 100_000,
          maxToolCalls: 40,
          maxSteps: 10,
          maxWallClockSeconds: 7200,
        },
        circuitBreakerLimit: 3,
        expiresAt,
      });

      expect(chain.status).toBe('active');
      expect(root.depth).toBe(0);
      expect(root.keycloakSid).toBe('sso-sid-1');

      const rawRow = await env.db('delegations').where('id', root.id).first();
      expect(rawRow.encrypted_refresh_token).toBeTruthy();
      expect(String(rawRow.encrypted_refresh_token)).not.toContain(
        'canary-secret',
      );
      expect(String(rawRow.encrypted_refresh_token)).not.toContain(
        subjectCanary,
      );

      const { delegation: child1 } = await env.grants.issueSubGrant({
        parentDelegationId: root.id,
        planJson: '{"steps":[]}',
        expiresAt: '2026-06-01T01:30:00.000Z',
      });
      expect(child1.depth).toBe(1);
      expect(child1.parentDelegationId).toBe(root.id);
      expect(env.exchangeRequests[1].scope).toBe('email');

      const { delegation: child2 } = await env.grants.issueSubGrant({
        parentDelegationId: child1.id,
        planJson: '{"steps":[]}',
        expiresAt: '2026-06-01T01:00:00.000Z',
      });
      expect(child2.depth).toBe(2);

      await expect(
        env.grants.issueSubGrant({
          parentDelegationId: child2.id,
          planJson: '{"steps":[]}',
          expiresAt: '2026-06-01T01:00:00.000Z',
        }),
      ).rejects.toThrow(/maximum depth/);

      await expect(
        env.grants.issueSubGrant({
          parentDelegationId: root.id,
          planJson: '{"steps":[]}',
          expiresAt: '2026-06-01T03:00:00.000Z',
        }),
      ).rejects.toThrow(/cannot exceed parent/);

      const serializedAudit = JSON.stringify(env.auditEvents);
      expect(serializedAudit).not.toContain('canary-secret');
      expect(serializedAudit).not.toContain(subjectCanary);
      expect(env.auditEvents.map(e => e.eventId)).toEqual([
        'delegation-issue',
        'delegation-sub-issue',
        'delegation-sub-issue',
      ]);
    } finally {
      await env.db.destroy();
    }
  });

  it('bounds Backstage user token cache to min(kcExp, bsExp) - buffer and never exceeds kcExp', async () => {
    const env = await setup({ backstageTokenBufferSeconds: 30 });
    try {
      env.setLifetimes(300, 3600);
      const { delegation } = await env.grants.issueGrant({
        rootSessionId: env.session.id,
        ownerRef: env.session.ownerRef,
        subjectToken: 'idp-access',
        useCase: 'subagent',
        approvalMode: 'auto_approved',
        planJson: '{}',
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 3,
          maxWallClockSeconds: 600,
        },
        circuitBreakerLimit: 3,
        expiresAt: '2026-06-01T02:00:00.000Z',
      });

      const first = await env.identityResolver.getBackstageUserToken(
        delegation.id,
      );
      expect(first.ownerRef).toBe('user:default/alice');
      expect(env.getBsRefreshCount()).toBe(1);
      expect(first.expiresAt.getTime()).toBe(
        Date.parse('2026-06-01T00:04:30.000Z'),
      );

      env.clock.advanceSeconds(200);
      const second = await env.identityResolver.getBackstageUserToken(
        delegation.id,
      );
      expect(second.token).toBe(first.token);
      expect(env.getBsRefreshCount()).toBe(1);

      env.clock.advanceSeconds(71);
      const third = await env.identityResolver.getBackstageUserToken(
        delegation.id,
      );
      expect(third.token).not.toBe(first.token);
      expect(env.getBsRefreshCount()).toBe(2);
    } finally {
      await env.db.destroy();
    }
  });

  it('renews due delegations with rotated tokens and invalidates + notifies + audits on permanent failure', async () => {
    const env = await setup();
    try {
      const { chain, delegation } = await env.grants.issueGrant({
        rootSessionId: env.session.id,
        ownerRef: env.session.ownerRef,
        subjectToken: 'idp-access',
        useCase: 'subagent',
        approvalMode: 'manual',
        planJson: '{}',
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 3,
          maxWallClockSeconds: 7200,
        },
        circuitBreakerLimit: 3,
        expiresAt: '2026-06-01T02:00:00.000Z',
      });

      env.clock.advanceSeconds(901);
      const firstTick = await env.renew.execute();
      expect(firstTick).toEqual({
        checked: 1,
        renewed: 1,
        expired: 0,
        failed: 0,
        skipped: 0,
      });
      const afterRenew = await env.repo.getDelegation(delegation.id);
      expect(afterRenew?.encryptedRefreshToken).toBeTruthy();
      expect(afterRenew?.encryptedRefreshToken).not.toBe(
        delegation.encryptedRefreshToken,
      );

      env.clock.advanceSeconds(901);
      env.failNextRefresh();
      const secondTick = await env.renew.execute();
      expect(secondTick).toEqual({
        checked: 1,
        renewed: 0,
        expired: 0,
        failed: 1,
        skipped: 0,
      });

      const expiredChain = await env.repo.getChain(chain.id);
      const expiredDel = await env.repo.getDelegation(delegation.id);
      expect(expiredChain?.status).toBe('expired');
      expect(expiredChain?.endReason).toBe('renewal_failed');
      expect(expiredDel?.status).toBe('expired');
      expect(expiredDel?.encryptedRefreshToken).toBeUndefined();

      expect(env.invalidatedEvents).toEqual([
        {
          chainId: chain.id,
          rootSessionId: env.session.id,
          ownerRef: 'user:default/alice',
          delegationIds: [delegation.id],
          reason: 'renewal_failed',
        },
      ]);
      expect(env.notices).toEqual([
        {
          ownerRef: 'user:default/alice',
          sessionId: env.session.id,
          chainId: chain.id,
          sessionTitle: 'Nightly audit',
          link: `/ai-chat/${encodeURIComponent(env.session.id)}`,
        },
      ]);
      const failAudit = env.auditEvents.find(
        e => e.eventId === 'delegation-renew-failed',
      );
      expect(failAudit).toEqual({
        eventId: 'delegation-renew-failed',
        actorRef: 'user:default/alice',
        sessionId: env.session.id,
        chainId: chain.id,
        delegationId: delegation.id,
        errorName: 'invalid_grant',
      });
      expect(
        JSON.stringify({
          notices: env.notices,
          audit: env.auditEvents,
          logs: env.logCalls,
        }),
      ).not.toContain('canary-secret');
    } finally {
      await env.db.destroy();
    }
  });

  it('uses reference-counted revocation so revoking one chain skips /revoke while a sibling is active', async () => {
    const env = await setup();
    try {
      const expiresAt = '2026-06-01T02:00:00.000Z';
      const common = {
        rootSessionId: env.session.id,
        ownerRef: env.session.ownerRef,
        subjectToken: 'idp-access',
        useCase: 'subagent' as const,
        approvalMode: 'manual' as const,
        planJson: '{}',
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 3,
          maxWallClockSeconds: 7200,
        },
        circuitBreakerLimit: 3,
        expiresAt,
      };
      const first = await env.grants.issueGrant(common);
      const second = await env.grants.issueGrant(common);

      const revoke1 = await env.grants.revokeChain({
        chainId: first.chain.id,
        endReason: 'user_stopped',
      });
      expect(revoke1.keycloakRevoked).toBe(false);
      expect(env.revokedTokens).toHaveLength(0);
      expect(
        (await env.repo.getDelegation(first.delegation.id))
          ?.encryptedRefreshToken,
      ).toBeUndefined();
      expect(
        (await env.repo.getDelegation(second.delegation.id))
          ?.encryptedRefreshToken,
      ).toBeTruthy();

      const audit1 = env.auditEvents.filter(
        e => e.eventId === 'delegation-revoke',
      )[0];
      expect(audit1).toMatchObject({
        eventId: 'delegation-revoke',
        chainId: first.chain.id,
        keycloakRevoked: false,
        reason: 'sibling_active',
      });

      const revoke2 = await env.grants.revokeChain({
        chainId: second.chain.id,
        endReason: 'user_stopped',
      });
      expect(revoke2.keycloakRevoked).toBe(true);
      expect(env.revokedTokens).toHaveLength(1);
      expect(env.revokedTokens[0]).toContain('rt-issued-2-canary-secret');

      const audit2 = env.auditEvents.filter(
        e => e.eventId === 'delegation-revoke',
      )[1];
      expect(audit2).toMatchObject({
        eventId: 'delegation-revoke',
        chainId: second.chain.id,
        keycloakRevoked: true,
        reason: 'user_stopped',
      });

      // Duplicate revocation of an already-terminal chain preserves endedAt and emits no extra audit.
      const priorAuditCount = env.auditEvents.length;
      const dup = await env.grants.revokeChain({
        chainId: second.chain.id,
        endReason: 'duplicate_call',
      });
      expect(dup).toEqual({ delegationIds: [], keycloakRevoked: false });
      expect(env.auditEvents).toHaveLength(priorAuditCount);
    } finally {
      await env.db.destroy();
    }
  });

  it('drains all due delegations across multiple batches and respects AbortSignal', async () => {
    const env = await setup({ batchSize: 2 });
    try {
      const expiresAt = '2026-06-01T02:00:00.000Z';
      for (let i = 0; i < 5; i += 1) {
        await env.grants.issueGrant({
          rootSessionId: env.session.id,
          ownerRef: env.session.ownerRef,
          subjectToken: 'idp-access',
          useCase: 'subagent',
          approvalMode: 'manual',
          planJson: '{}',
          budget: {
            maxTotalTokens: 10_000,
            maxToolCalls: 10,
            maxSteps: 3,
            maxWallClockSeconds: 7200,
          },
          circuitBreakerLimit: 3,
          expiresAt,
        });
      }

      env.clock.advanceSeconds(901);
      const summary = await env.renew.execute();
      expect(summary).toEqual({
        checked: 5,
        renewed: 5,
        expired: 0,
        failed: 0,
        skipped: 0,
      });

      // AbortSignal immediately stops renewal when already aborted.
      env.clock.advanceSeconds(901);
      const ac = new AbortController();
      ac.abort();
      const abortedSummary = await env.renew.execute(ac.signal);
      expect(abortedSummary.checked).toBe(0);
      expect(abortedSummary.renewed).toBe(0);
    } finally {
      await env.db.destroy();
    }
  });

  it('immediately rejects cached Backstage tokens after cross-replica revocation or in-flight revocation race', async () => {
    let revokeDuringBsFetch: (() => Promise<void>) | undefined;
    const env = await setup({
      onBsFetch: async () => {
        if (revokeDuringBsFetch) {
          const fn = revokeDuringBsFetch;
          revokeDuringBsFetch = undefined;
          await fn();
        }
      },
    });
    try {
      const { chain, delegation } = await env.grants.issueGrant({
        rootSessionId: env.session.id,
        ownerRef: env.session.ownerRef,
        subjectToken: 'idp-access',
        useCase: 'subagent',
        approvalMode: 'manual',
        planJson: '{}',
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 3,
          maxWallClockSeconds: 7200,
        },
        circuitBreakerLimit: 3,
        expiresAt: '2026-06-01T02:00:00.000Z',
      });

      // Populate cache on this replica.
      const first = await env.identityResolver.getBackstageUserToken(
        delegation.id,
      );
      expect(first.token).toBeTruthy();

      // Simulate another replica revoking directly in the DB without calling local evict().
      await env.repo.invalidateChain({
        chainId: chain.id,
        status: 'cancelled',
        endReason: 'remote_replica_revoke',
        endedAt: env.clock.now().toISOString(),
      });

      // Cache hit must detect DB revocation immediately instead of serving the cached token.
      await expect(
        env.identityResolver.getBackstageUserToken(delegation.id),
      ).rejects.toMatchObject({ code: 'invalid_grant', permanent: true });

      // Now test the in-flight race: revoked while keycloak-bearer refresh is in flight.
      const second = await env.grants.issueGrant({
        rootSessionId: env.session.id,
        ownerRef: env.session.ownerRef,
        subjectToken: 'idp-access',
        useCase: 'subagent',
        approvalMode: 'manual',
        planJson: '{}',
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 3,
          maxWallClockSeconds: 7200,
        },
        circuitBreakerLimit: 3,
        expiresAt: '2026-06-01T02:00:00.000Z',
      });
      revokeDuringBsFetch = async () => {
        await env.repo.invalidateChain({
          chainId: second.chain.id,
          status: 'cancelled',
          endReason: 'in_flight_revoke',
          endedAt: env.clock.now().toISOString(),
        });
      };

      await expect(
        env.identityResolver.getBackstageUserToken(second.delegation.id),
      ).rejects.toMatchObject({ code: 'invalid_grant', permanent: true });
    } finally {
      await env.db.destroy();
    }
  });

  it('rejects Backstage user token when keycloak-bearer principal does not match delegation ownerRef', async () => {
    const env = await setup({ bsUserEntityRef: 'user:default/bob' });
    try {
      const { delegation } = await env.grants.issueGrant({
        rootSessionId: env.session.id,
        ownerRef: 'user:default/alice',
        subjectToken: 'idp-access',
        useCase: 'subagent',
        approvalMode: 'manual',
        planJson: '{}',
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 3,
          maxWallClockSeconds: 7200,
        },
        circuitBreakerLimit: 3,
        expiresAt: '2026-06-01T02:00:00.000Z',
      });
      await expect(
        env.identityResolver.getBackstageUserToken(delegation.id),
      ).rejects.toMatchObject({ code: 'unauthorized', permanent: true });
    } finally {
      await env.db.destroy();
    }
  });

  it('counts active siblings by (ownerRef, exchangeClientId) when keycloakSid is absent', async () => {
    const env = await setup({ omitSid: true });
    try {
      const common = {
        rootSessionId: env.session.id,
        ownerRef: env.session.ownerRef,
        subjectToken: 'idp-access',
        useCase: 'subagent' as const,
        approvalMode: 'manual' as const,
        planJson: '{}',
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 3,
          maxWallClockSeconds: 7200,
        },
        circuitBreakerLimit: 3,
        expiresAt: '2026-06-01T02:00:00.000Z',
      };
      const first = await env.grants.issueGrant(common);
      const second = await env.grants.issueGrant(common);
      expect(first.delegation.keycloakSid).toBeUndefined();
      expect(second.delegation.keycloakSid).toBeUndefined();

      const rev1 = await env.grants.revokeChain({
        chainId: first.chain.id,
        endReason: 'user_stopped',
      });
      expect(rev1.keycloakRevoked).toBe(false);
      expect(env.revokedTokens).toHaveLength(0);

      const rev2 = await env.grants.revokeChain({
        chainId: second.chain.id,
        endReason: 'user_stopped',
      });
      expect(rev2.keycloakRevoked).toBe(true);
      expect(env.revokedTokens).toHaveLength(1);
    } finally {
      await env.db.destroy();
    }
  });

  it('treats 401 / invalid_client during renewal as retryable config error without invalidating grants or notifying owners', async () => {
    const env = await setup();
    try {
      const common = {
        rootSessionId: env.session.id,
        ownerRef: env.session.ownerRef,
        subjectToken: 'idp-access',
        useCase: 'subagent' as const,
        approvalMode: 'manual' as const,
        planJson: '{}',
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 3,
          maxWallClockSeconds: 7200,
        },
        circuitBreakerLimit: 3,
        expiresAt: '2026-06-01T02:00:00.000Z',
      };
      const first = await env.grants.issueGrant(common);
      const second = await env.grants.issueGrant(common);

      env.clock.advanceSeconds(901);
      env.setRefreshFailureMode('http_401');

      const failedTick = await env.renew.execute();
      expect(failedTick.renewed).toBe(0);
      expect(failedTick.failed).toBe(0);
      expect(failedTick.expired).toBe(0);

      // Both chains stay active with ciphertexts intact; zero notifications; one error log + one audit event.
      expect((await env.repo.getChain(first.chain.id))?.status).toBe('active');
      expect((await env.repo.getChain(second.chain.id))?.status).toBe('active');
      expect(
        (await env.repo.getDelegation(first.delegation.id))
          ?.encryptedRefreshToken,
      ).toBeTruthy();
      expect(
        (await env.repo.getDelegation(second.delegation.id))
          ?.encryptedRefreshToken,
      ).toBeTruthy();
      expect(env.notices).toHaveLength(0);
      expect(env.invalidatedEvents).toHaveLength(0);
      expect(env.logger.error).toHaveBeenCalledTimes(1);
      expect(
        env.auditEvents.filter(
          e =>
            e.eventId === 'delegation-renew-failed' &&
            e.errorName === 'client_config_error',
        ),
      ).toHaveLength(1);

      // Once the client secret is fixed, the next tick renews both delegations cleanly.
      env.setRefreshFailureMode(undefined);
      const recoveredTick = await env.renew.execute();
      expect(recoveredTick).toEqual({
        checked: 2,
        renewed: 2,
        expired: 0,
        failed: 0,
        skipped: 0,
      });
    } finally {
      await env.db.destroy();
    }
  });

  it('skips only the misconfigured exchange_client_id on client_config_error so other clients keep renewing across batches', async () => {
    const env = await setup({
      batchSize: 2,
      subDelegationClient: {
        clientId: 'ai-chat-sub-delegation',
        clientSecret: 'sub-secret',
        audience: 'ai-chat-sub-delegation',
      },
      onRefresh: params => {
        if (params.client_id === 'ai-chat-sub-delegation') {
          return new Response(
            JSON.stringify({
              error: 'invalid_client',
              error_description: 'Broken sub-delegation secret',
            }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return undefined;
      },
    });
    try {
      const common = {
        rootSessionId: env.session.id,
        ownerRef: env.session.ownerRef,
        subjectToken: 'idp-access',
        useCase: 'subagent' as const,
        approvalMode: 'manual' as const,
        planJson: '{}',
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 3,
          maxWallClockSeconds: 7200,
        },
        circuitBreakerLimit: 3,
        expiresAt: '2026-06-01T02:00:00.000Z',
      };
      const primary1 = await env.grants.issueGrant(common);
      const primary2 = await env.grants.issueGrant(common);
      const sub1 = (
        await env.grants.issueSubGrant({
          parentDelegationId: primary1.delegation.id,
          planJson: '{}',
          expiresAt: '2026-06-01T02:00:00.000Z',
        })
      ).delegation;
      const sub2 = (
        await env.grants.issueSubGrant({
          parentDelegationId: primary2.delegation.id,
          planJson: '{}',
          expiresAt: '2026-06-01T02:00:00.000Z',
        })
      ).delegation;

      // Clear refresh calls produced by issueSubGrant before measuring the renewal tick.
      env.refreshRequests.length = 0;

      // Place both failing sub-delegation rows BEFORE primary rows in next_renew_at order.
      await env
        .db('delegations')
        .whereIn('id', [sub1.id, sub2.id])
        .update({ next_renew_at: '2026-06-01T00:05:00.000Z' });
      await env
        .db('delegations')
        .whereIn('id', [primary1.delegation.id, primary2.delegation.id])
        .update({ next_renew_at: '2026-06-01T00:10:00.000Z' });

      env.clock.advanceSeconds(901);
      const summary = await env.renew.execute();

      // sub1 fails with client_config_error (1 error/audit), sub2 is skipped without hitting Keycloak,
      // and both primary grants in the second batch still renew normally.
      expect(summary.renewed).toBe(2);
      expect(summary.failed).toBe(0);
      expect(summary.expired).toBe(0);
      expect(
        env.refreshRequests.filter(
          r => r.client_id === 'ai-chat-sub-delegation',
        ),
      ).toHaveLength(1);
      expect(
        env.refreshRequests.filter(r => r.client_id === 'ai-chat-delegation'),
      ).toHaveLength(2);
      expect(
        (await env.repo.getDelegation(sub1.id))?.encryptedRefreshToken,
      ).toBeTruthy();
      expect(
        (await env.repo.getDelegation(sub2.id))?.encryptedRefreshToken,
      ).toBeTruthy();
      expect(env.notices).toHaveLength(0);
    } finally {
      await env.db.destroy();
    }
  });

  it('advances past a full batch of transient renewal errors to renew later due grants in the same tick', async () => {
    const transientRefreshTokens = new Set<string>();
    const env = await setup({
      batchSize: 2,
      onRefresh: params => {
        if (transientRefreshTokens.has(params.refresh_token)) {
          return new Response('upstream unavailable', { status: 503 });
        }
        return undefined;
      },
    });
    try {
      const common = {
        rootSessionId: env.session.id,
        ownerRef: env.session.ownerRef,
        subjectToken: 'idp-access',
        useCase: 'subagent' as const,
        approvalMode: 'manual' as const,
        planJson: '{}',
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 3,
          maxWallClockSeconds: 7200,
        },
        circuitBreakerLimit: 3,
        expiresAt: '2026-06-01T02:00:00.000Z',
      };
      const flaky1 = await env.grants.issueGrant(common);
      const flaky2 = await env.grants.issueGrant(common);
      const healthy = await env.grants.issueGrant(common);

      for (const item of [flaky1, flaky2]) {
        const plain = env.crypto.decryptRefreshToken(
          item.delegation.encryptedRefreshToken!,
          {
            delegationId: item.delegation.id,
            chainId: item.chain.id,
            ownerRef: item.delegation.ownerRef,
            exchangeClientId: item.delegation.exchangeClientId,
          },
        );
        transientRefreshTokens.add(plain);
      }

      await env
        .db('delegations')
        .whereIn('id', [flaky1.delegation.id, flaky2.delegation.id])
        .update({ next_renew_at: '2026-06-01T00:05:00.000Z' });
      await env
        .db('delegations')
        .where('id', healthy.delegation.id)
        .update({ next_renew_at: '2026-06-01T00:10:00.000Z' });

      env.clock.advanceSeconds(901);
      const summary = await env.renew.execute();
      expect(summary).toEqual({
        checked: 3,
        renewed: 1,
        expired: 0,
        failed: 0,
        skipped: 0,
      });
    } finally {
      await env.db.destroy();
    }
  });

  it('rejects and does not cache Backstage user tokens when userEntityRef is missing from keycloak-bearer response', async () => {
    const env = await setup({ omitBsUserEntityRef: true });
    try {
      const issued = await env.grants.issueGrant({
        rootSessionId: env.session.id,
        ownerRef: env.session.ownerRef,
        subjectToken: 'idp-access',
        useCase: 'subagent',
        approvalMode: 'manual',
        planJson: '{}',
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 3,
          maxWallClockSeconds: 7200,
        },
        circuitBreakerLimit: 3,
        expiresAt: '2026-06-01T02:00:00.000Z',
      });

      await expect(
        env.identityResolver.getBackstageUserToken(issued.delegation.id),
      ).rejects.toMatchObject({ code: 'unauthorized' });

      expect(env.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('principal'),
        expect.objectContaining({
          delegationId: issued.delegation.id,
          reason: 'missing_principal',
        }),
      );
      // Verify nothing was cached by ensuring a second call still attempts keycloak-bearer.
      await expect(
        env.identityResolver.getBackstageUserToken(issued.delegation.id),
      ).rejects.toMatchObject({ code: 'unauthorized' });
      expect(env.getBsRefreshCount()).toBe(2);
    } finally {
      await env.db.destroy();
    }
  });

  it('still records audit and throws invalid_grant on grant_expired even if revocation helper throws', async () => {
    const env = await setup();
    try {
      const issued = await env.grants.issueGrant({
        rootSessionId: env.session.id,
        ownerRef: env.session.ownerRef,
        subjectToken: 'idp-access',
        useCase: 'subagent',
        approvalMode: 'manual',
        planJson: '{}',
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 3,
          maxWallClockSeconds: 7200,
        },
        circuitBreakerLimit: 3,
        expiresAt: '2026-06-01T00:05:00.000Z',
      });

      env.identityResolver.setRevokeHelper(async () => {
        throw new Error('simulated db disconnect');
      });

      env.clock.advanceSeconds(301);
      await expect(
        env.identityResolver.getBackstageUserToken(issued.delegation.id),
      ).rejects.toMatchObject({ code: 'invalid_grant' });

      expect(env.auditEvents.some(e => e.eventId === 'delegation-expire')).toBe(
        true,
      );
      expect(env.notices).toHaveLength(1);
    } finally {
      await env.db.destroy();
    }
  });
});

describe('aiChatPlugin delegation startup gating and scheduler registration', () => {
  const ORCH_KEY = Buffer.alloc(32, 0x11).toString('base64');
  const DEL_KEY = Buffer.alloc(32, 0x22).toString('base64');

  async function bootWithDelegationConfig(aiChatData: Record<string, unknown>) {
    const db = await createDb();
    const scheduled: Array<{ id: string; scope?: string }> = [];
    const warnings: string[] = [];
    const baseLogger = mockServices.logger.mock();
    const logger = {
      ...baseLogger,
      warn: jest.fn((msg: string) => {
        warnings.push(msg);
      }),
      child: () => logger,
    };

    const schedulerMock = mockServices.scheduler.mock({
      scheduleTask: async task => {
        scheduled.push({
          id: task.id,
          ...(task.scope ? { scope: task.scope } : {}),
        });
      },
    });

    const backend = await startTestBackend({
      features: [
        aiChatPlugin,
        mockServices.rootConfig.factory({
          data: {
            aiChat: {
              llm: {
                baseUrl: 'https://llm.example.com/v1',
                model: 'test-model',
              },
              ...aiChatData,
            },
          },
        }),
        mockServices.database.factory({ knex: db }),
        mockServices.auditor.mock().factory,
        mockServices.httpAuth.factory({
          defaultCredentials: mockCredentials.none(),
        }),
        createServiceFactory({
          service: coreServices.scheduler,
          deps: {},
          factory: () => schedulerMock,
        }),
        createServiceFactory({
          service: coreServices.logger,
          deps: {},
          factory: () => logger,
        }),
        createServiceFactory({
          service: actionsServiceRef,
          deps: {},
          factory: () => new FakeActions([]),
        }),
      ],
    });

    return {
      scheduled,
      warnings,
      stop: async () => {
        await backend.stop();
        await db.destroy();
      },
    };
  }

  it('does not schedule ai-chat-renew-delegations when delegation is disabled (default)', async () => {
    const env = await bootWithDelegationConfig({});
    try {
      expect(
        env.scheduled.some(t => t.id === 'ai-chat-renew-delegations'),
      ).toBe(false);
    } finally {
      await env.stop();
    }
  });

  it('logs a warning and skips scheduler registration when tokenExchange is off or clientId is shared', async () => {
    const envOff = await bootWithDelegationConfig({
      delegation: { enabled: true },
    });
    try {
      expect(
        envOff.scheduled.some(t => t.id === 'ai-chat-renew-delegations'),
      ).toBe(false);
      expect(
        envOff.warnings.some(w => w.includes('aiChat.tokenExchange.enabled')),
      ).toBe(true);
    } finally {
      await envOff.stop();
    }

    const envShared = await bootWithDelegationConfig({
      tokenExchange: {
        enabled: true,
        tokenUrl:
          'https://kc.example.com/realms/demo/protocol/openid-connect/token',
        clientId: 'orchestrator',
        clientSecret: 'orch-secret',
        audience: 'orchestrator',
        encryptionKey: ORCH_KEY,
      },
      delegation: {
        enabled: true,
        tokenExchange: {
          tokenUrl:
            'https://kc.example.com/realms/demo/protocol/openid-connect/token',
          clientId: 'orchestrator',
          clientSecret: 'del-secret',
          audience: 'orchestrator',
          encryptionKey: DEL_KEY,
        },
      },
    });
    try {
      expect(
        envShared.scheduled.some(t => t.id === 'ai-chat-renew-delegations'),
      ).toBe(false);
      expect(
        envShared.warnings.some(w =>
          w.includes('aiChat.delegation.tokenExchange.clientId'),
        ),
      ).toBe(true);
    } finally {
      await envShared.stop();
    }
  });

  it('schedules global ai-chat-renew-delegations task when configured with an independent client', async () => {
    const env = await bootWithDelegationConfig({
      tokenExchange: {
        enabled: true,
        tokenUrl:
          'https://kc.example.com/realms/demo/protocol/openid-connect/token',
        clientId: 'orchestrator',
        clientSecret: 'orch-secret',
        audience: 'orchestrator',
        encryptionKey: ORCH_KEY,
      },
      delegation: {
        enabled: true,
        tokenExchange: {
          tokenUrl:
            'https://kc.example.com/realms/demo/protocol/openid-connect/token',
          clientId: 'ai-chat-delegation',
          clientSecret: 'del-secret',
          audience: 'ai-chat-delegation',
          encryptionKey: DEL_KEY,
        },
      },
    });
    try {
      expect(env.scheduled).toContainEqual({
        id: 'ai-chat-renew-delegations',
        scope: 'global',
      });
    } finally {
      await env.stop();
    }
  });
});
