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
import path from 'node:path';
import express from 'express';
import knex from 'knex';
import request from 'supertest';
import { MiddlewareFactory } from '@backstage/backend-defaults/rootHttpRouter';
import { mockServices } from '@backstage/backend-test-utils';
import { ConfigReader } from '@backstage/config';
import type {
  JsonObject,
  ModelChunk,
  ModelClient,
  ModelInput,
  ToolDescriptor,
  ToolGateway,
  ToolOutput,
} from '@kwkevinchan/ai-chat-harness';
import type { ExecutionPlan } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { createMigratedDb } from './__testUtils__';
import { AsyncTaskToolGateway } from './adapters/asyncTasks/AsyncTaskToolGateway';
import { principalFromRequest } from './adapters/backstage/principalFromRequest';
import { DelegationJweCrypto } from './adapters/delegation';
import { createRouter } from './adapters/http';
import { inputConfigOf } from './adapters/http/controllers/attachments';
import { temporalAsyncTaskPreset } from './asyncTasksConfig';
import {
  KnexAttachmentStore,
  KnexDelegationRepository,
  KnexItemLog,
  KnexModelInputLog,
  KnexQueuedMessageRepository,
  KnexRunRepository,
  KnexSessionRepository,
  KnexShareRepository,
} from './adapters/persistence';
import { createAfterRun } from './application';
import type {
  AccessControl,
  AgentCatalog,
  AuditEvent,
  AuditLog,
  BackstageUserTokenClient,
  DelegationTokenClient,
  EntityReader,
} from './application/ports';
import { ChildSessionReadOnly, type Principal } from './domain';
import { createHost } from './host';

/** Polls until `condition` holds; slower databases need more than a fixed sleep. */
async function waitFor(
  condition: () => boolean | Promise<boolean>,
  timeoutMs = 15_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting for the condition');
    }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

/** Waits until `count()` stops growing, so later index-based assertions see settled state. */
async function waitUntilStable(count: () => number): Promise<void> {
  let last = -1;
  await waitFor(async () => {
    const current = count();
    const stable = current === last;
    last = current;
    if (!stable) await new Promise(resolve => setTimeout(resolve, 200));
    return stable;
  });
}

function schemaHashOf(tool: Pick<ToolDescriptor, 'inputSchema'>): string {
  return createHash('sha256')
    .update(JSON.stringify(tool.inputSchema))
    .digest('hex');
}

function makeTool(spec: Omit<ToolDescriptor, 'schemaHash'>): ToolDescriptor {
  return { ...spec, schemaHash: schemaHashOf(spec) };
}

function makePrincipal(
  userRef: string,
  options?: { delegated?: boolean; ownershipRefs?: string[] },
): Principal {
  return {
    userRef,
    ownershipRefs: options?.ownershipRefs ?? [userRef],
    credentials: {
      $$type: '@backstage/BackstageCredentials',
      principal: { type: 'user', userEntityRef: userRef },
    } as Principal['credentials'],
    ...(options?.delegated ? { delegated: true } : {}),
  };
}

function basePlan(overrides?: Partial<ExecutionPlan>): ExecutionPlan {
  return {
    goal: 'Inspect service and comment',
    steps: [
      { id: 'step-1', title: 'Read catalog', dod: 'Entity checked' },
      { id: 'step-2', title: 'Post comment', dod: 'Ticket updated' },
    ],
    allowedTools: ['catalog:get-entity', 'jira:add-comment'],
    directWriteTools: ['jira:add-comment'],
    budget: {
      maxTotalTokens: 10_000,
      maxToolCalls: 10,
      maxSteps: 6,
      maxWallClockSeconds: 1800,
    },
    ttlSeconds: 1800,
    ...overrides,
  };
}

async function createEnv(options?: {
  runsPerUser?: number;
  maxChainsPerUser?: number;
  delegationEnabled?: boolean;
  scriptModel?: (input: ModelInput) => ModelChunk[];
  canAutoApprove?: boolean;
  proactiveReport?: boolean;
  principalResolver?: (req: express.Request) => Promise<Principal>;
  asyncTasks?: boolean;
}) {
  const db = await createMigratedDb();
  let nowMs = Date.parse('2026-06-15T10:00:00.000Z');
  const clock = {
    now: () => new Date(nowMs),
    advanceSeconds: (sec: number) => {
      nowMs += sec * 1000;
    },
  };
  let idSeq = 0;
  const ids = { next: () => `id-${++idSeq}` };
  const logger = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
  const auditEvents: AuditEvent[] = [];
  const audit: AuditLog = {
    begin: async event => {
      auditEvents.push(event);
      return { success: async () => {}, fail: async () => {} };
    },
  };
  const attachments = new KnexAttachmentStore(db, clock, ids);
  const sessions = new KnexSessionRepository(
    db,
    clock,
    ids,
    logger,
    attachments,
  );
  const runsPerUser = options?.runsPerUser ?? 5;
  const runs = new KnexRunRepository(db, clock, ids, {
    runsPerUser,
    approvalTimeoutSeconds: 300,
  });
  const items = new KnexItemLog(db, clock);
  const queue = new KnexQueuedMessageRepository(db, clock, ids, {
    runsPerUser,
  });
  const shares = new KnexShareRepository(db, clock, ids);
  const modelInputs = new KnexModelInputLog(db, clock);
  const entities: EntityReader = { read: async () => undefined };

  const access: AccessControl = {
    canReadSession: async ({ session, principal }) => {
      if (session.ownerRef === principal.userRef) return true;
      const full = await sessions.get(session.id);
      if (full?.parentSessionId !== undefined) return false;
      const list = await shares.listBySession(session.id);
      return list.some(s => !s.revokedAt && s.subjectRef === principal.userRef);
    },
    canCancelRun: async ({ session, principal }) =>
      session.ownerRef === principal.userRef,
    usableToolsets: async ({ toolsetIds }) => [...toolsetIds],
    canAutoApproveDelegation: async () => options?.canAutoApprove ?? false,
  };

  const agents: AgentCatalog = {
    defaultAgentId: () => 'default',
    listAgents: async () => [
      {
        id: 'default',
        name: 'Default',
        description: 'Default agent',
        systemPrompt: 'You are helpful.',
        skills: [],
      },
    ],
    agent: async () => ({
      id: 'default',
      name: 'Default',
      description: 'Default agent',
      systemPrompt: 'You are helpful.',
      skills: [],
    }),
    toolsets: async () => [],
    policy: async () => ({
      byTool: { 'admin:wipe': 'deny' },
    }),
  };

  const toolList: ToolDescriptor[] = [
    makeTool({
      id: 'catalog:get-entity',
      description: 'Read entity',
      readOnly: true,
      inputSchema: { type: 'object' },
    }),
    makeTool({
      id: 'jira:add-comment',
      description: 'Add comment',
      readOnly: false,
      inputSchema: { type: 'object' },
    }),
    makeTool({
      id: 'github:create-pr',
      description: 'Create PR',
      readOnly: false,
      inputSchema: { type: 'object' },
    }),
    makeTool({
      id: 'temporal:describe-workflow',
      description: 'Read a workflow',
      readOnly: true,
      inputSchema: { type: 'object' },
    }),
    makeTool({
      id: 'admin:wipe',
      description: 'Admin wipe',
      readOnly: false,
      inputSchema: { type: 'object' },
    }),
    ...(options?.asyncTasks
      ? [
          makeTool({
            id: 'temporal:start-workflow',
            description: 'Start a Temporal workflow',
            readOnly: false,
            inputSchema: { type: 'object' },
          }),
          makeTool({
            id: 'temporal:get-workflow',
            description: 'Get a Temporal workflow',
            readOnly: true,
            inputSchema: { type: 'object' },
          }),
        ]
      : []),
  ];

  const invokedCalls: Array<{
    toolId: string;
    input: unknown;
    principal: Principal;
  }> = [];
  const innerTools: ToolGateway = {
    list: async () => toolList,
    validate: async (_id, input) => ({ valid: true, input }),
    execute: async (call, ctx): Promise<ToolOutput> => {
      invokedCalls.push({
        toolId: call.toolId,
        input: call.input,
        principal: ctx.principal as Principal,
      });
      if (call.toolId === 'temporal:start-workflow') {
        const workflowId =
          typeof call.input.workflowId === 'string'
            ? call.input.workflowId
            : 'wf-1';
        return {
          status: 'ok',
          output: {
            workflowId,
            runId: 'run-1',
            namespace: 'default',
            workflowUrl: `https://temporal.example/${workflowId}`,
          },
        };
      }
      return { status: 'ok', output: { ok: true, toolId: call.toolId } };
    },
  };
  const tools: ToolGateway = options?.asyncTasks
    ? new AsyncTaskToolGateway({
        inner: innerTools,
        sources: [{ id: 'temporal', ...temporalAsyncTaskPreset() }],
        items,
        audit,
        clock,
        logger,
        policy: () => agents.policy(),
      })
    : innerTools;

  const defaultDraftJson = JSON.stringify(
    basePlan({
      allowedTools: ['catalog:get-entity'],
      directWriteTools: [],
      budget: {
        maxTotalTokens: 5000,
        maxToolCalls: 5,
        maxSteps: 3,
        maxWallClockSeconds: 600,
      },
      ttlSeconds: 600,
    }),
  );

  const model: ModelClient = {
    capabilities: { images: false, reasoning: false, parallelToolCalls: false },
    async *stream(input: ModelInput) {
      if (options?.scriptModel) {
        for (const ev of options.scriptModel(input)) {
          yield ev;
        }
        return;
      }
      yield { type: 'text', text: defaultDraftJson };
      yield { type: 'usage', inputTokens: 10, outputTokens: 20 };
    },
  };

  const delegationRepo = new KnexDelegationRepository(db);
  const crypto = new DelegationJweCrypto(Buffer.alloc(32, 0x44));
  let exchSeq = 0;
  const tokenClient: DelegationTokenClient = {
    defaultClientId: 'ai-chat-delegation',
    exchangeFromSubject: async () => {
      exchSeq += 1;
      return {
        accessToken: `kc-access-${exchSeq}`,
        refreshToken: `kc-refresh-${exchSeq}`,
        accessExpiresAt: new Date(nowMs + 300_000),
        sid: `sid-${exchSeq}`,
      };
    },
    refresh: async () => ({
      accessToken: 'kc-refreshed',
      refreshToken: 'kc-refreshed-rt',
      accessExpiresAt: new Date(nowMs + 300_000),
      sid: 'sid-1',
    }),
    revoke: async () => {},
  };
  const backstageTokenClient: BackstageUserTokenClient = {
    exchangeForBackstageUserToken: async () => ({
      token: 'bs-delegated-token',
      expiresAt: new Date(nowMs + 600_000),
      userEntityRef: 'user:default/alice',
    }),
  };

  const delegationNotifier = {
    notifyDelegationExpired: jest.fn(async () => {}),
  };

  const host = createHost({
    items,
    sessions,
    runs,
    queue,
    agents,
    entities,
    attachments,
    shares,
    modelInputs,
    access,
    tools,
    model,
    audit,
    clock,
    ids,
    logger,
    delegationNotifier,
    retentionDays: 1,
    settings: {
      limits: {
        maxSteps: 10,
        maxToolCallsPerRun: 20,
        runTimeoutSeconds: 60,
        maxToolCallsPerStep: 5,
        readConcurrency: 2,
        toolTimeoutSeconds: 30,
      },
      budget: {
        tokenBudget: 8000,
        keepRecentSteps: 4,
        tokensPerImage: 1000,
        maxImageBytesPerInput: 1024 * 1024,
      },
    },
    ...(options?.delegationEnabled !== false && {
      delegation: {
        repository: delegationRepo,
        crypto,
        tokenClient,
        backstageTokenClient,
        maxChainsPerUser: options?.maxChainsPerUser ?? 2,
        maxDepth: 2,
        maxStepsPerChain: 10,
        defaultPlanTtlSeconds: 7200,
        renewBeforeIdleSeconds: 900,
        backstageTokenBufferSeconds: 30,
        toolCategories: {
          'jira:add-comment': 'comment',
          'github:create-pr': 'pr',
        },
        deny: ['admin:wipe'],
        upperBound: {
          allowedTools: ['catalog:*', 'jira:add-comment', 'github:create-pr'],
          directWriteTools: ['jira:add-comment'],
          maxPlanTtlSeconds: 7200,
          budget: {
            maxTotalTokens: 50_000,
            maxToolCalls: 20,
            maxSteps: 10,
            maxWallClockSeconds: 3600,
          },
        },
        autoApprove: {
          allowedTools: ['catalog:get-entity'],
          directWriteTools: [],
          maxPlanTtlSeconds: 3600,
          maxBudget: {
            maxTotalTokens: 10_000,
            maxToolCalls: 10,
            maxSteps: 5,
            maxWallClockSeconds: 1800,
          },
        },
        circuitBreaker: { maxBlockedCalls: 3, autoApproveCooldownHours: 24 },
        pendingActionTtlSeconds: 86_400,
        ...(options?.proactiveReport && {
          proactiveReport: {
            enabled: true,
            ssoSessionMaxSeconds: 36_000,
            watchMaxAgeSeconds: 7 * 86_400,
            rebuildStatusInput: (
              _sourceId: string,
              taskId: string,
              taskIds: Readonly<Record<string, string>>,
            ) => ({
              namespace: 'default',
              workflowId: taskId,
              runId: taskIds.runId ?? 'run-1',
            }),
          },
        }),
        resolveDelegatedPrincipal: async () =>
          makePrincipal('user:default/alice', { delegated: true }),
      },
    }),
  });

  const router = createRouter({
    principal: async req => {
      if (options?.principalResolver) {
        return options.principalResolver(req);
      }
      const userRef = req.header('x-test-user') ?? 'user:default/alice';
      const delegated = req.header('x-test-delegated') === 'true';
      return makePrincipal(userRef, { delegated });
    },
    useCases: host.useCases,
    inputConfig: inputConfigOf({
      images: {
        enabled: false,
        maxPerMessage: 4,
        maxBytes: 1024,
        maxBytesPerInput: 2048,
        maxPendingPerSession: 4,
      },
      insertMaxPerRun: 5,
      queueMaxMessages: 5,
      references: { maxPerMessage: 5 },
      context: { tokenBudget: 8000 },
      models: [],
      agentModels: {},
      defaultAgentId: 'default',
      delegation: { enabled: options?.delegationEnabled !== false },
    }),
    logger,
  });

  const app = express();
  app.use('/api/ai-chat', router);
  app.use(
    MiddlewareFactory.create({
      config: mockServices.rootConfig(),
      logger: mockServices.logger.mock(),
    }).error(),
  );

  return {
    db,
    app,
    host,
    clock,
    sessions,
    runs,
    items,
    queue,
    shares,
    delegationRepo,
    auditEvents,
    invokedCalls,
    delegationNotifier,
  };
}

