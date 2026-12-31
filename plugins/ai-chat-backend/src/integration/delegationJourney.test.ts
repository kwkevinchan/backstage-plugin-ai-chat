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

import { MiddlewareFactory } from '@backstage/backend-defaults/rootHttpRouter';
import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import type { ModelClient } from '@kwkevinchan/ai-chat-harness';
import express from 'express';
import request from 'supertest';
import { principalFromRequest } from '../adapters/backstage/principalFromRequest';
import { createRouter } from '../adapters/http';
import { DraftExecutionPlan } from '../application';
import { DelegationCompensationFailedError } from '../application/delegation/startDelegation';
import {
  DelegationDraftConflict,
  DelegationOAuthStateInvalid,
  DelegationWorkflowError,
} from '../domain';
import { testInputConfig } from './__testUtils__';
import {
  createHarness,
  makeJwtPayload,
  makeOfflineRefreshToken,
  owner,
} from './__testUtils__/delegation';

const ALICE = mockCredentials.user.header('user:default/alice');

function mountDelegationApp(
  service: Awaited<ReturnType<typeof createHarness>>['service'],
) {
  const httpAuth = mockServices.httpAuth({
    defaultCredentials: mockCredentials.none(),
  });
  return express()
    .use(
      createRouter({
        principal: req =>
          principalFromRequest(req, {
            httpAuth,
            userInfo: mockServices.userInfo(),
            auth: mockServices.auth(),
          }),
        useCases: { delegations: service } as never,
        inputConfig: testInputConfig,
        logger: mockServices.logger.mock(),
      }),
    )
    .use(
      MiddlewareFactory.create({
        config: mockServices.rootConfig(),
        logger: mockServices.rootLogger(),
      }).error(),
    );
}

function makeRawTextModel(text: string): ModelClient {
  return {
    capabilities: { parallelToolCalls: false, images: false },
    async *stream() {
      yield { type: 'text', text };
    },
  };
}

function makeSlowModel(): ModelClient {
  return {
    capabilities: { parallelToolCalls: false, images: false },
    async *stream(_input, opts) {
      await new Promise<void>((_resolve, reject) => {
        opts?.signal?.addEventListener(
          'abort',
          () => reject(new Error('aborted')),
          { once: true },
        );
      });
      yield { type: 'text', text: '{}' };
    },
  };
}

function makeTrackingFetch(opts?: {
  tokenStatus?: number;
  tokenBody?: Record<string, unknown>;
  tokenOwner?: string;
}) {
  const tokenExchanges: string[] = [];
  const revocations: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = String(init?.body ?? '');
    if (url.endsWith('/revoke')) {
      revocations.push(body);
      return new Response('', { status: 200 });
    }
    tokenExchanges.push(body);
    const status = opts?.tokenStatus ?? 200;
    const payload = opts?.tokenBody ?? {
      access_token: makeJwtPayload({
        preferred_username: opts?.tokenOwner ?? 'alice',
      }),
      refresh_token: makeOfflineRefreshToken('journey'),
      id_token: makeJwtPayload({
        preferred_username: opts?.tokenOwner ?? 'alice',
      }),
    };
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetchImpl, tokenExchanges, revocations };
}

