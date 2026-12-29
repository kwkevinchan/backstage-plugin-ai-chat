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

import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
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
import {
  aiChatDelegationExtensionPoint,
  type DelegationWorkflowClient,
  type DelegationWorkflowStartInput,
  type DelegationWorkflowStatusSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { Knex } from 'knex';
import request from 'supertest';
import {
  createDb,
  FakeActions,
  sseBody,
  startLlmServer,
  type LlmServer,
} from '../__testUtils__';
import { aiChatPlugin } from '../plugin';

// One delegation from the plan draft to the stop, over HTTP only: the real
// plugin on a real database, a model server, an identity provider, and a
// workflow orchestrator that the test plays.

const REFRESH_TOKEN = 'offline-refresh-token-of-alice';

const PLAN = {
  goal: 'Check the payments service',
  steps: [
    {
      id: 'step-1',
      title: 'Read the logs',
      dod: 'The errors are listed',
      kind: 'agent',
      role: 'researcher',
      requiresApproval: true,
    },
    {
      id: 'step-2',
      title: 'Write a summary',
      dod: 'The summary is written',
      kind: 'agent',
      role: 'researcher',
    },
  ],
  allowedTools: ['demo:list-things'],
  directWriteTools: [],
  ttlSeconds: 1800,
};

const answer = (content: string) => ({
  body: sseBody([{ choices: [{ index: 0, delta: { content } }] }]),
});

/** The text of the drafting request, or undefined for any other model call. */
function draftRequestOf(body: any): string | undefined {
  const user = body.messages?.find((m: { role?: string }) => m.role === 'user');
  const text =
    typeof user?.content === 'string'
      ? user.content
      : user?.content?.[0]?.text ?? '';
  try {
    return JSON.parse(text).userRequest;
  } catch {
    return undefined;
  }
}

/** An identity provider that issues tokens for alice and keeps the requests. */
async function startIdentityProvider() {
  const requests: { path: string; form: URLSearchParams }[] = [];
  const claims = Buffer.from(
    JSON.stringify({ preferred_username: 'alice' }),
  ).toString('base64url');
  const server: Server = createServer(async (req, res) => {
    let raw = '';
    for await (const part of req) raw += part;
    requests.push({ path: req.url ?? '', form: new URLSearchParams(raw) });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        access_token: `e30.${claims}.sig`,
        id_token: `e30.${claims}.sig`,
        refresh_token: REFRESH_TOKEN,
      }),
    );
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>(r => server.close(() => r())),
  };
}

/** An orchestrator that waits for the approval of the first step. */
function createOrchestrator() {
  const started: { workflowId: string; input: DelegationWorkflowStartInput }[] =
    [];
  const approvals: unknown[] = [];
  const stops: unknown[] = [];
  const statuses = new Map<string, DelegationWorkflowStatusSnapshot>();
  const change = (
    workflowId: string,
    patch: Partial<DelegationWorkflowStatusSnapshot>,
  ) => {
    statuses.set(workflowId, { ...statuses.get(workflowId)!, ...patch });
  };
  const client: DelegationWorkflowClient = {
    async startDelegation({ workflowId, input }) {
      started.push({ workflowId, input });
      statuses.set(workflowId, {
        delegationId: input.delegationId,
        owner: input.owner,
        status: 'waiting_approval',
        waitingForApproval: {
          stepId: input.steps[0].id,
          title: input.steps[0].title,
          requestedAt: input.createdAt,
          expiresAt: input.createdAt + 60_000,
        },
        queuedForQuota: false,
        currentStepIndex: 0,
        totalSteps: input.steps.length,
        completedSteps: 0,
        failedSteps: 0,
        consecutiveFailures: 0,
        circuitBreakerTripped: false,
        usedTokens: 0,
        toolCalls: 0,
        executionMs: 0,
        planExpiresAt: input.planExpiresAt,
        appendedMessages: [],
        resultFinalized: false,
      });
      return {
        workflowId,
        runId: 'workflow-run-1',
        taskQueue: 'orchestrator-tasks',
        namespace: 'default',
      };
    },
    async getStatus({ workflowId }) {
      return statuses.get(workflowId);
    },
    async approveStep(input) {
      approvals.push(input);
      change(input.workflowId, {
        status: 'running',
        waitingForApproval: undefined,
        currentStepIndex: 1,
        completedSteps: 1,
        usedTokens: 120,
        toolCalls: 2,
      });
      return {
        accepted: true,
        stepId: input.stepId,
        decision: input.decision,
      };
    },
    async appendMessage() {
      return { accepted: true, totalMessages: 1 };
    },
    async stopDelegation(input) {
      stops.push(input);
      change(input.workflowId, { status: 'stopped' });
      return { accepted: true, status: 'stopped' };
    },
  };
  return { client, started, approvals, stops };
}