describe('delegated sub-sessions, report runs, quota queuing, and fork boundary', () => {
  it('migrates up -> down -> up cleanly on SQLite with foreign keys enabled and pre-existing rows', async () => {
    const db = knex({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
      pool: {
        afterCreate: (
          conn: { pragma: (sql: string) => void },
          done: (err?: Error | null) => void,
        ) => {
          conn.pragma('foreign_keys = ON');
          done(null);
        },
      },
    });
    try {
      const dir = path.resolve(__dirname, '../migrations');
      await db.migrate.latest({ directory: dir });
      const now = new Date().toISOString();
      await db('sessions').insert({
        id: 's-keep',
        owner_ref: 'user:default/alice',
        agent_id: 'default',
        enabled_toolsets: '[]',
        pinned: false,
        created_at: now,
        updated_at: now,
      });
      await db('runs').insert({
        id: 'r-keep',
        session_id: 's-keep',
        status: 'completed',
        steps_used: 1,
        tool_calls_used: 0,
        elapsed_seconds: 1,
        cancel_requested: false,
        started_at: now,
        ended_at: now,
        run_kind: 'user',
      });

      await db.migrate.down({ directory: dir });
      expect(
        await db('sessions').where({ id: 's-keep' }).first(),
      ).toBeDefined();
      expect(await db('runs').where({ id: 'r-keep' }).first()).toBeDefined();
      expect(await db.raw('PRAGMA foreign_key_check')).toEqual([]);

      await db.migrate.latest({ directory: dir });
      expect(await db.raw('PRAGMA foreign_key_check')).toEqual([]);
      const migratedRun = await db('runs').where({ id: 'r-keep' }).first();
      expect(migratedRun.run_kind).toBe('user');
    } finally {
      await db.destroy();
    }
  });

  async function appendUserMsg(
    env: Awaited<ReturnType<typeof createEnv>>,
    sessionId: string,
    text: string,
  ) {
    const r = await env.runs.start(sessionId);
    await env.items.append(
      sessionId,
      [{ kind: 'user_message', text }],
      r.fence,
    );
    await env.runs.transition(r.id, 'completed', {
      leaseOwner: r.fence.leaseOwner,
    });
  }

  async function finishRun(
    env: Awaited<ReturnType<typeof createEnv>>,
    run: { id: string; fence: { leaseOwner: string } },
  ) {
    await env.runs.transition(run.id, 'completed', {
      leaseOwner: run.fence.leaseOwner,
    });
  }

  it('refuses to draft from messages copied by a fork until the fork owner sends a new message', async () => {
    let modelCalls = 0;
    const draftJson = JSON.stringify(
      basePlan({
        allowedTools: ['catalog:get-entity'],
        directWriteTools: [],
        budget: {
          maxTotalTokens: 5000,
          maxToolCalls: 5,
          maxSteps: 3,
          maxWallClockSeconds: 600,
        },
        ttlSeconds: 600,
      }),
    );
    const env = await createEnv({
      canAutoApprove: true,
      scriptModel: () => {
        modelCalls += 1;
        return [
          { type: 'text', text: draftJson },
          { type: 'usage', inputTokens: 10, outputTokens: 20 },
        ];
      },
    });
    try {
      const alice = makePrincipal('user:default/alice');
      const bob = makePrincipal('user:default/bob');
      const aliceSession = await env.sessions.create({
        ownerRef: alice.userRef,
        agentId: 'default',
        enabledToolsets: [],
      });
      await appendUserMsg(
        env,
        aliceSession.id,
        'Check catalog entity for payments',
      );
      await env.shares.add({
        sessionId: aliceSession.id,
        createdBy: alice.userRef,
        subjectRef: bob.userRef,
        upToSeq: 1,
      });

      const bobFork = await env.host.useCases.forkSession.execute({
        principal: bob,
        sessionId: aliceSession.id,
      });
      expect(bobFork.forkedCopiedUpToSeq).toBe(1);

      await env.sessions.update(bobFork.id, { autoApproveDelegation: true });

      // Drafting without a message of his own would read Alice's copied text.
      const firstProposal = await request(env.app)
        .post(`/api/ai-chat/sessions/${bobFork.id}/delegations/draft`)
        .set('x-test-user', bob.userRef)
        .set('AI-Chat-IdP-Token', 'idp-bob')
        .send({});
      expect(firstProposal.status).toBe(400);
      expect(firstProposal.body.error.name).toBe(
        'DelegationDraftUserMessageMissing',
      );
      expect(modelCalls).toBe(0);
      const drafts = await request(env.app)
        .get(`/api/ai-chat/sessions/${bobFork.id}/delegations/drafts`)
        .set('x-test-user', bob.userRef);
      expect(drafts.status).toBe(200);
      expect(drafts.body.items).toEqual([]);

      // Once Bob sends his own message after forkedCopiedUpToSeq, drafting
      // works as before and auto-approval applies.
      await appendUserMsg(env, bobFork.id, 'Now check payments entity for me');
      const secondProposal = await request(env.app)
        .post(`/api/ai-chat/sessions/${bobFork.id}/delegations/draft`)
        .set('x-test-user', bob.userRef)
        .set('AI-Chat-IdP-Token', 'idp-bob')
        .send({});
      expect(secondProposal.status).toBe(201);
      expect(secondProposal.body.mode).toBe('auto_approved');
      expect(secondProposal.body.status).toBe('active');
      expect(modelCalls).toBeGreaterThanOrEqual(1);
    } finally {
      await env.db.destroy();
    }
  });

  it('enforces Design Draft E sub-session isolation, read-only guards, sharee denial, fork skipping, bottom-up delete, and expired export', async () => {
    const env = await createEnv();
    try {
      const alice = makePrincipal('user:default/alice');
      const bob = makePrincipal('user:default/bob');
      const parent = await env.sessions.create({
        ownerRef: alice.userRef,
        agentId: 'default',
        entityRef: 'component:default/payments',
        title: 'Main ops thread',
        enabledToolsets: [],
      });
      const child = await env.sessions.create({
        ownerRef: alice.userRef,
        agentId: 'default',
        entityRef: 'component:default/payments',
        title: 'Subagent task',
        enabledToolsets: [],
        parentSessionId: parent.id,
      });

      // Hidden from list, search, and entity filter.
      const listed = await request(env.app)
        .get(
          '/api/ai-chat/sessions?q=Subagent&entityRef=component:default/payments',
        )
        .set('x-test-user', alice.userRef);
      expect(listed.status).toBe(200);
      expect(listed.body.items.map((s: { id: string }) => s.id)).toEqual([]);

      const allListed = await request(env.app)
        .get('/api/ai-chat/sessions')
        .set('x-test-user', alice.userRef);
      expect(allListed.body.items.map((s: { id: string }) => s.id)).toEqual([
        parent.id,
      ]);

      // Mutations on child session fail with 400 ChildSessionReadOnly.
      await expect(
        env.host.useCases.updateSession.execute({
          principal: alice,
          sessionId: child.id,
          patch: { title: 'Renamed' },
        }),
      ).rejects.toThrow(ChildSessionReadOnly);
      await expect(
        env.host.useCases.deleteSession.execute({
          principal: alice,
          sessionId: child.id,
        }),
      ).rejects.toThrow(ChildSessionReadOnly);
      const forkChildRes = await request(env.app)
        .post(`/api/ai-chat/sessions/${child.id}/fork`)
        .set('x-test-user', alice.userRef)
        .send({});
      expect(forkChildRes.status).toBe(400);
      expect(forkChildRes.body.error.name).toBe('ChildSessionReadOnly');

      // Sharee of parent gets 404 on child session; owner reads child read-only.
      await env.shares.add({
        sessionId: parent.id,
        createdBy: alice.userRef,
        subjectRef: bob.userRef,
      });
      const bobReadChild = await request(env.app)
        .get(`/api/ai-chat/sessions/${child.id}`)
        .set('x-test-user', bob.userRef);
      expect(bobReadChild.status).toBe(404);

      const aliceReadChild = await request(env.app)
        .get(`/api/ai-chat/sessions/${child.id}`)
        .set('x-test-user', alice.userRef);
      expect(aliceReadChild.status).toBe(200);
      expect(aliceReadChild.body.session.parentSessionId).toBe(parent.id);
      expect(aliceReadChild.body.shared).toBeUndefined();

      // Forking parent does not copy child sessions.
      const forkedParent = await env.host.useCases.forkSession.execute({
        principal: alice,
        sessionId: parent.id,
      });
      const forkedChildren = await env.sessions.listChildSessions?.(
        forkedParent.id,
      );
      expect(forkedChildren ?? []).toEqual([]);

      // Delete parent blocks when child has an active run, then deletes bottom-up once idle.
      const childRun = await env.runs.start(child.id, {
        runKind: 'delegated_child',
      });
      const blockedDel = await request(env.app)
        .delete(`/api/ai-chat/sessions/${parent.id}`)
        .set('x-test-user', alice.userRef);
      expect(blockedDel.status).toBe(409);

      await finishRun(env, childRun);

      // Expired purge exports parent with childSessions.
      const oldIso = '2026-01-01T00:00:00.000Z';
      await env
        .db('sessions')
        .whereIn('id', [parent.id, child.id])
        .update({ updated_at: oldIso });
      const exported: unknown[] = [];
      const purged = await env.sessions.purgeExpired(
        new Date('2026-06-01T00:00:00.000Z'),
        async payload => {
          exported.push(payload);
          return 's3://bucket/expired-key';
        },
      );
      expect(purged).toBe(1);
      expect(exported).toHaveLength(1);
      expect(
        (exported[0] as { childSessions?: Array<{ session: { id: string } }> })
          .childSessions?.[0].session.id,
      ).toBe(child.id);
      expect(
        await env.db('sessions').where({ id: parent.id }).first(),
      ).toBeUndefined();
      expect(
        await env.db('sessions').where({ id: child.id }).first(),
      ).toBeUndefined();
    } finally {
      await env.db.destroy();
    }
  });

  it('executes child run with evaluator + usage tracking, blocks report inserts with 409, queues reports behind user runs, pauses queue after delegated runs, cancels on invalidation, and enforces 2-chain FIFO quota', async () => {
    let modelTurn = 0;
    const env = await createEnv({
      runsPerUser: 1,
      maxChainsPerUser: 2,
      scriptModel: input => {
        const last = input.messages[input.messages.length - 1];
        const text =
          typeof last?.content === 'string'
            ? last.content
            : JSON.stringify(last?.content ?? '');
        if (text.includes('Execute delegated goal:')) {
          modelTurn += 1;
          if (modelTurn === 1) {
            return [
              {
                type: 'tool_call',
                modelCallId: 'tc-read',
                toolId: 'catalog:get-entity',
                input: {},
              },
              {
                type: 'tool_call',
                modelCallId: 'tc-write',
                toolId: 'jira:add-comment',
                input: {},
              },
              {
                type: 'tool_call',
                modelCallId: 'tc-oop',
                toolId: 'github:create-pr',
                input: {},
              },
              {
                type: 'tool_call',
                modelCallId: 'tc-deny',
                toolId: 'admin:wipe',
                input: {},
              },
              { type: 'usage', inputTokens: 100, outputTokens: 50 },
            ];
          }
          return [
            { type: 'text', text: 'Child finished inspecting and commenting.' },
            { type: 'usage', inputTokens: 40, outputTokens: 20 },
          ];
        }
        return [
          { type: 'text', text: 'Summary: delegated task finished.' },
          { type: 'usage', inputTokens: 30, outputTokens: 10 },
        ];
      },
    });
    try {
      const alice = makePrincipal('user:default/alice');
      const main = await env.sessions.create({
        ownerRef: alice.userRef,
        agentId: 'default',
        enabledToolsets: [],
      });
      const other = await env.sessions.create({
        ownerRef: alice.userRef,
        agentId: 'default',
        enabledToolsets: [],
      });

      const defaultBudget = basePlan().budget;
      // Issue 3 subagent chains: 3rd must queue with queuedAheadCount === 2.
      const g1 = await env.host.delegation!.grants.issueGrant({
        rootSessionId: main.id,
        ownerRef: alice.userRef,
        subjectToken: 'idp-1',
        useCase: 'subagent',
        approvalMode: 'manual',
        budget: defaultBudget,
        planJson: JSON.stringify(basePlan({ goal: 'Chain 1' })),
        expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
        circuitBreakerLimit: 3,
        maxActiveSubagentChainsPerUser: 2,
      });
      const g2 = await env.host.delegation!.grants.issueGrant({
        rootSessionId: main.id,
        ownerRef: alice.userRef,
        subjectToken: 'idp-2',
        useCase: 'subagent',
        approvalMode: 'manual',
        budget: defaultBudget,
        planJson: JSON.stringify(basePlan({ goal: 'Chain 2' })),
        expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
        circuitBreakerLimit: 3,
        maxActiveSubagentChainsPerUser: 2,
      });
      const g3 = await env.host.delegation!.grants.issueGrant({
        rootSessionId: main.id,
        ownerRef: alice.userRef,
        subjectToken: 'idp-3',
        useCase: 'subagent',
        approvalMode: 'manual',
        budget: defaultBudget,
        planJson: JSON.stringify(basePlan({ goal: 'Chain 3' })),
        expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
        circuitBreakerLimit: 3,
        maxActiveSubagentChainsPerUser: 2,
      });
      // proactive_report does NOT count toward the 2-chain subagent quota.
      const proactive = await env.host.delegation!.grants.issueGrant({
        rootSessionId: main.id,
        ownerRef: alice.userRef,
        subjectToken: 'idp-p',
        useCase: 'proactive_report',
        approvalMode: 'fixed_template',
        budget: defaultBudget,
        planJson: JSON.stringify(
          basePlan({
            goal: 'Proactive check',
            allowedTools: ['catalog:get-entity'],
            directWriteTools: [],
          }),
        ),
        expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
        circuitBreakerLimit: 3,
        maxActiveSubagentChainsPerUser: 2,
      });

      expect(g1.chain.status).toBe('active');
      expect(g2.chain.status).toBe('active');
      expect(g3.chain.status).toBe('queued');
      expect(g3.queuedAheadCount).toBe(2);
      expect(proactive.chain.status).toBe('active');

      // Start an active interactive user run on `main` (runsPerUser = 1).
      const userRun = await env.runs.start(main.id, { runKind: 'user' });
      // Child delegation runs even while userRun occupies runsPerUser = 1.
      const started = await env.host.delegation!.executor!.runChildDelegation(
        g1.delegation.id,
      );
      expect(started).toBe('started');
      await waitFor(async () => {
        const c = await env.delegationRepo.getChain(g1.chain.id);
        return c!.usedSteps >= 2;
      });

      // Verify evaluator outcomes & owner delegated credentials (not service).
      expect(env.invokedCalls.map(c => c.toolId)).toEqual([
        'catalog:get-entity',
        'jira:add-comment',
      ]);
      expect(env.invokedCalls.every(c => c.principal.delegated === true)).toBe(
        true,
      );
      expect(
        env.auditEvents.filter(e => e.eventId === 'delegation-direct-write'),
      ).toHaveLength(1);
      expect(
        env.auditEvents.some(
          e =>
            e.eventId === 'delegation-run-start' &&
            e.runKind === 'delegated_child' &&
            e.delegationId === g1.delegation.id,
        ),
      ).toBe(true);

      const pendingForChain = await env.delegationRepo.listPendingActions({
        rootSessionId: main.id,
        ownerRef: alice.userRef,
        status: 'pending',
        nowIso: env.clock.now().toISOString(),
      });
      expect(
        pendingForChain
          .filter(p => p.chainId === g1.chain.id)
          .map(p => p.toolId),
      ).toEqual(['github:create-pr']);

      const updatedChain1 = await env.delegationRepo.getChain(g1.chain.id);
      expect(updatedChain1!.usedTotalTokens).toBeGreaterThan(0);
      expect(updatedChain1!.usedSteps).toBe(2);

      // Report run must NOT interrupt active user run on `main`; it stays pending.
      const reportAttempt =
        await env.host.delegation!.executor!.runReportDelegation(
          g1.delegation.id,
        );
      expect(reportAttempt).toBe('retry');

      // Active delegated_child run does not block user from starting a user run once `userRun` ends.
      await finishRun(env, userRun);

      // Verify InsertMessage & QueueService.insert reject delegated_report runs with 409 DelegatedReportInProgress.
      const manualReportRun = await env.runs.start(main.id, {
        runKind: 'delegated_report',
        delegationId: g1.delegation.id,
      });
      const insertRes = await request(env.app)
        .post(
          `/api/ai-chat/sessions/${main.id}/runs/${manualReportRun.id}/messages`,
        )
        .set('x-test-user', alice.userRef)
        .send({ text: 'interrupt report' });
      expect(insertRes.status).toBe(409);
      expect(insertRes.body.error.name).toBe('DelegatedReportInProgress');

      const queuedItem = await env.queue.add(
        main.id,
        { text: 'wait my turn' },
        { max: 5 },
      );
      const promoteQueuedRes = await request(env.app)
        .post(`/api/ai-chat/sessions/${main.id}/queue/${queuedItem.id}/insert`)
        .set('x-test-user', alice.userRef)
        .send({ runId: manualReportRun.id });
      expect(promoteQueuedRes.status).toBe(409);
      expect(promoteQueuedRes.body.error.name).toBe(
        'DelegatedReportInProgress',
      );

      // While delegated_report runs, user can still start a user run in `other` even with runsPerUser = 1.
      const otherUserRun = await env.runs.start(other.id, { runKind: 'user' });
      expect(otherUserRun.runKind).toBe('user');
      await finishRun(env, otherUserRun);
      await finishRun(env, manualReportRun);

      // Now redispatch a step on g1 while reporting.
      const redispatched = await env.host.delegation!.executor!.redispatchStep({
        reportingDelegationId: g1.delegation.id,
        stepId: 'step-1',
        reason: 'Needs recheck',
        narrowedInstruction: 'Re-read catalog entity',
      });
      expect(redispatched.ok).toBe(true);
      expect(
        env.auditEvents.find(e => e.eventId === 'delegation-redispatch'),
      ).toMatchObject({ stepId: 'step-1', usedSteps: expect.any(Number) });

      // Invalidation cancels an active child run on g2.
      const g2Child = await env.sessions.create({
        ownerRef: alice.userRef,
        agentId: 'default',
        enabledToolsets: [],
        parentSessionId: main.id,
        delegationId: g2.delegation.id,
      });
      await env.delegationRepo.attachChildSession?.(
        g2.delegation.id,
        g2Child.id,
      );
      const g2ActiveRun = await env.runs.start(g2Child.id, {
        runKind: 'delegated_child',
        delegationId: g2.delegation.id,
      });
      await env.host.delegation!.grants.revokeChain({
        chainId: g2.chain.id,
        status: 'cancelled',
        endReason: 'invalidated_test',
      });
      const g2RunAfterRevoke = await env.runs.get(g2ActiveRun.id);
      expect(g2RunAfterRevoke.cancelRequested).toBe(true);
      await finishRun(env, g2ActiveRun);

      // List & verify stopping g2 already promoted g3.
      const listRes = await request(env.app)
        .get(`/api/ai-chat/sessions/${main.id}/delegations`)
        .set('x-test-user', alice.userRef);
      expect(listRes.status).toBe(200);
      // Three subagent chains; the proactive-report chain is not listed.
      expect(listRes.body.items.length).toBe(3);

      const stopRes = await request(env.app)
        .post(
          `/api/ai-chat/sessions/${main.id}/delegations/${g2.chain.id}/stop`,
        )
        .set('x-test-user', alice.userRef)
        .send({});
      expect(stopRes.status).toBe(200);
      expect(stopRes.body.chain.status).toBe('cancelled');

      await new Promise(resolve => setTimeout(resolve, 100));
      const g3After = await env.delegationRepo.getChain(g3.chain.id);
      expect(['active', 'reporting', 'completed']).toContain(g3After!.status);

      // Verify unknown chain returns 404.
      const missingRes = await request(env.app)
        .post(`/api/ai-chat/sessions/${main.id}/delegations/no-such-chain/stop`)
        .set('x-test-user', alice.userRef)
        .send({});
      expect(missingRes.status).toBe(404);
      expect(missingRes.body.error.name).toBe('DelegationChainNotFound');
    } finally {
      await env.db.destroy();
    }
  });

  it('expires a queued chain without writing an ItemLog item', async () => {
    const env = await createEnv({
      maxChainsPerUser: 2,
    });
    try {
      const alice = makePrincipal('user:default/alice');
      const main = await env.sessions.create({
        ownerRef: alice.userRef,
        agentId: 'default',
        enabledToolsets: [],
      });
      const defaultBudget = basePlan().budget;
      const g1 = await env.host.delegation!.grants.issueGrant({
        rootSessionId: main.id,
        ownerRef: alice.userRef,
        subjectToken: 'idp-exp-1',
        useCase: 'subagent',
        approvalMode: 'manual',
        budget: defaultBudget,
        planJson: JSON.stringify(basePlan({ goal: 'Active 1' })),
        expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
        circuitBreakerLimit: 3,
        maxActiveSubagentChainsPerUser: 2,
      });
      const g2 = await env.host.delegation!.grants.issueGrant({
        rootSessionId: main.id,
        ownerRef: alice.userRef,
        subjectToken: 'idp-exp-2',
        useCase: 'subagent',
        approvalMode: 'manual',
        budget: defaultBudget,
        planJson: JSON.stringify(basePlan({ goal: 'Active 2' })),
        expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
        circuitBreakerLimit: 3,
        maxActiveSubagentChainsPerUser: 2,
      });
      expect(g1.chain.status).toBe('active');
      expect(g2.chain.status).toBe('active');

      const beforeItems = (await env.items.read(main.id)).length;
      const queued = await env.host.delegation!.grants.issueGrant({
        rootSessionId: main.id,
        ownerRef: alice.userRef,
        subjectToken: 'idp-exp-q',
        useCase: 'subagent',
        approvalMode: 'manual',
        budget: defaultBudget,
        planJson: JSON.stringify(basePlan({ goal: 'Expiring queued' })),
        expiresAt: new Date(env.clock.now().getTime() + 60_000).toISOString(),
        circuitBreakerLimit: 3,
        maxActiveSubagentChainsPerUser: 2,
      });
      expect(queued.chain.status).toBe('queued');
      env.clock.advanceSeconds(120);
      const tick = await env.host.delegation!.scheduler!.tick();
      expect(tick.expiredQueued).toBe(1);
      const queuedAfter = await env.delegationRepo.getChain(queued.chain.id);
      expect(queuedAfter!.status).toBe('expired');
      expect(queuedAfter!.endReason).toBe('queued_expired');
      expect((await env.items.read(main.id)).length).toBe(beforeItems);
    } finally {
      await env.db.destroy();
    }
  });

  it('pauses queued user messages with reason credentials after a delegated report run ends', async () => {
    const env = await createEnv();
    try {
      const alice = makePrincipal('user:default/alice');
      const main = await env.sessions.create({
        ownerRef: alice.userRef,
        agentId: 'default',
        enabledToolsets: [],
      });
      const reportRun = await env.runs.start(main.id, {
        runKind: 'delegated_report',
      });
      await env.queue.add(main.id, { text: 'next question' }, { max: 5 });
      await finishRun(env, reportRun);

      const afterRun = createAfterRun({
        queue: env.queue,
        startNext: { execute: jest.fn() } as never,
        supervisor: env.host.supervisor,
        clock: env.clock,
        settings: {
          limits: {
            maxSteps: 10,
            maxToolCallsPerRun: 20,
            runTimeoutSeconds: 60,
            maxToolCallsPerStep: 5,
            readConcurrency: 2,
            toolTimeoutSeconds: 30,
          },
          budget: {
            tokenBudget: 8000,
            keepRecentSteps: 4,
            tokensPerImage: 1000,
            maxImageBytesPerInput: 1024 * 1024,
          },
        },
        logger: {
          debug: jest.fn(),
          info: jest.fn(),
          warn: jest.fn(),
          error: jest.fn(),
        },
      });

      const state = await afterRun({
        run: reportRun,
        outcome: { status: 'completed' },
        principal: makePrincipal(alice.userRef, { delegated: true }),
      });
      expect(state.paused).toBe(true);
      expect(state.pausedReason).toBe('credentials');
    } finally {
      await env.db.destroy();
    }
  });

  it('charges chain usedSteps per completed plan step, not per model turn', async () => {
    let modelTurns = 0;
    const env = await createEnv({
      scriptModel: () => {
        modelTurns += 1;
        if (modelTurns <= 3) {
          return [
            {
              type: 'tool_call',
              modelCallId: `m-${modelTurns}`,
              toolId: 'catalog:get-entity',
              input: {},
            },
            { type: 'usage', inputTokens: 10, outputTokens: 5 },
          ];
        }
        return [
          { type: 'text', text: 'Completed 1 plan step across 4 model turns.' },
          { type: 'usage', inputTokens: 10, outputTokens: 5 },
        ];
      },
    });
    try {
      const alice = makePrincipal('user:default/alice');
      const main = await env.sessions.create({
        ownerRef: alice.userRef,
        agentId: 'default',
        enabledToolsets: [],
      });
      const plan = basePlan({
        steps: [basePlan().steps[0]],
        allowedTools: ['catalog:get-entity'],
        directWriteTools: [],
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 2,
          maxWallClockSeconds: 1800,
        },
      });
      const issued = await env.host.delegation!.grants.issueGrant({
        rootSessionId: main.id,
        ownerRef: alice.userRef,
        subjectToken: 'idp-steps',
        useCase: 'subagent',
        approvalMode: 'manual',
        budget: plan.budget,
        planJson: JSON.stringify(plan),
        expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
        circuitBreakerLimit: 3,
        maxActiveSubagentChainsPerUser: 2,
      });

      const started = await env.host.delegation!.executor!.runChildDelegation(
        issued.delegation.id,
      );
      expect(started).toBe('started');
      await waitFor(async () => {
        const c = await env.delegationRepo.getChain(issued.chain.id);
        return c!.usedSteps >= 1;
      });

      expect(modelTurns).toBeGreaterThanOrEqual(4);
      expect(env.invokedCalls.map(c => c.toolId)).toEqual([
        'catalog:get-entity',
        'catalog:get-entity',
        'catalog:get-entity',
      ]);
      const chainAfter = await env.delegationRepo.getChain(issued.chain.id);
      expect(chainAfter!.blockedCallsCount).toBe(0);
      expect(chainAfter!.trippedAt).toBeUndefined();
      // 1-step plan counts as 1 step (leaving 1 step for redispatch), not 4 model turns.
      expect(chainAfter!.usedSteps).toBe(1);
    } finally {
      await env.db.destroy();
    }
  });

  it('lets a child run call tools after redispatch brings used_steps up to max_steps without raising the breaker', async () => {
    let modelTurns = 0;
    const env = await createEnv({
      scriptModel: () => {
        modelTurns += 1;
        if (modelTurns === 1) {
          return [
            {
              type: 'tool_call',
              modelCallId: 'm-1',
              toolId: 'catalog:get-entity',
              input: {},
            },
            { type: 'usage', inputTokens: 10, outputTokens: 5 },
          ];
        }
        return [
          { type: 'text', text: 'Done.' },
          { type: 'usage', inputTokens: 10, outputTokens: 5 },
        ];
      },
    });
    try {
      const alice = makePrincipal('user:default/alice');
      const main = await env.sessions.create({
        ownerRef: alice.userRef,
        agentId: 'default',
        enabledToolsets: [],
      });
      const plan = basePlan({
        steps: [basePlan().steps[0]],
        allowedTools: ['catalog:get-entity'],
        directWriteTools: [],
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 2,
          maxWallClockSeconds: 1800,
        },
      });
      const issued = await env.host.delegation!.grants.issueGrant({
        rootSessionId: main.id,
        ownerRef: alice.userRef,
        subjectToken: 'idp-budget-steps',
        useCase: 'subagent',
        approvalMode: 'manual',
        budget: plan.budget,
        planJson: JSON.stringify(plan),
        expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
        circuitBreakerLimit: 3,
        maxActiveSubagentChainsPerUser: 2,
      });
      // The first step is done and the redispatch took the second one:
      // used_steps == max_steps while the redispatched child still has to run.
      await env.delegationRepo.recordChainUsage({
        chainId: issued.chain.id,
        stepsDelta: 2,
        nowIso: env.clock.now().toISOString(),
      });
      const before = await env.delegationRepo.getChain(issued.chain.id);
      expect(before!.usedSteps).toBe(before!.maxSteps);

      const started = await env.host.delegation!.executor!.runChildDelegation(
        issued.delegation.id,
      );
      expect(started).toBe('started');
      await waitFor(async () => {
        const c = await env.delegationRepo.getChain(issued.chain.id);
        return c!.usedSteps >= 3;
      });

      expect(env.invokedCalls.map(c => c.toolId)).toEqual([
        'catalog:get-entity',
      ]);
      const after = await env.delegationRepo.getChain(issued.chain.id);
      expect(after!.blockedCallsCount).toBe(0);
      expect(after!.trippedAt).toBeUndefined();
      expect(after!.usedToolCalls).toBe(1);
    } finally {
      await env.db.destroy();
    }
  });

  it('keeps the depth on redispatch and only adds depth for nested sub-delegation', async () => {
    const env = await createEnv();
    try {
      const alice = makePrincipal('user:default/alice');
      const main = await env.sessions.create({
        ownerRef: alice.userRef,
        agentId: 'default',
        enabledToolsets: [],
      });
      const plan = basePlan({
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 10,
          maxWallClockSeconds: 1800,
        },
      });
      const expiresAt = new Date(
        env.clock.now().getTime() + 600_000,
      ).toISOString();
      const root = await env.host.delegation!.grants.issueGrant({
        rootSessionId: main.id,
        ownerRef: alice.userRef,
        subjectToken: 'idp-depth',
        useCase: 'subagent',
        approvalMode: 'manual',
        budget: plan.budget,
        planJson: JSON.stringify(plan),
        expiresAt,
        circuitBreakerLimit: 3,
        maxActiveSubagentChainsPerUser: 2,
      });
      const grants = env.host.delegation!.grants;
      const nested1 = await grants.issueSubGrant({
        parentDelegationId: root.delegation.id,
        planJson: JSON.stringify(plan),
        expiresAt,
      });
      const nested2 = await grants.issueSubGrant({
        parentDelegationId: nested1.delegation.id,
        planJson: JSON.stringify(plan),
        expiresAt,
      });
      // Nested sub-delegation adds depth and stops at maxDepth (2).
      expect(nested1.delegation.depth).toBe(1);
      expect(nested2.delegation.depth).toBe(2);
      await expect(
        grants.issueSubGrant({
          parentDelegationId: nested2.delegation.id,
          planJson: JSON.stringify(plan),
          expiresAt,
        }),
      ).rejects.toThrow(/depth/i);

      // Redispatch re-runs at the same level, even at maxDepth, and repeatedly.
      let parent = nested2.delegation;
      for (let i = 0; i < 4; i += 1) {
        const { draft } = await grants.prepareSubGrant({
          parentDelegationId: parent.id,
          planJson: JSON.stringify(plan),
          expiresAt,
          status: 'active',
          redispatch: true,
        });
        expect(draft.depth).toBe(2);
        parent = await env.delegationRepo.createChildDelegation(draft);
      }
      expect(parent.depth).toBe(2);
    } finally {
      await env.db.destroy();
    }
  });

  async function issueChildGrant(
    env: Awaited<ReturnType<typeof createEnv>>,
    tag: string,
  ) {
    const alice = makePrincipal('user:default/alice');
    const main = await env.sessions.create({
      ownerRef: alice.userRef,
      agentId: 'default',
      enabledToolsets: [],
    });
    const plan = basePlan({
      allowedTools: ['catalog:get-entity'],
      directWriteTools: [],
      budget: {
        maxTotalTokens: 10_000,
        maxToolCalls: 10,
        maxSteps: 6,
        maxWallClockSeconds: 1800,
      },
    });
    const issued = await env.host.delegation!.grants.issueGrant({
      rootSessionId: main.id,
      ownerRef: alice.userRef,
      subjectToken: `idp-${tag}`,
      useCase: 'subagent',
      approvalMode: 'manual',
      budget: plan.budget,
      planJson: JSON.stringify(plan),
      expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
      circuitBreakerLimit: 3,
      maxActiveSubagentChainsPerUser: 2,
    });
    return { alice, main, plan, issued };
  }

  it('does not run a child twice when its run ended before the delegation moved to reporting, and charges the plan steps once', async () => {
    const env = await createEnv();
    try {
      const { alice, main, plan, issued } = await issueChildGrant(env, 'dup-a');
      // The first dispatch already ran and ended; the backend stopped before
      // the delegation became `reporting`.
      const childSession = await env.sessions.create({
        ownerRef: alice.userRef,
        agentId: 'default',
        enabledToolsets: [],
        parentSessionId: main.id,
        delegationId: issued.delegation.id,
      });
      await env.delegationRepo.attachChildSession!(
        issued.delegation.id,
        childSession.id,
      );
      const firstRun = await env.runs.start(childSession.id, {
        delegationId: issued.delegation.id,
        runKind: 'delegated_child',
      });
      await finishRun(env, firstRun);

      const first = await env.host.delegation!.executor!.runChildDelegation(
        issued.delegation.id,
      );
      expect(first).toBe('skipped');
      const second = await env.host.delegation!.executor!.runChildDelegation(
        issued.delegation.id,
      );
      expect(second).toBe('skipped');

      const childRuns = (await env.runs.listBySession(childSession.id)).filter(
        r => r.runKind === 'delegated_child',
      );
      expect(childRuns).toHaveLength(1);
      const delegation = await env.delegationRepo.getDelegation(
        issued.delegation.id,
      );
      expect(delegation!.status).toBe('reporting');
      const chain = await env.delegationRepo.getChain(issued.chain.id);
      expect(chain!.usedSteps).toBe(plan.steps.length);
    } finally {
      await env.db.destroy();
    }
  });

  it('moves a delegation to reporting only once so plan steps are not charged twice', async () => {
    const env = await createEnv();
    try {
      const { issued } = await issueChildGrant(env, 'dup-b');
      const mark = () =>
        env.delegationRepo.markDelegationReporting!({
          chainId: issued.chain.id,
          delegationId: issued.delegation.id,
          nowIso: env.clock.now().toISOString(),
        });
      const results = await Promise.all([mark(), mark()]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await mark()).toBe(false);
      const delegation = await env.delegationRepo.getDelegation(
        issued.delegation.id,
      );
      expect(delegation!.status).toBe('reporting');
    } finally {
      await env.db.destroy();
    }
  });

  it('lets only one dispatcher claim a new delegation and creates one child session and one run', async () => {
    const env = await createEnv();
    try {
      const { issued } = await issueChildGrant(env, 'dup-c');
      const claim = (leaseSeconds: number) =>
        env.delegationRepo.claimChildDispatch!({
          delegationId: issued.delegation.id,
          nowIso: env.clock.now().toISOString(),
          leaseUntilIso: new Date(
            env.clock.now().getTime() + leaseSeconds * 1000,
          ).toISOString(),
        });
      // Two dispatchers (for example two backend instances) race for it.
      const claims = await Promise.all([claim(120), claim(120)]);
      expect(claims.filter(Boolean)).toHaveLength(1);

      // The loser, and the local executor, skip it and create nothing.
      const skipped = await env.host.delegation!.executor!.runChildDelegation(
        issued.delegation.id,
      );
      expect(skipped).toBe('skipped');
      const claimed = await env.delegationRepo.getDelegation(
        issued.delegation.id,
      );
      expect(claimed!.childSessionId).toBeUndefined();

      // A claim whose dispatcher disappeared expires on its own.
      env.clock.advanceSeconds(121);
      const started = await env.host.delegation!.executor!.runChildDelegation(
        issued.delegation.id,
      );
      expect(started).toBe('started');
      await waitFor(async () => {
        const d = await env.delegationRepo.getDelegation(issued.delegation.id);
        if (!d?.childSessionId) return false;
        const runs = await env.runs.listBySession(d.childSessionId);
        return runs.some(
          r => r.runKind === 'delegated_child' && r.endedAt !== undefined,
        );
      });
      const after = await env.delegationRepo.getDelegation(
        issued.delegation.id,
      );
      expect(after!.childSessionId).toBeDefined();
      const childRuns = (
        await env.runs.listBySession(after!.childSessionId!)
      ).filter(r => r.runKind === 'delegated_child');
      expect(childRuns).toHaveLength(1);
    } finally {
      await env.db.destroy();
    }
  });

  it('offers redispatch_delegation_step only for eligible subagent report runs and executes atomic redispatch', async () => {
    const offeredToolIds: string[][] = [];
    let invokeRedispatch = true;
    const env = await createEnv({
      scriptModel: input => {
        offeredToolIds.push(input.tools.map(t => t.id));
        const hasRedispatch = input.tools.some(
          t => t.id === 'redispatch_delegation_step',
        );
        if (invokeRedispatch && hasRedispatch) {
          invokeRedispatch = false;
          return [
            {
              type: 'tool_call',
              modelCallId: 'rd-1',
              toolId: 'redispatch_delegation_step',
              input: {
                stepId: 'step-1',
                reason: 'DoD needs follow-up check',
                narrowedInstruction: 'Re-read catalog entity',
              },
            },
            { type: 'usage', inputTokens: 15, outputTokens: 10 },
          ];
        }
        return [
          { type: 'text', text: 'Report complete.' },
          { type: 'usage', inputTokens: 10, outputTokens: 5 },
        ];
      },
    });
    try {
      const alice = makePrincipal('user:default/alice');
      const main = await env.sessions.create({
        ownerRef: alice.userRef,
        agentId: 'default',
        enabledToolsets: [],
      });
      const subPlan = basePlan({
        allowedTools: ['catalog:get-entity'],
        directWriteTools: [],
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 2,
          maxWallClockSeconds: 1800,
        },
      });
      const sub = await env.host.delegation!.grants.issueGrant({
        rootSessionId: main.id,
        ownerRef: alice.userRef,
        subjectToken: 'idp-rd-sub',
        useCase: 'subagent',
        approvalMode: 'manual',
        budget: subPlan.budget,
        planJson: JSON.stringify(subPlan),
        expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
        circuitBreakerLimit: 3,
        maxActiveSubagentChainsPerUser: 2,
      });
      await env.delegationRepo.markDelegationReporting!({
        chainId: sub.chain.id,
        delegationId: sub.delegation.id,
        nowIso: env.clock.now().toISOString(),
      });
      await env.delegationRepo.recordChainUsage({
        chainId: sub.chain.id,
        stepsDelta: 1,
        nowIso: env.clock.now().toISOString(),
      });

      const subRes = await env.host.delegation!.executor!.runReportDelegation(
        sub.delegation.id,
      );
      expect(subRes).toBe('started');
      await waitFor(async () => {
        const c = await env.delegationRepo.getChain(sub.chain.id);
        return offeredToolIds.length > 0 && c!.usedSteps >= 2;
      });

      expect(offeredToolIds[0]).toContain('redispatch_delegation_step');
      const chainAfterRd = await env.delegationRepo.getChain(sub.chain.id);
      expect(['active', 'reporting', 'completed']).toContain(
        chainAfterRd!.status,
      );
      expect(chainAfterRd!.usedSteps).toBe(2);
      expect(
        env.auditEvents.some(e => e.eventId === 'delegation-redispatch'),
      ).toBe(true);
      const delegations = await env.delegationRepo.listDelegationsByChain(
        sub.chain.id,
      );
      const child = delegations.find(
        d => d.parentDelegationId === sub.delegation.id,
      );
      expect(child).toBeDefined();
      // Redispatch re-runs the step at the same nesting level.
      expect(child!.depth).toBe(sub.delegation.depth);

      // Subagent report run with usedSteps === maxSteps must NOT offer redispatch_delegation_step.
      // The redispatched child and its report run of the first chain may
      // still be running; let them finish so the indexes below stay exact.
      await waitUntilStable(() => offeredToolIds.length);
      const exhaustedCountBefore = offeredToolIds.length;
      const exhausted = await env.host.delegation!.grants.issueGrant({
        rootSessionId: main.id,
        ownerRef: alice.userRef,
        subjectToken: 'idp-rd-full',
        useCase: 'subagent',
        approvalMode: 'manual',
        budget: { ...subPlan.budget, maxSteps: 1 },
        planJson: JSON.stringify({
          ...subPlan,
          budget: { ...subPlan.budget, maxSteps: 1 },
        }),
        expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
        circuitBreakerLimit: 3,
        maxActiveSubagentChainsPerUser: 2,
      });
      await env.delegationRepo.markDelegationReporting!({
        chainId: exhausted.chain.id,
        delegationId: exhausted.delegation.id,
        nowIso: env.clock.now().toISOString(),
      });
      await env.delegationRepo.recordChainUsage({
        chainId: exhausted.chain.id,
        stepsDelta: 1,
        nowIso: env.clock.now().toISOString(),
      });
      await env.host.delegation!.executor!.runReportDelegation(
        exhausted.delegation.id,
      );
      await waitFor(() => offeredToolIds.length > exhaustedCountBefore);
      expect(offeredToolIds.length).toBeGreaterThan(exhaustedCountBefore);
      expect(offeredToolIds[exhaustedCountBefore]).not.toContain(
        'redispatch_delegation_step',
      );

      // proactive_report must NOT offer redispatch_delegation_step.
      await waitUntilStable(() => offeredToolIds.length);
      const proactiveCountBefore = offeredToolIds.length;
      const proactive = await env.host.delegation!.grants.issueGrant({
        rootSessionId: main.id,
        ownerRef: alice.userRef,
        subjectToken: 'idp-rd-proactive',
        useCase: 'proactive_report',
        approvalMode: 'fixed_template',
        budget: subPlan.budget,
        planJson: JSON.stringify(subPlan),
        expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
        circuitBreakerLimit: 3,
        maxActiveSubagentChainsPerUser: 2,
      });
      await env.delegationRepo.markDelegationReporting!({
        chainId: proactive.chain.id,
        delegationId: proactive.delegation.id,
        nowIso: env.clock.now().toISOString(),
      });
      await env.host.delegation!.executor!.runReportDelegation(
        proactive.delegation.id,
      );
      await waitFor(() => offeredToolIds.length > proactiveCountBefore);
      expect(offeredToolIds.length).toBeGreaterThan(proactiveCountBefore);
      expect(offeredToolIds[proactiveCountBefore]).not.toContain(
        'redispatch_delegation_step',
      );
    } finally {
      await env.db.destroy();
    }
  });

  it('allows a normal user JWT without ent under default Backstage 1.56 config to enable auto-approve, confirm drafts, and approve pending actions', async () => {
    const alice = makePrincipal('user:default/alice');
    const noEntJwt = [
      Buffer.from(
        JSON.stringify({ typ: 'vnd.backstage.user', alg: 'ES256' }),
      ).toString('base64url'),
      Buffer.from(JSON.stringify({ sub: alice.userRef })).toString('base64url'),
      'sig',
    ].join('.');
    const defaultConfig = new ConfigReader({});
    const requireOwnershipClaim =
      defaultConfig.getOptionalBoolean(
        'auth.omitIdentityTokenOwnershipClaim',
      ) === false;
    const mockedHttpAuth = mockServices.httpAuth.mock({
      credentials: jest.fn().mockResolvedValue(alice.credentials),
    });
    const mockedUserInfo = mockServices.userInfo.mock({
      getUserInfo: jest.fn().mockResolvedValue({
        userEntityRef: alice.userRef,
        ownershipEntityRefs: alice.ownershipRefs,
      }),
    });
    const mockedAuth = mockServices.auth();

    const env = await createEnv({
      canAutoApprove: true,
      principalResolver: req =>
        principalFromRequest(
          req,
          {
            httpAuth: mockedHttpAuth,
            userInfo: mockedUserInfo,
            auth: mockedAuth,
          },
          { requireOwnershipClaim },
        ),
    });
    try {
      const main = await env.sessions.create({
        ownerRef: alice.userRef,
        agentId: 'default',
        enabledToolsets: [],
      });
      const seedRun = await env.runs.start(main.id, { runKind: 'user' });
      await env.items.append(
        main.id,
        [{ kind: 'user_message', text: 'Check catalog entity please' }],
        seedRun.fence,
      );
      await finishRun(env, seedRun);

      // (a) Enable auto-approve delegation.
      const patchRes = await request(env.app)
        .patch(`/api/ai-chat/sessions/${main.id}`)
        .set('Authorization', `Bearer ${noEntJwt}`)
        .send({ autoApproveDelegation: true });
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.autoApproveDelegation).toBe(true);

      // (b) Propose & confirm a delegation draft.
      const draftRes = await request(env.app)
        .post(`/api/ai-chat/sessions/${main.id}/delegations/draft`)
        .set('Authorization', `Bearer ${noEntJwt}`)
        .send({});
      expect(draftRes.status).toBe(201);
      const confirmRes = await request(env.app)
        .post(
          `/api/ai-chat/sessions/${main.id}/delegations/drafts/${draftRes.body.draft.id}/confirm`,
        )
        .set('Authorization', `Bearer ${noEntJwt}`)
        .set('AI-Chat-IdP-Token', 'live-idp-token')
        .send({});
      expect(confirmRes.status).toBe(200);

      // (c) Approve a pending action.
      await env.delegationRepo.createPendingAction({
        id: 'pa-no-ent-1',
        chainId: confirmRes.body.chainId,
        delegationId: confirmRes.body.delegationId,
        rootSessionId: main.id,
        sourceSessionId: main.id,
        sourceRunId: 'run-1',
        ownerRef: alice.userRef,
        callId: 'call-no-ent-1',
        toolId: 'github:create-pr',
        inputJson: JSON.stringify({}),
        schemaHash: schemaHashOf({ inputSchema: { type: 'object' } }),
        reason: 'out_of_plan',
        expiresAt: new Date(env.clock.now().getTime() + 300_000).toISOString(),
        createdAt: env.clock.now().toISOString(),
      });
      const approveRes = await request(env.app)
        .post(
          `/api/ai-chat/sessions/${main.id}/delegations/pending-actions/pa-no-ent-1/approve`,
        )
        .set('Authorization', `Bearer ${noEntJwt}`)
        .send({});
      expect(approveRes.status).toBe(200);
    } finally {
      await env.db.destroy();
    }
  });
});