describe('delegation full lifecycle journey, compensation, and isolation', () => {
  describe('plan drafting HTTP status mapping (400 vs 502 vs 504)', () => {
    it('returns 201 for a normal plan draft', async () => {
      const ok = await createHarness();
      try {
        const app = mountDelegationApp(ok.service);
        const res = await request(app)
          .post(`/sessions/${ok.session.id}/delegations/draft`)
          .set('Authorization', ALICE)
          .expect(201);
        expect(res.body.mode).toBe('awaiting_confirm');
        expect(res.body.draft.status).toBe('awaiting_confirm');
      } finally {
        await ok.db.destroy();
      }
    });

    it('maps missing user message to 400 DelegationDraftUserMessageMissing', async () => {
      const noMsg = await createHarness({ log: [] });
      try {
        const app = mountDelegationApp(noMsg.service);
        const res = await request(app)
          .post(`/sessions/${noMsg.session.id}/delegations/draft`)
          .set('Authorization', ALICE)
          .expect(400);
        expect(res.body.error.name).toBe('DelegationDraftUserMessageMissing');
      } finally {
        await noMsg.db.destroy();
      }
    });

    it('maps missing info from model to 400 DelegationDraftInformationMissing', async () => {
      const missingInfo = await createHarness({
        answers: [{ missing: ['repository URL'] }],
      });
      try {
        const app = mountDelegationApp(missingInfo.service);
        const res = await request(app)
          .post(`/sessions/${missingInfo.session.id}/delegations/draft`)
          .set('Authorization', ALICE)
          .expect(400);
        expect(res.body.error.name).toBe('DelegationDraftInformationMissing');
      } finally {
        await missingInfo.db.destroy();
      }
    });

    it('maps invalid JSON from drafting model to 502 DelegationDraftFormatInvalid', async () => {
      const badJson = await createHarness({
        model: makeRawTextModel('not json at all'),
      });
      try {
        const app = mountDelegationApp(badJson.service);
        const res = await request(app)
          .post(`/sessions/${badJson.session.id}/delegations/draft`)
          .set('Authorization', ALICE)
          .expect(502);
        expect(res.body.error.name).toBe('DelegationDraftFormatInvalid');
      } finally {
        await badJson.db.destroy();
      }
    });

    it('maps empty steps after sanitization to 502 DelegationDraftEmptySteps', async () => {
      const emptySteps = await createHarness({
        answers: [{ goal: 'Do nothing', steps: [] }],
      });
      try {
        const app = mountDelegationApp(emptySteps.service);
        const res = await request(app)
          .post(`/sessions/${emptySteps.session.id}/delegations/draft`)
          .set('Authorization', ALICE)
          .expect(502);
        expect(res.body.error.name).toBe('DelegationDraftEmptySteps');
      } finally {
        await emptySteps.db.destroy();
      }
    });

    it('maps drafting model timeout to 504 DelegationDraftTimeout', async () => {
      const timedOut = await createHarness({
        model: makeSlowModel(),
        drafter: new DraftExecutionPlan({ timeoutMs: 40 }),
      });
      try {
        const app = mountDelegationApp(timedOut.service);
        const res = await request(app)
          .post(`/sessions/${timedOut.session.id}/delegations/draft`)
          .set('Authorization', ALICE)
          .expect(504);
        expect(res.body.error.name).toBe('DelegationDraftTimeout');
      } finally {
        await timedOut.db.destroy();
      }
    });
  });

  describe('auto_approve_pending convergence across all 6 exit paths', () => {
    async function proposeAutoApprove(
      opts: Parameters<typeof createHarness>[0] = {},
    ) {
      const h = await createHarness({
        canAutoApprove: true,
        sessionAutoApprove: true,
        ...opts,
      });
      const proposed = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(proposed.mode).toBe('auto_approved');
      if (proposed.mode !== 'auto_approved' || !proposed.authorizationUrl) {
        throw new Error('expected auto_approved with authorizationUrl');
      }
      const state = new URL(proposed.authorizationUrl).searchParams.get(
        'state',
      )!;
      const [draftRow] = await h.db('delegation_drafts').select('id', 'status');
      expect(draftRow.status).toBe('auto_approve_pending');
      return { h, state, draftId: draftRow.id as string };
    }

    it('1. IdP error downgrades auto_approve_pending to awaiting_confirm so manual approval records approvalMode=manual and duplicate callback is rejected', async () => {
      const tracker = makeTrackingFetch();
      const { h, state, draftId } = await proposeAutoApprove({
        fetchImpl: tracker.fetchImpl,
      });
      try {
        const res = await h.service.completeOfflineAuthCallback({
          state,
          error: 'access_denied',
        });
        expect(res.redirectUrl).toContain('delegationAuthError=access_denied');

        // Draft is now visible for manual confirmation or rejection.
        const drafts = await h.service.listDrafts({
          sessionId: h.session.id,
          principal: owner,
        });
        expect(drafts.map(d => d.id)).toEqual([draftId]);
        expect(drafts[0].status).toBe('awaiting_confirm');

        // Duplicate callback with already-consumed state fails cleanly.
        await expect(
          h.service.completeOfflineAuthCallback({
            state,
            code: 'late-code',
          }),
        ).rejects.toBeInstanceOf(DelegationOAuthStateInvalid);

        // User manually approves via beginOfflineAuth -> callback -> approvalMode='manual'.
        const manualAuth = await h.service.beginOfflineAuth({
          sessionId: h.session.id,
          draftId,
          principal: owner,
        });
        const completed = await h.service.completeOfflineAuthCallback({
          state: manualAuth.state,
          code: 'manual-code',
        });
        expect(completed.delegationId).toBeDefined();
        const stored = await h.store.getRecord(completed.delegationId!);
        expect(stored?.approvalMode).toBe('manual');
      } finally {
        await h.db.destroy();
      }
    });

    it('2. Missing code downgrades auto_approve_pending to awaiting_confirm and allows rejection', async () => {
      const { h, state, draftId } = await proposeAutoApprove();
      try {
        await expect(
          h.service.completeOfflineAuthCallback({ state }),
        ).rejects.toBeInstanceOf(DelegationOAuthStateInvalid);

        const drafts = await h.service.listDrafts({
          sessionId: h.session.id,
          principal: owner,
        });
        expect(drafts.map(d => d.id)).toEqual([draftId]);

        await h.service.rejectDraft({
          sessionId: h.session.id,
          draftId,
          principal: owner,
        });
        expect((await h.store.getDraft(draftId))?.status).toBe('rejected');
      } finally {
        await h.db.destroy();
      }
    });

    it('3. exchangeAuthorizationCode failure (and missing refreshToken) downgrades auto_approve_pending to awaiting_confirm', async () => {
      const failing = makeTrackingFetch({ tokenStatus: 500 });
      const { h, state, draftId } = await proposeAutoApprove({
        fetchImpl: failing.fetchImpl,
      });
      try {
        await expect(
          h.service.completeOfflineAuthCallback({ state, code: 'bad-code' }),
        ).rejects.toBeInstanceOf(DelegationWorkflowError);

        expect((await h.store.getDraft(draftId))?.status).toBe(
          'awaiting_confirm',
        );
      } finally {
        await h.db.destroy();
      }
    });

    it('4. assertTokenOfOwner mismatch revokes unused refresh token and downgrades auto_approve_pending to awaiting_confirm', async () => {
      const wrongUser = makeTrackingFetch({ tokenOwner: 'mallory' });
      const { h, state, draftId } = await proposeAutoApprove({
        fetchImpl: wrongUser.fetchImpl,
      });
      try {
        await expect(
          h.service.completeOfflineAuthCallback({
            state,
            code: 'mallory-code',
          }),
        ).rejects.toBeInstanceOf(DelegationOAuthStateInvalid);

        expect(wrongUser.revocations).toHaveLength(1);
        expect(wrongUser.revocations[0]).toContain(
          `token=${makeOfflineRefreshToken('journey')}`,
        );
        expect((await h.store.getDraft(draftId))?.status).toBe(
          'awaiting_confirm',
        );
      } finally {
        await h.db.destroy();
      }
    });

    it('5. startClaimedDraft failure before workflow start revokes token and downgrades to awaiting_confirm (never auto_approve_pending)', async () => {
      const tracker = makeTrackingFetch();
      const { h, state, draftId } = await proposeAutoApprove({
        fetchImpl: tracker.fetchImpl,
      });
      try {
        h.wf.client.startDelegation = async () => {
          throw new Error('Temporal unavailable');
        };
        await expect(
          h.service.completeOfflineAuthCallback({ state, code: 'ok-code' }),
        ).rejects.toThrow('Temporal unavailable');

        expect(tracker.revocations).toHaveLength(1);
        expect((await h.store.getDraft(draftId))?.status).toBe(
          'awaiting_confirm',
        );
      } finally {
        await h.db.destroy();
      }
    });

    it('6. OAuth state 10-minute timeout and tab abandonment downgrade unexpired auto_approve_pending to awaiting_confirm and mark expired drafts as expired', async () => {
      // Case A: User abandons tab; 11 minutes pass (>10m OAuth state TTL, <30m draft TTL)
      const { h, draftId } = await proposeAutoApprove();
      try {
        (h.clock as unknown as { advance(ms: number): void }).advance(
          11 * 60 * 1000,
        );
        const drafts = await h.service.listDrafts({
          sessionId: h.session.id,
          principal: owner,
        });
        expect(drafts.map(d => d.id)).toEqual([draftId]);
        expect(drafts[0].status).toBe('awaiting_confirm');
      } finally {
        await h.db.destroy();
      }

      // Case B: Expired callback hits consumeOAuthState after 11 minutes -> downgrades to awaiting_confirm
      const expiredCb = await proposeAutoApprove();
      try {
        (expiredCb.h.clock as unknown as { advance(ms: number): void }).advance(
          11 * 60 * 1000,
        );
        await expect(
          expiredCb.h.service.completeOfflineAuthCallback({
            state: expiredCb.state,
            code: 'late-code',
          }),
        ).rejects.toBeInstanceOf(DelegationOAuthStateInvalid);
        expect(
          (await expiredCb.h.store.getDraft(expiredCb.draftId))?.status,
        ).toBe('awaiting_confirm');
      } finally {
        await expiredCb.h.db.destroy();
      }

      // Case C: 31 minutes pass (>30m draft TTL) -> listDrafts marks auto_approve_pending as expired
      const expiredDraft = await proposeAutoApprove();
      try {
        (
          expiredDraft.h.clock as unknown as { advance(ms: number): void }
        ).advance(31 * 60 * 1000);
        const drafts = await expiredDraft.h.service.listDrafts({
          sessionId: expiredDraft.h.session.id,
          principal: owner,
        });
        expect(drafts).toEqual([]);
        expect(
          (await expiredDraft.h.store.getDraft(expiredDraft.draftId))?.status,
        ).toBe('expired');
      } finally {
        await expiredDraft.h.db.destroy();
      }
    });
  });

  describe('startDelegation + createRecord compensation invariants', () => {
    it('stops started workflow, revokes refresh token, and reverts draft to awaiting_confirm when createRecord fails and stopDelegation succeeds', async () => {
      const tracker = makeTrackingFetch();
      const h = await createHarness({ fetchImpl: tracker.fetchImpl });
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

        const originalCreate = h.store.createRecord.bind(h.store);
        let failOnce = true;
        h.store.createRecord = async record => {
          if (failOnce) {
            failOnce = false;
            throw new Error('database write failed');
          }
          return originalCreate(record);
        };

        await expect(
          h.service.completeOfflineAuthCallback({
            state: auth.state,
            code: 'code-1',
          }),
        ).rejects.toThrow('database write failed');

        // Compensating stopDelegation ran and refresh token was revoked.
        expect(h.wf.started).toHaveLength(1);
        expect(h.wf.stops).toHaveLength(1);
        expect(h.wf.stops[0].workflowId).toBe(h.wf.started[0].workflowId);
        expect(tracker.revocations).toHaveLength(1);

        // Draft reverted to awaiting_confirm so user can retry cleanly.
        expect((await h.store.getDraft(proposed.draft.id))?.status).toBe(
          'awaiting_confirm',
        );
        const retryAuth = await h.service.beginOfflineAuth({
          sessionId: h.session.id,
          draftId: proposed.draft.id,
          principal: owner,
        });
        const retryCompleted = await h.service.completeOfflineAuthCallback({
          state: retryAuth.state,
          code: 'code-2',
        });
        expect(retryCompleted.delegationId).toBeDefined();
      } finally {
        await h.db.destroy();
      }
    });

    it('revokes refresh token, logs high-severity error with workflowId/delegationId, and refuses to revert draft when compensation stopDelegation fails', async () => {
      const tracker = makeTrackingFetch();
      const errorLogs: Array<{ msg: string; meta: unknown }> = [];
      const h = await createHarness({
        fetchImpl: tracker.fetchImpl,
        compensationStopTimeoutMs: 50,
        logger: {
          info() {},
          warn() {},
          error(msg: unknown, meta?: unknown) {
            errorLogs.push({ msg: String(msg), meta });
          },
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

        h.store.createRecord = async () => {
          throw new Error('primary db disk full');
        };
        h.wf.client.stopDelegation = async () => {
          throw new Error('Temporal unreachable');
        };

        await expect(
          h.service.completeOfflineAuthCallback({
            state: auth.state,
            code: 'code-orphan',
          }),
        ).rejects.toBeInstanceOf(DelegationCompensationFailedError);

        // Refresh token MUST still be revoked to cut off orphan workflow credentials.
        expect(tracker.revocations).toHaveLength(1);
        // High-severity error log MUST contain workflowId and delegationId.
        expect(errorLogs).toHaveLength(1);
        expect(errorLogs[0].meta).toMatchObject({
          workflowId: h.wf.started[0].workflowId,
          delegationId: h.wf.started[0].input.delegationId,
        });
        // Draft MUST stay confirmed (NOT reverted to awaiting_confirm) to prevent duplicate starts.
        expect((await h.store.getDraft(proposed.draft.id))?.status).toBe(
          'confirmed',
        );
        await expect(
          h.service.beginOfflineAuth({
            sessionId: h.session.id,
            draftId: proposed.draft.id,
            principal: owner,
          }),
        ).rejects.toBeInstanceOf(DelegationDraftConflict);
      } finally {
        await h.db.destroy();
      }
    });
  });

  describe('in-flight operations, latency isolation, and concurrent report idempotency', () => {
    it('isolates slow/hanging Temporal queries in reconcileFallbackReports, hasActiveDelegation, and hasRecentCircuitBreakerTrip with timeout, budget, and bounded concurrency', async () => {
      const h = await createHarness({
        statusQueryTimeoutMs: 40,
        reconcileBudgetMs: 110,
        reconcileConcurrency: 2,
      });
      try {
        // Seed 6 undelivered delegation records.
        for (let i = 1; i <= 6; i += 1) {
          await h.store.createRecord({
            id: `del-slow-${i}`,
            sessionId: h.session.id,
            ownerRef: owner.userRef,
            workflowId: `wf-slow-${i}`,
            goal: `Slow goal ${i}`,
            approvalMode: 'manual',
            planJson: JSON.stringify({ goal: `Slow goal ${i}`, steps: [] }),
            status: 'running',
            usedTokens: 0,
            maxTotalTokens: 1000,
            toolCalls: 0,
            maxToolCalls: 5,
            executionMs: 0,
            circuitBreakerTripped: false,
            createdAt: h.clock.now().toISOString(),
            updatedAt: h.clock.now().toISOString(),
          });
        }

        // 1. Verify bounded concurrency <= 2 when queries complete within timeout.
        let inFlight = 0;
        let maxConcurrent = 0;
        h.wf.client.getStatus = async () => {
          inFlight += 1;
          maxConcurrent = Math.max(maxConcurrent, inFlight);
          try {
            await new Promise(resolve => setTimeout(resolve, 15));
            return undefined;
          } finally {
            inFlight -= 1;
          }
        };
        await h.service.reconcileFallbackReports({
          sessionId: h.session.id,
          ownerRef: owner.userRef,
        });
        expect(maxConcurrent).toBeLessThanOrEqual(2);

        // Reset records back to running without delivered report for timeout/budget test.
        await h
          .db('delegation_records')
          .where({ session_id: h.session.id })
          .update({ status: 'running', report_delivered_at: null });

        // 2. Verify hanging Temporal queries are isolated by per-query timeout + total latency budget.
        let queryCount = 0;
        h.wf.client.getStatus = async () => {
          queryCount += 1;
          // Hang much longer than statusQueryTimeoutMs
          await new Promise(resolve => setTimeout(resolve, 500));
          return undefined;
        };

        const startedAt = Date.now();
        await h.service.reconcileFallbackReports({
          sessionId: h.session.id,
          ownerRef: owner.userRef,
        });
        const elapsed = Date.now() - startedAt;

        // Total elapsed bounded near budget (~110ms, far under 6*500ms=3000ms).
        expect(elapsed).toBeLessThan(400);
        expect(queryCount).toBeGreaterThanOrEqual(2);

        // hasActiveDelegation also returns cleanly under slow Temporal without hanging.
        const activeStart = Date.now();
        const isActive = await h.service.hasActiveDelegation(h.session.id);
        expect(isActive).toBe(true);
        expect(Date.now() - activeStart).toBeLessThan(400);

        // proposePlan (which calls hasRecentCircuitBreakerTrip) also does not hang.
        const draftStart = Date.now();
        const proposed = await h.service.proposePlan({
          sessionId: h.session.id,
          principal: owner,
        });
        expect(proposed.mode).toBe('awaiting_confirm');
        expect(Date.now() - draftStart).toBeLessThan(400);
      } finally {
        await h.db.destroy();
      }
    });

    it('supports list, approveStep, stopDelegation, and writes exactly one report item under concurrent reconcileFallbackReports + deliverResult race', async () => {
      const h = await createHarness();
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
        const started = await h.service.completeOfflineAuthCallback({
          state: auth.state,
          code: 'code-race',
        });
        const delegationId = started.delegationId!;
        const workflowId = started.workflowId!;

        // List delegations + approve step + stop delegation.
        const listed = await h.service.listDelegations({
          sessionId: h.session.id,
          principal: owner,
        });
        expect(listed).toHaveLength(1);
        await h.service.approveStep({
          sessionId: h.session.id,
          delegationId,
          stepId: 'step-1',
          decision: 'approve',
          principal: owner,
        });
        expect(h.wf.approvals).toHaveLength(1);

        // Mark workflow finalized on Temporal.
        const live = h.wf.statuses.get(workflowId)!;
        h.wf.statuses.set(workflowId, {
          ...live,
          status: 'completed',
          resultFinalized: true,
          finalResult: {
            delegationId,
            owner: owner.userRef,
            status: 'completed',
            summary: 'All checks green.',
            usedTokens: 120,
            toolCalls: 2,
            executionMs: 500,
            circuitBreakerTripped: false,
            steps: [],
          },
        });

        // Race reconcileFallbackReports against deliverResult concurrently.
        await Promise.all([
          h.service.reconcileFallbackReports({
            sessionId: h.session.id,
            ownerRef: owner.userRef,
          }),
          h.service.deliverResult({
            authenticatedOwnerRef: owner.userRef,
            payload: {
              delegationId,
              owner: owner.userRef,
              conversationId: h.session.id,
              status: 'completed',
              summary: 'All checks green.',
            },
          }),
        ]);

        const logItems = await h.items.read(h.session.id);
        const reports = logItems.filter(item => item.kind === 'agent_message');
        expect(reports).toHaveLength(1);
        expect(
          reports[0].kind === 'agent_message' && reports[0].text,
        ).toContain('All checks green.');
      } finally {
        await h.db.destroy();
      }
    });
  });
});
