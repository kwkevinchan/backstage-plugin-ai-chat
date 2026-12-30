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
  createBackendModule,
  createServiceFactory,
} from '@backstage/backend-plugin-api';
import { actionsServiceRef } from '@backstage/backend-plugin-api/alpha';
import {
  mockCredentials,
  mockServices,
  startTestBackend,
} from '@backstage/backend-test-utils';
import { aiChatDelegationExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import request from 'supertest';
import { createDb, FakeActions } from '../__testUtils__';
import { aiChatPlugin } from '../plugin';
import {
  createHarness,
  ENCRYPTION_KEY,
  makeFakeWorkflowClient,
  NOW_ISO,
  owner,
} from './__testUtils__/delegation';

describe('aiChatPlugin Temporal delegation HTTP routes', () => {
  const alice = mockCredentials.user.header('user:default/alice');

  it('wires aiChatDelegationExtensionPoint, exposes input-config, runs HTTP workflow routes, and reconciles on GET /sessions/:id', async () => {
    const wf = makeFakeWorkflowClient();
    const db = await createDb();
    const delegationModule = createBackendModule({
      pluginId: 'ai-chat',
      moduleId: 'test-temporal-delegation',
      register(reg) {
        reg.registerInit({
          deps: { ext: aiChatDelegationExtensionPoint },
          async init({ ext }) {
            ext.setWorkflowClient(wf.client);
          },
        });
      },
    });

    const backend = await startTestBackend({
      features: [
        aiChatPlugin,
        delegationModule,
        mockServices.rootConfig.factory({
          data: {
            app: { baseUrl: 'http://localhost:3000' },
            backend: { baseUrl: 'http://localhost:7007' },
            aiChat: {
              llm: { baseUrl: 'http://127.0.0.1:9', model: 'test-model' },
              delegation: {
                enabled: true,
                workflowUiBaseUrl:
                  'https://temporal.example/namespaces/default',
                offlineAuth: {
                  enabled: true,
                  baseUrl: 'https://kc.example',
                  realm: 'demo',
                  clientId: 'orchestrator',
                  clientSecret: 'orch-secret',
                  encryptionKey: ENCRYPTION_KEY.toString('base64'),
                },
              },
            },
          },
        }),
        mockServices.database.factory({ knex: db }),
        mockServices.auditor.mock().factory,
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

    try {
      const cfg = await request(backend.server)
        .get('/api/ai-chat/input-config')
        .set('Authorization', alice)
        .expect(200);
      expect(cfg.body.delegation).toEqual({
        enabled: true,
        offlineAuthEnabled: true,
        workflowUiBaseUrl: 'https://temporal.example/namespaces/default',
      });

      const created = await request(backend.server)
        .post('/api/ai-chat/sessions')
        .set('Authorization', alice)
        .send({ title: 'Delegation HTTP test' })
        .expect(201);
      const sessionId = created.body.id as string;

      // Seed a delegation record directly so we can exercise list/approve-step/messages/stop/fallback GET.
      await db('delegation_records').insert({
        id: 'del-http-1',
        session_id: sessionId,
        owner_ref: 'user:default/alice',
        workflow_id: 'delegation-del-http-1',
        run_id: 'run-http-1',
        task_queue: 'orchestrator-tasks',
        namespace: 'default',
        goal: 'Inspect cluster',
        approval_mode: 'manual',
        plan_json: JSON.stringify({
          goal: 'Inspect cluster',
          steps: [{ id: 'step-1', title: 'Check', dod: 'Checked' }],
          allowedTools: [],
          directWriteTools: [],
          budget: {
            maxTotalTokens: 1000,
            maxToolCalls: 5,
            maxSteps: 1,
            maxWallClockSeconds: 600,
          },
          ttlSeconds: 600,
        }),
        status: 'waiting_approval',
        used_tokens: 0,
        max_total_tokens: 1000,
        tool_calls: 0,
        max_tool_calls: 5,
        execution_ms: 0,
        circuit_breaker_tripped: false,
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      });
      wf.statuses.set('delegation-del-http-1', {
        delegationId: 'del-http-1',
        owner: 'user:default/alice',
        status: 'waiting_approval',
        waitingForApproval: {
          stepId: 'step-1',
          title: 'Check',
          requestedAt: Date.parse(NOW_ISO),
          expiresAt: Date.parse(NOW_ISO) + 3600_000,
        },
        queuedForQuota: false,
        currentStepIndex: 0,
        totalSteps: 1,
        completedSteps: 0,
        failedSteps: 0,
        consecutiveFailures: 0,
        circuitBreakerTripped: false,
        usedTokens: 50,
        toolCalls: 1,
        executionMs: 100,
        planExpiresAt: Date.parse(NOW_ISO) + 600_000,
        appendedMessages: [],
        resultFinalized: false,
      });

      const listRes = await request(backend.server)
        .get(`/api/ai-chat/sessions/${sessionId}/delegations`)
        .set('Authorization', alice)
        .expect(200);
      expect(listRes.body.items).toHaveLength(1);
      expect(listRes.body.items[0].waitingForApproval.stepId).toBe('step-1');

      // Archiving while delegation is waiting_approval must fail with 409 DelegationAlreadyActive without archiving.
      const archiveWaiting = await request(backend.server)
        .patch(`/api/ai-chat/sessions/${sessionId}`)
        .set('Authorization', alice)
        .send({ archived: true })
        .expect(409);
      expect(archiveWaiting.body.error?.name).toBe('DelegationAlreadyActive');

      const sessionAfterWaitingReject = await request(backend.server)
        .get(`/api/ai-chat/sessions/${sessionId}`)
        .set('Authorization', alice)
        .expect(200);
      expect(sessionAfterWaitingReject.body.session.archivedAt).toBeUndefined();

      await request(backend.server)
        .post(
          `/api/ai-chat/sessions/${sessionId}/delegations/del-http-1/approve-step`,
        )
        .set('Authorization', alice)
        .send({
          stepId: 'step-1',
          decision: 'approve',
          reason: 'ok',
          inputHash: 'hash-1',
        })
        .expect(200);
      expect(wf.approvals).toHaveLength(1);
      expect(wf.approvals[0]).toMatchObject({ inputHash: 'hash-1' });

      // Archiving while delegation is running must also fail with 409 DelegationAlreadyActive.
      wf.statuses.set('delegation-del-http-1', {
        ...wf.statuses.get('delegation-del-http-1')!,
        status: 'running',
        waitingForApproval: undefined,
      });
      const archiveRunning = await request(backend.server)
        .patch(`/api/ai-chat/sessions/${sessionId}`)
        .set('Authorization', alice)
        .send({ archived: true })
        .expect(409);
      expect(archiveRunning.body.error?.name).toBe('DelegationAlreadyActive');

      await request(backend.server)
        .post(
          `/api/ai-chat/sessions/${sessionId}/delegations/del-http-1/messages`,
        )
        .set('Authorization', alice)
        .send({ message: 'Please also check metrics' })
        .expect(200);
      expect(wf.messages).toHaveLength(1);

      // Unauthenticated OAuth callback rejects bad state with 400 (proves auth policy allows unauthenticated hits).
      await request(backend.server)
        .get('/api/ai-chat/delegations/oauth/callback?state=invalid&code=abc')
        .expect(400);

      // An expected failure after the state is read goes back to the chat.
      await db('delegation_drafts').insert({
        id: 'draft-http-1',
        root_session_id: sessionId,
        owner_ref: 'user:default/alice',
        origin: 'user',
        plan_json: '{}',
        plan_hash: 'hash',
        status: 'awaiting_confirm',
        expires_at: '2999-01-01T00:00:00.000Z',
        created_at: NOW_ISO,
        updated_at: NOW_ISO,
      });
      await db('delegation_oauth_states').insert({
        state: 'state-without-code',
        draft_id: 'draft-http-1',
        session_id: sessionId,
        owner_ref: 'user:default/alice',
        code_verifier: 'verifier',
        scopes: '[]',
        redirect_after: null,
        expires_at: '2999-01-01T00:00:00.000Z',
        created_at: NOW_ISO,
      });
      const back = await request(backend.server)
        .get('/api/ai-chat/delegations/oauth/callback?state=state-without-code')
        .expect(302);
      expect(back.headers.location).toBe(
        `http://localhost:3000/ai-chat/${sessionId}?delegationAuthError=DELEGATION_OAUTH_STATE_INVALID`,
      );

      // Finalize workflow and verify GET /sessions/:id reconciles the missed report.
      wf.statuses.set('delegation-del-http-1', {
        ...wf.statuses.get('delegation-del-http-1')!,
        status: 'completed',
        waitingForApproval: undefined,
        resultFinalized: true,
        finalResult: {
          delegationId: 'del-http-1',
          owner: 'user:default/alice',
          status: 'completed',
          summary: 'HTTP fallback report delivered.',
          usedTokens: 75,
          toolCalls: 2,
          executionMs: 300,
          circuitBreakerTripped: false,
          steps: [],
        },
      });

      const detail = await request(backend.server)
        .get(`/api/ai-chat/sessions/${sessionId}`)
        .set('Authorization', alice)
        .expect(200);
      expect(detail.body.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'agent_message',
            text: expect.stringContaining('HTTP fallback report delivered.'),
          }),
        ]),
      );

      // After delegation completes, archiving and unarchiving both succeed.
      const archived = await request(backend.server)
        .patch(`/api/ai-chat/sessions/${sessionId}`)
        .set('Authorization', alice)
        .send({ archived: true })
        .expect(200);
      expect(archived.body.archivedAt).toBeDefined();

      const unarchived = await request(backend.server)
        .patch(`/api/ai-chat/sessions/${sessionId}`)
        .set('Authorization', alice)
        .send({ archived: false })
        .expect(200);
      expect(unarchived.body.archivedAt).toBeUndefined();
    } finally {
      await backend.stop();
      await db.destroy();
    }
  });

  it('stores the step progress and shows the failed step after the workflow ended', async () => {
    const h = await createHarness({
      offlineAuthEnabled: true,
      canAutoApprove: true,
      sessionAutoApprove: true,
      planObj: {
        goal: 'Upgrade',
        steps: [
          { title: 'Read', dod: 'Read' },
          { title: 'Deploy', dod: 'Deployed' },
          { title: 'Report', dod: 'Reported' },
        ],
        allowedTools: ['catalog:get-entity'],
        directWriteTools: [],
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 5,
          maxSteps: 3,
          maxWallClockSeconds: 600,
        },
        ttlSeconds: 1800,
      },
    });
    try {
      const proposed = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      const started = await h.service.completeOfflineAuthCallback({
        state: new URL(proposed.authorizationUrl!).searchParams.get('state')!,
        code: 'code-progress',
      });
      const delegationId = started.delegationId!;
      const workflowId = started.workflowId!;
      const list = () =>
        h.service.listDelegations({
          sessionId: h.session.id,
          principal: owner,
        });
      expect(
        (await h.store.getRecord(delegationId))?.currentStepIndex,
      ).toBeUndefined();

      h.wf.statuses.set(workflowId, {
        ...h.wf.statuses.get(workflowId)!,
        currentStepIndex: 1,
        completedSteps: 1,
      });
      await list();
      expect(await h.store.getRecord(delegationId)).toMatchObject({
        currentStepIndex: 1,
        completedSteps: 1,
        failedSteps: 0,
      });

      h.wf.statuses.set(workflowId, {
        ...h.wf.statuses.get(workflowId)!,
        status: 'failed',
        currentStepIndex: 2,
        completedSteps: 2,
        failedSteps: 1,
        resultFinalized: true,
      });
      await h.service.deliverResult({
        authenticatedOwnerRef: owner.userRef,
        payload: {
          delegationId,
          owner: owner.userRef,
          conversationId: h.session.id,
          status: 'failed',
          summary: 'Step 3 failed.',
        },
      });
      expect(await h.store.getRecord(delegationId)).toMatchObject({
        status: 'failed',
        currentStepIndex: 2,
        completedSteps: 2,
        failedSteps: 1,
      });

      const [summary] = await list();
      expect(summary.steps?.map(step => step.status)).toEqual([
        'completed',
        'completed',
        'failed',
      ]);
      expect(summary.completedSteps).toBe(2);
    } finally {
      await h.db.destroy();
    }
  });
});