describe('pending-action approval of async task dispatches', () => {
  it('dispatches temporal:start-workflow once from approveOne without writing an approval item', async () => {
    const alice = makePrincipal('user:default/alice');
    const env = await createEnv({ asyncTasks: true });
    try {
      const main = await env.sessions.create({
        ownerRef: alice.userRef,
        agentId: 'default',
        enabledToolsets: [],
      });
      const plan = basePlan({
        allowedTools: ['catalog:get-entity', 'temporal:start-workflow'],
        directWriteTools: ['temporal:start-workflow'],
      });
      const issued = await env.host.delegation!.grants.issueGrant({
        rootSessionId: main.id,
        ownerRef: alice.userRef,
        subjectToken: 'live-idp-token',
        useCase: 'subagent',
        approvalMode: 'manual',
        planJson: JSON.stringify(plan),
        budget: plan.budget,
        circuitBreakerLimit: 3,
        expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
      });
      const startTool = makeTool({
        id: 'temporal:start-workflow',
        description: 'Start a Temporal workflow',
        readOnly: false,
        inputSchema: { type: 'object' },
      });
      await env.delegationRepo.createPendingAction({
        id: 'pa-temporal-1',
        chainId: issued.chain.id,
        delegationId: issued.delegation.id,
        rootSessionId: main.id,
        sourceSessionId: main.id,
        sourceRunId: 'run-1',
        ownerRef: alice.userRef,
        callId: 'call-temporal-1',
        toolId: startTool.id,
        inputJson: JSON.stringify({
          workflowId: 'wf-pending-1',
          args: { query: 'investigate' },
        }),
        schemaHash: startTool.schemaHash,
        reason: 'out_of_plan',
        expiresAt: new Date(env.clock.now().getTime() + 300_000).toISOString(),
        createdAt: env.clock.now().toISOString(),
      });

      const result = await env.host.useCases.pendingActions!.approveOne({
        sessionId: main.id,
        actionId: 'pa-temporal-1',
        principal: alice,
      });

      expect(result.status).toBe('executed');
      expect(result.resultStatus).toBe('ok');
      expect(env.invokedCalls).toHaveLength(1);
      expect(env.invokedCalls[0].toolId).toBe('temporal:start-workflow');
      expect(env.invokedCalls[0].input).toMatchObject({
        workflowId: 'wf-pending-1',
        args: {
          query: 'investigate',
          aiChat: {
            requestedBy: alice.userRef,
            approvedBy: alice.userRef,
            policy: 'approval',
          },
        },
      });
      const envelope = (env.invokedCalls[0].input as JsonObject).args as {
        aiChat: { approvedAt: string };
      };
      expect(typeof envelope.aiChat.approvedAt).toBe('string');
      expect(envelope.aiChat.approvedAt.length).toBeGreaterThan(0);
      const items = await env.items.read(main.id);
      expect(items.filter(item => item.kind === 'approval')).toHaveLength(0);
    } finally {
      await env.db.destroy();
    }
  });
});