describe('a delegation over HTTP', () => {
  const alice = mockCredentials.user.header('user:default/alice');
  let llm: LlmServer;
  let idp: Awaited<ReturnType<typeof startIdentityProvider>>;
  let orchestrator: ReturnType<typeof createOrchestrator>;
  let db: Knex;
  let backend: Awaited<ReturnType<typeof startTestBackend>>;

  beforeEach(async () => {
    llm = await startLlmServer(body =>
      answer(
        draftRequestOf(body) === undefined ? 'Sure.' : JSON.stringify(PLAN),
      ),
    );
    idp = await startIdentityProvider();
    orchestrator = createOrchestrator();
    db = await createDb();
    backend = await startTestBackend({
      features: [
        aiChatPlugin,
        createBackendModule({
          pluginId: 'ai-chat',
          moduleId: 'test-orchestrator',
          register(reg) {
            reg.registerInit({
              deps: { delegation: aiChatDelegationExtensionPoint },
              async init({ delegation }) {
                delegation.setWorkflowClient(orchestrator.client);
              },
            });
          },
        }),
        mockServices.rootConfig.factory({
          data: {
            app: { baseUrl: 'http://localhost:3000' },
            backend: { baseUrl: 'http://localhost:7007' },
            aiChat: {
              llm: { baseUrl: llm.url, model: 'test-model' },
              toolsets: { demo: { actions: ['demo:*'], default: true } },
              delegation: {
                enabled: true,
                upperBound: { allowedTools: ['demo:*'] },
                offlineAuth: {
                  enabled: true,
                  baseUrl: idp.url,
                  realm: 'demo',
                  clientId: 'orchestrator',
                  clientSecret: 'orchestrator-secret',
                  encryptionKey: Buffer.alloc(32, 0x42).toString('base64'),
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
          factory: () =>
            new FakeActions([{ id: 'demo:list-things', readOnly: true }]),
        }),
      ],
    });
  });

  afterEach(async () => {
    await backend?.stop();
    await db?.destroy();
    await idp?.close();
    await llm?.close();
  });

  it('drafts a plan, authorizes it, starts it in the callback, lists it, approves a step, and stops it', async () => {
    const api = request(backend.server);
    const created = await api
      .post('/api/ai-chat/sessions')
      .set('Authorization', alice)
      .expect(201);
    const sessionId = created.body.id as string;
    const base = `/api/ai-chat/sessions/${sessionId}`;
    await api
      .post(`${base}/runs`)
      .set('Authorization', alice)
      .send({ text: 'Check the payments service' })
      .expect(200);

    // Draft: the plan waits for the owner, and nothing is started.
    const drafted = await api
      .post(`${base}/delegations/draft`)
      .set('Authorization', alice)
      .expect(201);
    expect(
      llm.requests.map(r => draftRequestOf(r.body)).filter(Boolean),
    ).toEqual(['Check the payments service']);
    expect(drafted.body).toMatchObject({
      mode: 'awaiting_confirm',
      draft: {
        rootSessionId: sessionId,
        status: 'awaiting_confirm',
        plan: {
          goal: PLAN.goal,
          steps: [{ id: 'step-1', requiresApproval: true }, { id: 'step-2' }],
          allowedTools: ['demo:list-things'],
          directWriteTools: [],
          ttlSeconds: 1800,
        },
      },
    });
    const draftId = drafted.body.draft.id as string;
    const waiting = await api
      .get(`${base}/delegations/drafts`)
      .set('Authorization', alice)
      .expect(200);
    expect(waiting.body.items).toEqual([drafted.body.draft]);
    expect(orchestrator.started).toEqual([]);

    // Authorize: the browser goes to the identity provider with PKCE.
    const authorized = await api
      .post(`${base}/delegations/drafts/${draftId}/authorize`)
      .set('Authorization', alice)
      .send({ redirectAfter: `/ai-chat/${sessionId}?panel=delegations` })
      .expect(200);
    const authorizationUrl = new URL(authorized.body.authorizationUrl);
    expect(authorizationUrl.origin + authorizationUrl.pathname).toBe(
      `${idp.url}/realms/demo/protocol/openid-connect/auth`,
    );
    const asked = Object.fromEntries(authorizationUrl.searchParams);
    expect(asked).toMatchObject({
      response_type: 'code',
      client_id: 'orchestrator',
      redirect_uri:
        'http://localhost:7007/api/ai-chat/delegations/oauth/callback',
      state: authorized.body.state,
      code_challenge_method: 'S256',
    });
    expect(asked.scope.split(' ')).toContain('offline_access');
    expect(orchestrator.started).toEqual([]);

    // Callback: the browser comes back without a Backstage token.
    const callback = await api
      .get('/api/ai-chat/delegations/oauth/callback')
      .query({ state: asked.state, code: 'code-1' })
      .expect(302);
    expect(callback.headers.location).toBe(
      `http://localhost:3000/ai-chat/${sessionId}?panel=delegations&delegationAuth=ok`,
    );
    expect(idp.requests).toHaveLength(1);
    expect(idp.requests[0].path).toBe(
      '/realms/demo/protocol/openid-connect/token',
    );
    const exchange = Object.fromEntries(idp.requests[0].form);
    expect(exchange).toMatchObject({
      grant_type: 'authorization_code',
      code: 'code-1',
      client_id: 'orchestrator',
      redirect_uri: asked.redirect_uri,
    });
    expect(
      createHash('sha256').update(exchange.code_verifier).digest('base64url'),
    ).toBe(asked.code_challenge);

    expect(orchestrator.started).toHaveLength(1);
    const { workflowId, input } = orchestrator.started[0];
    expect(input).toMatchObject({
      owner: 'user:default/alice',
      steps: [
        {
          kind: 'agent',
          id: 'step-1',
          title: 'Read the logs',
          role: 'researcher',
          requiresApproval: true,
        },
        { kind: 'agent', id: 'step-2', title: 'Write a summary' },
      ],
      delegation: {
        requestedBy: 'user:default/alice',
        approvedBy: 'user:default/alice',
      },
      resultDelivery: { conversationId: sessionId },
    });
    // The refresh token leaves the plugin only as an encrypted ticket.
    expect(input.delegation?.ticket?.split('.')).toHaveLength(5);
    expect(JSON.stringify(input)).not.toContain(REFRESH_TOKEN);

    // The state is used up, and the draft no longer waits.
    await api
      .get('/api/ai-chat/delegations/oauth/callback')
      .query({ state: asked.state, code: 'code-1' })
      .expect(400);
    const left = await api
      .get(`${base}/delegations/drafts`)
      .set('Authorization', alice)
      .expect(200);
    expect(left.body.items).toEqual([]);
    expect(orchestrator.started).toHaveLength(1);

    // List: the status comes from the workflow.
    const list = async () => {
      const res = await api
        .get(`${base}/delegations`)
        .set('Authorization', alice)
        .expect(200);
      return res.body.items;
    };
    const listed = await list();
    expect(listed).toEqual([
      expect.objectContaining({
        id: input.delegationId,
        sessionId,
        workflowId,
        runId: 'workflow-run-1',
        goal: PLAN.goal,
        status: 'waiting_approval',
        approvalMode: 'manual',
        waitingForApproval: expect.objectContaining({
          stepId: 'step-1',
          title: 'Read the logs',
        }),
        totalSteps: 2,
        completedSteps: 0,
      }),
    ]);

    // Approve the step.
    const delegation = `${base}/delegations/${input.delegationId}`;
    const approved = await api
      .post(`${delegation}/approve-step`)
      .set('Authorization', alice)
      .send({ stepId: 'step-1', decision: 'approve', reason: 'looks good' })
      .expect(200);
    expect(approved.body).toEqual({
      accepted: true,
      stepId: 'step-1',
      decision: 'approve',
    });
    expect(orchestrator.approvals).toEqual([
      {
        workflowId,
        stepId: 'step-1',
        decision: 'approve',
        reason: 'looks good',
        decidedBy: 'user:default/alice',
      },
    ]);
    const [running] = await list();
    expect(running).toMatchObject({
      status: 'running',
      completedSteps: 1,
      usedTokens: 120,
      toolCalls: 2,
    });
    expect(running).not.toHaveProperty('waitingForApproval');

    // Stop it. The stop is kept: the list shows it afterwards.
    const stopped = await api
      .post(`${delegation}/stop`)
      .set('Authorization', alice)
      .send({ reason: 'enough' })
      .expect(200);
    expect(stopped.body.delegation).toMatchObject({
      id: input.delegationId,
      status: 'stopped',
    });
    expect(orchestrator.stops).toEqual([
      { workflowId, reason: 'enough', stoppedBy: 'user:default/alice' },
    ]);
    expect(await list()).toEqual([
      expect.objectContaining({
        id: input.delegationId,
        status: 'stopped',
        usedTokens: 120,
        toolCalls: 2,
      }),
    ]);
  });
});