describe('proactive reports of asynchronous tasks', () => {
  const statusToolId = 'temporal:describe-workflow';
  const binding = (taskId = 'wf-1') => ({
    taskId,
    sourceId: 'temporal',
    toolId: statusToolId,
    input: { namespace: 'default', workflowId: taskId, runId: 'run-1' },
  });

  async function issueProactive(
    env: Awaited<ReturnType<typeof createEnv>>,
    sessionId: string,
    taskId = 'wf-1',
  ) {
    const issued = await env.host.delegation!.proactive!.issue({
      sessionId,
      ownerRef: 'user:default/alice',
      subjectToken: 'idp-proactive',
      binding: binding(taskId),
    });
    const [entry] = (await env.delegationRepo.listChainsBySession!(sessionId))
      .filter(e => e.chain.asyncTask?.taskId === taskId)
      .slice(0, 1);
    return { issued, chain: entry?.chain, delegation: entry?.delegations[0] };
  }

  it('issues a fixed one-step plan with no write tools, no confirm card and no quota use, and stays dormant until the task ends', async () => {
    const env = await createEnv({ proactiveReport: true, maxChainsPerUser: 1 });
    try {
      const main = await env.sessions.create({
        ownerRef: 'user:default/alice',
        agentId: 'default',
        enabledToolsets: [],
      });
      const { issued, chain, delegation } = await issueProactive(env, main.id);
      expect(issued).toBe(true);
      expect(chain).toMatchObject({
        useCase: 'proactive_report',
        approvalMode: 'fixed_template',
        status: 'active',
        asyncTask: binding(),
      });
      const plan = JSON.parse(delegation!.planJson) as ExecutionPlan;
      expect(plan.steps).toHaveLength(1);
      expect(plan.allowedTools).toEqual([statusToolId]);
      expect(plan.directWriteTools).toEqual([]);
      expect(plan.budget.maxSteps).toBe(1);
      expect(
        env.auditEvents.find(e => e.eventId === 'delegation-issue'),
      ).toMatchObject({
        useCase: 'proactive_report',
        approvalMode: 'fixed_template',
      });

      // No confirmation card is involved.
      expect(
        await env.delegationRepo.listAwaitingDrafts({
          rootSessionId: main.id,
          ownerRef: 'user:default/alice',
          nowIso: env.clock.now().toISOString(),
        }),
      ).toEqual([]);

      // The chain does not occupy a subagent slot: a subagent chain still
      // starts at once although maxChainsPerUser is 1.
      const subPlan = basePlan({
        allowedTools: ['catalog:get-entity'],
        directWriteTools: [],
      });
      const sub = await env.host.delegation!.grants.issueGrant({
        rootSessionId: main.id,
        ownerRef: 'user:default/alice',
        subjectToken: 'idp-sub',
        useCase: 'subagent',
        approvalMode: 'manual',
        budget: subPlan.budget,
        planJson: JSON.stringify(subPlan),
        expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
        circuitBreakerLimit: 3,
        maxActiveSubagentChainsPerUser: 1,
      });
      expect(sub.chain.status).toBe('active');

      // The waiting chain never runs a child session.
      expect(
        await env.host.delegation!.executor!.runChildDelegation(delegation!.id),
      ).toBe('skipped');
      const runnable = await env.delegationRepo.listRunnableDelegations!({
        nowIso: env.clock.now().toISOString(),
        limit: 10,
      });
      expect(runnable.map(d => d.chainId)).not.toContain(chain!.id);
      expect(
        await env.db('sessions').whereNotNull('parent_session_id'),
      ).toHaveLength(0);

      // It is not listed as a background delegation of the owner.
      const listed = await env.host.delegation!.chains.listChains({
        sessionId: main.id,
        principal: makePrincipal('user:default/alice'),
      });
      expect(listed.every(c => c.useCase === 'subagent')).toBe(true);

      // A second dispatch of the same task does not issue a second grant.
      const again = await env.host.delegation!.proactive!.issue({
        sessionId: main.id,
        ownerRef: 'user:default/alice',
        subjectToken: 'idp-proactive',
        binding: binding(),
      });
      expect(again).toBe(false);
    } finally {
      await env.db.destroy();
    }
  });

  it('opens a report run when the task ends: an assistant reply, no user bubble, bound status read, grant cleared', async () => {
    let calls = 0;
    const env = await createEnv({
      proactiveReport: true,
      scriptModel: () => {
        calls += 1;
        if (calls === 1) {
          return [
            {
              type: 'tool_call',
              modelCallId: 'st-1',
              toolId: statusToolId,
              input: binding().input,
            },
            { type: 'usage', inputTokens: 10, outputTokens: 5 },
          ];
        }
        return [
          { type: 'text', text: 'Workflow wf-1 completed.' },
          { type: 'usage', inputTokens: 10, outputTokens: 5 },
        ];
      },
    });
    try {
      const main = await env.sessions.create({
        ownerRef: 'user:default/alice',
        agentId: 'default',
        enabledToolsets: [],
      });
      const { chain, delegation } = await issueProactive(env, main.id);

      const triggered = await env.host.delegation!.proactive!.onTaskTerminal({
        sessionId: main.id,
        taskId: 'wf-1',
      });
      expect(triggered).toBe(true);
      await waitFor(async () => {
        const c = await env.delegationRepo.getChain(chain!.id);
        return c!.status === 'completed';
      });

      const items = await env.items.read(main.id);
      expect(items.some(i => i.kind === 'user_message')).toBe(false);
      const trigger = items.find(i => i.kind === 'delegation_trigger');
      expect(trigger).toMatchObject({ triggerKind: 'proactive_report' });
      expect(
        items.some(
          i =>
            i.kind === 'agent_message' && i.text === 'Workflow wf-1 completed.',
        ),
      ).toBe(true);
      expect(env.invokedCalls).toHaveLength(1);
      expect(env.invokedCalls[0]).toMatchObject({
        toolId: statusToolId,
        input: binding().input,
      });
      expect(env.invokedCalls[0].principal.delegated).toBe(true);

      const ended = await env.delegationRepo.getDelegation(delegation!.id);
      expect(ended!.status).toBe('completed');
      expect(ended!.encryptedRefreshToken).toBeUndefined();
      const runKinds = (await env.runs.listBySession(main.id)).map(
        r => r.runKind,
      );
      expect(runKinds).toEqual(['delegated_report']);
      await waitFor(() =>
        env.auditEvents.some(
          e =>
            e.eventId === 'delegation-run-end' &&
            e.runKind === 'delegated_report',
        ),
      );
      expect(
        env.auditEvents.some(
          e =>
            e.eventId === 'delegation-run-start' &&
            e.runKind === 'delegated_report',
        ),
      ).toBe(true);
    } finally {
      await env.db.destroy();
    }
  });

  it('counts the report wall-clock from the end of the task, not from dispatch', async () => {
    let calls = 0;
    const env = await createEnv({
      proactiveReport: true,
      scriptModel: () => {
        calls += 1;
        if (calls === 1) {
          return [
            {
              type: 'tool_call',
              modelCallId: 'st-1',
              toolId: statusToolId,
              input: binding().input,
            },
            { type: 'usage', inputTokens: 10, outputTokens: 5 },
          ];
        }
        return [
          { type: 'text', text: 'Workflow wf-1 completed.' },
          { type: 'usage', inputTokens: 10, outputTokens: 5 },
        ];
      },
    });
    try {
      const main = await env.sessions.create({
        ownerRef: 'user:default/alice',
        agentId: 'default',
        enabledToolsets: [],
      });
      const { chain } = await issueProactive(env, main.id);
      // The task runs for 20 minutes, longer than the 10 minute report budget.
      env.clock.advanceSeconds(1200);
      await env.host.delegation!.proactive!.onTaskTerminal({
        sessionId: main.id,
        taskId: 'wf-1',
      });
      await waitFor(async () => {
        const c = await env.delegationRepo.getChain(chain!.id);
        return c!.status === 'completed' || c!.status === 'tripped';
      });
      const ended = await env.delegationRepo.getChain(chain!.id);
      expect(ended!.status).toBe('completed');
      expect(ended!.blockedCallsCount).toBe(0);
      expect(env.invokedCalls).toHaveLength(1);
    } finally {
      await env.db.destroy();
    }
  });

  it('does not charge the main conversation history to the report token budget', async () => {
    let calls = 0;
    const env = await createEnv({
      proactiveReport: true,
      scriptModel: () => {
        calls += 1;
        if (calls === 1) {
          return [
            {
              type: 'tool_call',
              modelCallId: 'st-1',
              toolId: statusToolId,
              input: binding().input,
            },
            { type: 'usage', inputTokens: 25000, outputTokens: 5 },
          ];
        }
        return [
          { type: 'text', text: 'Workflow wf-1 completed.' },
          { type: 'usage', inputTokens: 25000, outputTokens: 5 },
        ];
      },
    });
    try {
      const main = await env.sessions.create({
        ownerRef: 'user:default/alice',
        agentId: 'default',
        enabledToolsets: [],
      });
      const { chain } = await issueProactive(env, main.id);
      // The model reports a prompt far larger than the 20000 token budget.
      await env.host.delegation!.proactive!.onTaskTerminal({
        sessionId: main.id,
        taskId: 'wf-1',
      });
      await waitFor(async () => {
        const c = await env.delegationRepo.getChain(chain!.id);
        return c!.status === 'completed' || c!.status === 'tripped';
      });
      const ended = await env.delegationRepo.getChain(chain!.id);
      expect(ended!.status).toBe('completed');
      expect(ended!.blockedCallsCount).toBe(0);
      expect(env.invokedCalls).toHaveLength(1);
    } finally {
      await env.db.destroy();
    }
  });

  it('keeps the grant no longer than the SSO Session Max and follows the task to its new run id', async () => {
    const env = await createEnv({ proactiveReport: true });
    try {
      const main = await env.sessions.create({
        ownerRef: 'user:default/alice',
        agentId: 'default',
        enabledToolsets: [],
      });
      const { chain } = await issueProactive(env, main.id);
      // The SSO Session Max (10 h) is shorter than the watch window (7 d).
      expect(Date.parse(chain!.expiresAt)).toBe(
        env.clock.now().getTime() + 36_000_000,
      );

      await env.host.delegation!.proactive!.onTaskTerminal({
        sessionId: main.id,
        taskId: 'wf-1',
        ids: { runId: 'run-2' },
      });
      const rebound = await env.delegationRepo.getChain(chain!.id);
      expect(rebound!.asyncTask!.input).toEqual({
        namespace: 'default',
        workflowId: 'wf-1',
        runId: 'run-2',
      });
      await waitFor(async () => {
        const c = await env.delegationRepo.getChain(chain!.id);
        return c!.status === 'completed' || c!.status === 'tripped';
      });
    } finally {
      await env.db.destroy();
    }
  });

  it('refuses to read any task other than the bound one', async () => {
    let calls = 0;
    const env = await createEnv({
      proactiveReport: true,
      scriptModel: () => {
        calls += 1;
        if (calls === 1) {
          return [
            {
              type: 'tool_call',
              modelCallId: 'st-other',
              toolId: statusToolId,
              input: { ...binding().input, workflowId: 'wf-other' },
            },
            { type: 'usage', inputTokens: 10, outputTokens: 5 },
          ];
        }
        return [
          { type: 'text', text: 'Could not read the task.' },
          { type: 'usage', inputTokens: 10, outputTokens: 5 },
        ];
      },
    });
    try {
      const main = await env.sessions.create({
        ownerRef: 'user:default/alice',
        agentId: 'default',
        enabledToolsets: [],
      });
      const { chain } = await issueProactive(env, main.id);
      await env.host.delegation!.proactive!.onTaskTerminal({
        sessionId: main.id,
        taskId: 'wf-1',
      });
      await waitFor(async () => {
        const c = await env.delegationRepo.getChain(chain!.id);
        return c!.status === 'completed' || c!.status === 'tripped';
      });
      expect(env.invokedCalls).toEqual([]);
      const pending = await env.delegationRepo.listPendingActions({
        rootSessionId: main.id,
        ownerRef: 'user:default/alice',
        nowIso: env.clock.now().toISOString(),
      });
      expect(pending).toHaveLength(1);
      expect(pending[0]).toMatchObject({
        toolId: statusToolId,
        reason: 'out_of_plan',
      });
      const after = await env.delegationRepo.getChain(chain!.id);
      expect(after!.blockedCallsCount).toBe(1);
    } finally {
      await env.db.destroy();
    }
  });

  it('drops the waiting grant when the user already saw the end of the task', async () => {
    const env = await createEnv({ proactiveReport: true });
    try {
      const main = await env.sessions.create({
        ownerRef: 'user:default/alice',
        agentId: 'default',
        enabledToolsets: [],
      });
      const { chain, delegation } = await issueProactive(env, main.id);
      const dropped = await env.host.delegation!.proactive!.discard({
        sessionId: main.id,
        taskId: 'wf-1',
        reason: 'task_already_reported',
      });
      expect(dropped).toBe(true);
      expect((await env.delegationRepo.getChain(chain!.id))!.status).toBe(
        'cancelled',
      );
      const row = await env.delegationRepo.getDelegation(delegation!.id);
      expect(row!.encryptedRefreshToken).toBeUndefined();
      // Nothing left to report.
      expect(
        await env.host.delegation!.proactive!.onTaskTerminal({
          sessionId: main.id,
          taskId: 'wf-1',
        }),
      ).toBe(false);
    } finally {
      await env.db.destroy();
    }
  });

  it('offers no proactive service while the switch is off', async () => {
    const env = await createEnv();
    try {
      expect(env.host.delegation!.proactive).toBeUndefined();
    } finally {
      await env.db.destroy();
    }
  });
});

describe('steps a subagent adds to its own plan', () => {
  async function issueSubagent(
    env: Awaited<ReturnType<typeof createEnv>>,
    sessionId: string,
    plan: ExecutionPlan,
  ) {
    return env.host.delegation!.grants.issueGrant({
      rootSessionId: sessionId,
      ownerRef: 'user:default/alice',
      subjectToken: 'idp-sub',
      useCase: 'subagent',
      approvalMode: 'manual',
      budget: plan.budget,
      planJson: JSON.stringify(plan),
      expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
      circuitBreakerLimit: 3,
      maxActiveSubagentChainsPerUser: 2,
    });
  }

  it('links added steps to a DoD, queues unrelated ones, and lists them in the report', async () => {
    let childTurn = 0;
    let reportPrompt = '';
    const env = await createEnv({
      scriptModel: input => {
        const transcript = JSON.stringify(input.messages);
        if (transcript.includes('Execute delegated goal:')) {
          childTurn += 1;
          const script: ModelChunk[][] = [
            [
              {
                type: 'tool_call',
                modelCallId: 'add-1',
                toolId: 'add_plan_step',
                input: {
                  title: 'Fetch the entity',
                  parentDodId: 'step-1',
                  toolId: 'catalog:get-entity',
                },
              },
            ],
            [
              {
                type: 'tool_call',
                modelCallId: 'read-1',
                toolId: 'catalog:get-entity',
                input: {},
              },
            ],
            [
              {
                type: 'tool_call',
                modelCallId: 'add-2',
                toolId: 'add_plan_step',
                input: {
                  title: 'Something else',
                  parentDodId: 'no-such-step',
                  toolId: 'jira:add-comment',
                },
              },
            ],
            [
              {
                type: 'tool_call',
                modelCallId: 'write-1',
                toolId: 'jira:add-comment',
                input: {},
              },
            ],
          ];
          return [
            ...(script[childTurn - 1] ?? [
              { type: 'text', text: 'Child finished.' } as ModelChunk,
            ]),
            { type: 'usage', inputTokens: 10, outputTokens: 5 },
          ];
        }
        reportPrompt = transcript;
        return [
          { type: 'text', text: 'Reported.' },
          { type: 'usage', inputTokens: 10, outputTokens: 5 },
        ];
      },
    });
    try {
      const main = await env.sessions.create({
        ownerRef: 'user:default/alice',
        agentId: 'default',
        enabledToolsets: [],
      });
      const issued = await issueSubagent(env, main.id, basePlan());
      await env.host.delegation!.executor!.runChildDelegation(
        issued.delegation.id,
      );
      await waitFor(async () => {
        const c = await env.delegationRepo.getChain(issued.chain.id);
        return c!.status === 'completed' || c!.status === 'tripped';
      });

      const chain = await env.delegationRepo.getChain(issued.chain.id);
      expect(chain!.dynamicSteps).toMatchObject([
        { id: 'dynamic-1', parentDodId: 'step-1', linked: true },
        { id: 'dynamic-2', linked: false },
      ]);
      // Two plan steps plus two added steps.
      expect(chain!.usedSteps).toBe(4);
      expect(chain!.blockedCallsCount).toBe(1);
      expect(env.invokedCalls.map(c => c.toolId)).toEqual([
        'catalog:get-entity',
      ]);
      const pending = await env.delegationRepo.listPendingActions({
        rootSessionId: main.id,
        ownerRef: 'user:default/alice',
        nowIso: env.clock.now().toISOString(),
      });
      expect(pending).toHaveLength(1);
      expect(pending[0]).toMatchObject({
        toolId: 'jira:add-comment',
        reason: 'unrelated_to_dod',
      });
      expect(reportPrompt).toContain('dynamic-1');
      expect(reportPrompt).toContain('DoD of step step-1');
      expect(reportPrompt).toContain('not linked to any DoD');
    } finally {
      await env.db.destroy();
    }
  });

  it('stops adding steps at the chain limit of 10, counting the plan steps', async () => {
    const env = await createEnv();
    try {
      const main = await env.sessions.create({
        ownerRef: 'user:default/alice',
        agentId: 'default',
        enabledToolsets: [],
      });
      const plan = basePlan({
        budget: { ...basePlan().budget, maxSteps: 10 },
      });
      const issued = await issueSubagent(env, main.id, plan);
      const add = (n: number) =>
        env.delegationRepo.addDynamicStep!({
          chainId: issued.chain.id,
          step: {
            id: `dynamic-${n}`,
            delegationId: issued.delegation.id,
            title: `Added ${n}`,
            toolId: 'catalog:get-entity',
            parentDodId: 'step-1',
            linked: true,
            createdAt: env.clock.now().toISOString(),
          },
          reservedSteps: plan.steps.length,
          maxStepsPerChain: 10,
          nowIso: env.clock.now().toISOString(),
        });
      for (let n = 1; n <= 8; n += 1) {
        expect((await add(n)).ok).toBe(true);
      }
      const rejected = await add(9);
      expect(rejected).toMatchObject({ ok: false });
      expect(rejected.ok === false && rejected.reason).toMatch(/step limit/i);
      const chain = await env.delegationRepo.getChain(issued.chain.id);
      expect(chain!.usedSteps).toBe(8);
      expect(chain!.dynamicSteps).toHaveLength(8);
    } finally {
      await env.db.destroy();
    }
  });
});

describe('propose_delegation tool', () => {
  const TOOL_ID = 'propose_delegation';

  it('is offered in a user-present run and triggers the plan proposal from the latest user message', async () => {
    const offered: string[][] = [];
    let mainCalls = 0;
    const draftJson = JSON.stringify(
      basePlan({
        allowedTools: ['catalog:get-entity'],
        directWriteTools: [],
      }),
    );
    const env = await createEnv({
      scriptModel: input => {
        if (input.tools.length === 0) {
          // The isolated drafting call has no tools.
          return [
            { type: 'text', text: draftJson },
            { type: 'usage', inputTokens: 10, outputTokens: 20 },
          ];
        }
        offered.push(input.tools.map(t => t.id));
        mainCalls += 1;
        if (mainCalls === 1) {
          return [
            {
              type: 'tool_call',
              modelCallId: 'pd-1',
              toolId: TOOL_ID,
              input: { plan: 'ignored text from the model' },
            },
            { type: 'usage', inputTokens: 10, outputTokens: 5 },
          ];
        }
        return [
          { type: 'text', text: 'Please review the plan.' },
          { type: 'usage', inputTokens: 10, outputTokens: 5 },
        ];
      },
    });
    try {
      const main = await env.sessions.create({
        ownerRef: 'user:default/alice',
        agentId: 'default',
        enabledToolsets: [],
      });
      await request(env.app)
        .post(`/api/ai-chat/sessions/${main.id}/runs`)
        .set('AI-Chat-IdP-Token', 'live-idp-token')
        .send({ text: 'Check the catalog entity in the background' })
        .expect(200);

      expect(offered[0]).toContain(TOOL_ID);
      const drafts = await env.delegationRepo.listAwaitingDrafts({
        rootSessionId: main.id,
        ownerRef: 'user:default/alice',
        nowIso: env.clock.now().toISOString(),
      });
      expect(drafts).toHaveLength(1);
      expect(JSON.stringify(drafts[0])).not.toContain('ignored text');
      const items = await env.items.read(main.id);
      expect(
        items.find(i => i.kind === 'tool_result' && i.status === 'ok'),
      ).toBeDefined();
    } finally {
      await env.db.destroy();
    }
  });

  it('is not offered to delegated report runs', async () => {
    const offered: string[][] = [];
    const env = await createEnv({
      proactiveReport: true,
      scriptModel: input => {
        offered.push(input.tools.map(t => t.id));
        return [
          { type: 'text', text: 'done' },
          { type: 'usage', inputTokens: 10, outputTokens: 5 },
        ];
      },
    });
    try {
      const main = await env.sessions.create({
        ownerRef: 'user:default/alice',
        agentId: 'default',
        enabledToolsets: [],
      });
      await env.host.delegation!.proactive!.issue({
        sessionId: main.id,
        ownerRef: 'user:default/alice',
        subjectToken: 'idp-proactive',
        binding: {
          taskId: 'wf-1',
          sourceId: 'temporal',
          toolId: 'temporal:describe-workflow',
          input: { namespace: 'default', workflowId: 'wf-1', runId: 'run-1' },
        },
      });
      await env.host.delegation!.proactive!.onTaskTerminal({
        sessionId: main.id,
        taskId: 'wf-1',
      });
      await waitFor(() => offered.length > 0);
      expect(offered[0]).not.toContain(TOOL_ID);
    } finally {
      await env.db.destroy();
    }
  });
});
