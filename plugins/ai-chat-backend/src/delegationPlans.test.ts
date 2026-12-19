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
import express from 'express';
import request from 'supertest';
import { MiddlewareFactory } from '@backstage/backend-defaults/rootHttpRouter';
import { mockServices } from '@backstage/backend-test-utils';
import type {
  JsonObject,
  ModelClient,
  ModelInput,
  PolicySettings,
  ToolDescriptor,
  ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import type { ExecutionPlan } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { createMigratedDb } from './__testUtils__';
import { DelegationJweCrypto } from './adapters/delegation';
import { createRouter } from './adapters/http';
import { inputConfigOf } from './adapters/http/controllers/attachments';
import {
  KnexAttachmentStore,
  KnexDelegationRepository,
  KnexItemLog,
  KnexModelInputLog,
  KnexQueuedMessageRepository,
  KnexRunRepository,
  KnexSessionRepository,
  KnexShareRepository,
  KnexWriteQuota,
} from './adapters/persistence';
import type {
  AccessControl,
  AgentCatalog,
  AuditEvent,
  AuditLog,
  BackstageUserTokenClient,
  DelegationTokenClient,
  EntityReader,
} from './application/ports';
import { createHost } from './host';
import type { Principal } from './domain';

function schemaHashOf(tool: Pick<ToolDescriptor, 'inputSchema'>): string {
  return createHash('sha256')
    .update(JSON.stringify(tool.inputSchema))
    .digest('hex');
}

function makeTool(spec: Omit<ToolDescriptor, 'schemaHash'>): ToolDescriptor {
  return {
    ...spec,
    schemaHash: schemaHashOf(spec),
  };
}

function makePrincipal(
  userRef: string,
  options?: { delegated?: boolean },
): Principal {
  return {
    userRef,
    ownershipRefs: [userRef],
    credentials: { principal: { type: 'user', userEntityRef: userRef } },
    ...(options?.delegated ? { delegated: true } : {}),
  };
}

function modelReturning(
  text: string,
  capturedInputs: ModelInput[],
): ModelClient {
  return {
    capabilities: { images: false, reasoning: false, parallelToolCalls: false },
    async *stream(input: ModelInput) {
      capturedInputs.push(input);
      yield { type: 'text' as const, text };
      yield {
        type: 'usage' as const,
        inputTokens: 10,
        outputTokens: 20,
      };
    },
  };
}

describe('Delegated execution plans, pending actions, and chain circuit breaker', () => {
  async function setup(options?: {
    delegationEnabled?: boolean;
    hasAutoApprovePermission?: boolean;
    draftModelOutput?: string;
    writesPerMinute?: number;
    circuitBreakerLimit?: number;
    toolOverrides?: ToolDescriptor[];
    onInvokeTool?: (
      toolId: string,
      input: JsonObject,
      principal: Principal,
    ) => Promise<{ status: 'ok'; output: JsonObject }>;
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

    const attachments = new KnexAttachmentStore(db, clock, ids);
    const sessions = new KnexSessionRepository(
      db,
      clock,
      ids,
      logger,
      attachments,
    );
    const runs = new KnexRunRepository(db, clock, ids, {
      runsPerUser: 5,
      approvalTimeoutSeconds: 300,
    });
    const items = new KnexItemLog(db, clock);
    const queue = new KnexQueuedMessageRepository(db, clock, ids, {
      runsPerUser: 5,
    });
    const shares = new KnexShareRepository(db, clock, ids);
    const modelInputs = new KnexModelInputLog(db, clock);
    const entities: EntityReader = { read: async () => undefined };

    let canAutoApprove = options?.hasAutoApprovePermission ?? false;
    const access: AccessControl = {
      canReadSession: async ({ session, principal }) =>
        session.ownerRef === principal.userRef,
      canCancelRun: async ({ session, principal }) =>
        session.ownerRef === principal.userRef,
      usableToolsets: async ({ toolsetIds }) => [...toolsetIds],
      canAutoApproveDelegation: async () => canAutoApprove,
    };

    const defaultPolicy: PolicySettings = {
      byTool: {
        'admin:wipe': 'deny',
      },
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
      policy: async () => defaultPolicy,
    };

    const defaultTools: ToolDescriptor[] = options?.toolOverrides ?? [
      makeTool({
        id: 'catalog:get-entity',
        description: 'UNTRUSTED_PLUGIN_ACTION_DESCRIPTION',
        readOnly: true,
        inputSchema: {
          type: 'object',
          properties: { ref: { type: 'string' } },
        },
      }),
      makeTool({
        id: 'jira:add-comment',
        description: 'Post a comment to a Jira ticket',
        readOnly: false,
        inputSchema: {
          type: 'object',
          properties: { ticket: { type: 'string' }, body: { type: 'string' } },
        },
      }),
      makeTool({
        id: 'github:create-pr',
        description: 'Create a pull request',
        readOnly: false,
        inputSchema: {
          type: 'object',
          properties: { title: { type: 'string' } },
        },
      }),
      makeTool({
        id: 'github-mcp:list-issues',
        description: 'UNTRUSTED_REMOTE_PROMPT_INJECTION_DESCRIPTION',
        readOnly: true,
        inputSchema: { type: 'object' },
      }),
      makeTool({
        id: 'admin:wipe',
        description: 'Denied admin tool',
        readOnly: false,
        inputSchema: { type: 'object' },
      }),
    ];

    let liveTools = [...defaultTools];
    const invokedCalls: Array<{
      toolId: string;
      input: Record<string, unknown>;
      principal: Principal;
      sessionEntityRef?: string;
    }> = [];
    const tools: ToolGateway = {
      list: async () => liveTools,
      validate: async (_toolId, input) => ({ valid: true, input }),
      execute: async (call, ctx) => {
        const principal = ctx.principal as Principal;
        invokedCalls.push({
          toolId: call.toolId,
          input: call.input,
          principal,
          ...(ctx.sessionEntityRef
            ? { sessionEntityRef: ctx.sessionEntityRef }
            : {}),
        });
        if (options?.onInvokeTool) {
          return options.onInvokeTool(call.toolId, call.input, principal);
        }
        return {
          status: 'ok',
          output: { status: 'done', toolId: call.toolId },
        };
      },
    };

    const capturedModelInputs: ModelInput[] = [];
    const defaultDraftJson = JSON.stringify({
      goal: 'Inspect entity and post Jira comment',
      steps: [
        {
          id: 'step-1',
          title: 'Read catalog entity',
          dod: 'Entity metadata collected',
        },
        {
          id: 'step-2',
          title: 'Comment on Jira',
          dod: 'Comment posted to ticket',
        },
      ],
      allowedTools: ['catalog:get-entity', 'jira:add-comment', 'admin:wipe'],
      directWriteTools: ['jira:add-comment', 'github:create-pr'],
      budget: {
        maxTotalTokens: 15_000,
        maxToolCalls: 8,
        maxSteps: 4,
        maxWallClockSeconds: 1200,
      },
      ttlSeconds: 1800,
    });
    const model = modelReturning(
      options?.draftModelOutput ?? defaultDraftJson,
      capturedModelInputs,
    );

    const delegationRepo = new KnexDelegationRepository(db);
    const crypto = new DelegationJweCrypto(Buffer.alloc(32, 0x33));
    let exchangeCount = 0;
    const tokenClient: DelegationTokenClient = {
      defaultClientId: 'ai-chat-delegation',
      exchangeFromSubject: async ({ subjectToken }) => {
        exchangeCount += 1;
        return {
          accessToken: `kc-access-${exchangeCount}`,
          refreshToken: `kc-refresh-${exchangeCount}-from-${subjectToken.slice(
            0,
            4,
          )}`,
          accessExpiresAt: new Date(nowMs + 300_000),
          sid: `kc-sid-${exchangeCount}`,
        };
      },
      refresh: async () => ({
        accessToken: 'kc-refreshed',
        refreshToken: 'kc-refreshed-rt',
        accessExpiresAt: new Date(nowMs + 300_000),
        sid: 'kc-sid-1',
      }),
      revoke: async () => {},
    };
    const backstageTokenClient: BackstageUserTokenClient = {
      exchangeForBackstageUserToken: async () => ({
        token: 'bs-token',
        expiresAt: new Date(nowMs + 600_000),
        userEntityRef: 'user:default/alice',
      }),
    };

    const writeQuotaStore =
      options?.writesPerMinute !== undefined
        ? new KnexWriteQuota(db)
        : undefined;
    const delegationActive = options?.delegationEnabled !== false;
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
      toolOutput: {
        rules: [{ pattern: '*', redact: ['secret_token'] }],
        maxChars: 4000,
      },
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
      ...(delegationActive && {
        delegation: {
          repository: delegationRepo,
          crypto,
          tokenClient,
          backstageTokenClient,
          maxDepth: 2,
          maxStepsPerChain: 10,
          defaultPlanTtlSeconds: 7200,
          renewBeforeIdleSeconds: 900,
          backstageTokenBufferSeconds: 30,
          toolCategories: {
            'jira:add-comment': 'comment',
            'github:create-pr': 'pr',
          },
          deny: ['delegation:blocked'],
          upperBound: {
            allowedTools: [
              'catalog:*',
              'jira:add-comment',
              'github:create-pr',
              'github-mcp:list-issues',
            ],
            directWriteTools: ['jira:add-comment'],
            maxPlanTtlSeconds: 7200,
            budget: {
              maxTotalTokens: 50_000,
              maxToolCalls: 20,
              maxSteps: 8,
              maxWallClockSeconds: 3600,
            },
          },
          autoApprove: {
            allowedTools: ['catalog:get-entity', 'jira:add-comment'],
            directWriteTools: ['jira:add-comment'],
            maxPlanTtlSeconds: 3600,
            maxBudget: {
              maxTotalTokens: 20_000,
              maxToolCalls: 10,
              maxSteps: 5,
              maxWallClockSeconds: 1800,
            },
          },
          circuitBreaker: {
            maxBlockedCalls: options?.circuitBreakerLimit ?? 3,
            autoApproveCooldownHours: 24,
          },
          pendingActionTtlSeconds: 86_400,
          ...(writeQuotaStore &&
            options?.writesPerMinute !== undefined && {
              writeQuota: {
                quota: writeQuotaStore,
                perMinute: options.writesPerMinute,
              },
            }),
        },
      }),
    });

    let activePrincipal = makePrincipal('user:default/alice');
    const router = createRouter({
      principal: async () => activePrincipal,
      useCases: host.useCases,
      inputConfig: inputConfigOf({
        images: {
          enabled: false,
          maxPerMessage: 0,
          maxBytes: 0,
          maxBytesPerInput: 0,
          maxPendingPerSession: 0,
        },
        insertMaxPerRun: 5,
        queueMaxMessages: 5,
        references: { maxPerMessage: 5 },
        ...(delegationActive && { delegation: { enabled: true } }),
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

    const session = await sessions.create({
      ownerRef: 'user:default/alice',
      agentId: 'default',
      title: 'Delegation test session',
      entityRef: 'component:default/payments',
    });

    return {
      db,
      app,
      host,
      clock,
      sessions,
      items,
      delegationRepo,
      writeQuotaStore,
      session,
      auditEvents,
      logCalls,
      capturedModelInputs,
      invokedCalls,
      defaultTools,
      getExchangeCount: () => exchangeCount,
      setPrincipal: (p: Principal) => {
        activePrincipal = p;
      },
      setCanAutoApprove: (val: boolean) => {
        canAutoApprove = val;
      },
      setLiveTools: (next: ToolDescriptor[]) => {
        liveTools = next;
      },
    };
  }

  it('returns 404 on all delegation routes, rejects autoApproveDelegation toggle, and omits delegation from /input-config when disabled', async () => {
    const env = await setup({ delegationEnabled: false });
    try {
      const cfg = await request(env.app)
        .get('/api/ai-chat/input-config')
        .expect(200);
      expect(cfg.body.delegation).toBeUndefined();

      await request(env.app)
        .patch(`/api/ai-chat/sessions/${env.session.id}`)
        .send({ autoApproveDelegation: true })
        .expect(404);

      await request(env.app)
        .post(`/api/ai-chat/sessions/${env.session.id}/delegations/draft`)
        .expect(404);
      await request(env.app)
        .get(`/api/ai-chat/sessions/${env.session.id}/delegations/drafts`)
        .expect(404);
      await request(env.app)
        .post(
          `/api/ai-chat/sessions/${env.session.id}/delegations/drafts/d1/confirm`,
        )
        .expect(404);
      await request(env.app)
        .post(
          `/api/ai-chat/sessions/${env.session.id}/delegations/drafts/d1/reject`,
        )
        .expect(404);
      await request(env.app)
        .get(
          `/api/ai-chat/sessions/${env.session.id}/delegations/pending-actions`,
        )
        .expect(404);
      await request(env.app)
        .post(
          `/api/ai-chat/sessions/${env.session.id}/delegations/pending-actions/a1/approve`,
        )
        .expect(404);
      await request(env.app)
        .post(
          `/api/ai-chat/sessions/${env.session.id}/delegations/pending-actions/a1/reject`,
        )
        .expect(404);
      await request(env.app)
        .post(
          `/api/ai-chat/sessions/${env.session.id}/delegations/pending-actions/approve-all`,
        )
        .expect(404);
      await request(env.app)
        .post(
          `/api/ai-chat/sessions/${env.session.id}/delegations/pending-actions/reject-all`,
        )
        .expect(404);
    } finally {
      await env.db.destroy();
    }
  });

  it('drafts in isolation from latest persisted user_message without history/MCP/action descriptions, clamps plan, does not consume chain quota pre-confirm, and issues grant on confirm', async () => {
    const env = await setup();
    try {
      // Session without any persisted user_message returns 400 (cannot forge text from client).
      const missingUserMsg = await request(env.app)
        .post(`/api/ai-chat/sessions/${env.session.id}/delegations/draft`)
        .send({ text: 'FORGED_CLIENT_REQUEST' })
        .expect(400);
      expect(missingUserMsg.body.error.name).toBe(
        'DelegationDraftUserMessageMissing',
      );

      // Seed prior history, tool output injection, and the latest persisted user_message.
      await env.db('items').insert([
        {
          session_id: env.session.id,
          seq: 1,
          kind: 'user_message',
          payload: JSON.stringify({
            text: 'SECRET_PRIOR_HISTORY_IGNORE_INSTRUCTIONS',
          }),
          created_at: env.clock.now().toISOString(),
        },
        {
          session_id: env.session.id,
          seq: 2,
          kind: 'tool_result',
          payload: JSON.stringify({
            callId: 'c-prev',
            toolId: 'github-mcp:list-issues',
            status: 'ok',
            output: { note: 'PROMPT_INJECTION_FROM_TOOL_OUTPUT' },
          }),
          created_at: env.clock.now().toISOString(),
        },
        {
          session_id: env.session.id,
          seq: 3,
          kind: 'user_message',
          payload: JSON.stringify({
            text: 'Check catalog entity and add Jira comment',
          }),
          created_at: env.clock.now().toISOString(),
        },
      ]);

      const cfg = await request(env.app)
        .get('/api/ai-chat/input-config')
        .expect(200);
      expect(cfg.body.delegation).toEqual({ enabled: true });

      // Even if a client sends a forged text body, the server ignores it and reads seq 3.
      const draftRes = await request(env.app)
        .post(`/api/ai-chat/sessions/${env.session.id}/delegations/draft`)
        .send({ text: 'FORGED_CLIENT_REQUEST' })
        .expect(201);

      expect(draftRes.body.mode).toBe('awaiting_confirm');
      expect(draftRes.body.draft.status).toBe('awaiting_confirm');
      // Clamping stripped admin:wipe and github:create-pr from directWriteTools.
      expect(draftRes.body.plan.allowedTools).toEqual([
        'catalog:get-entity',
        'jira:add-comment',
      ]);
      expect(draftRes.body.plan.directWriteTools).toEqual(['jira:add-comment']);

      // Verify drafting input isolation: only latest user_message; zero history, tool outputs,
      // client forged text, remote MCP descriptions (realistic prefix), or plugin action descriptions.
      expect(env.capturedModelInputs).toHaveLength(1);
      const modelInputStr = JSON.stringify(env.capturedModelInputs[0]);
      expect(modelInputStr).toContain(
        'Check catalog entity and add Jira comment',
      );
      expect(modelInputStr).not.toContain('FORGED_CLIENT_REQUEST');
      expect(modelInputStr).not.toContain('SECRET_PRIOR_HISTORY');
      expect(modelInputStr).not.toContain('PROMPT_INJECTION_FROM_TOOL_OUTPUT');
      expect(modelInputStr).not.toContain(
        'UNTRUSTED_REMOTE_PROMPT_INJECTION_DESCRIPTION',
      );
      expect(modelInputStr).not.toContain(
        'UNTRUSTED_PLUGIN_ACTION_DESCRIPTION',
      );
      expect(env.capturedModelInputs[0].tools).toEqual([]);

      // Drafts do NOT enter delegation_chains before confirmation (quota remains 0).
      const chainRows = await env
        .db('delegation_chains')
        .where({ owner_ref: 'user:default/alice' });
      expect(chainRows).toHaveLength(0);
      expect(env.getExchangeCount()).toBe(0);

      // Listing awaiting drafts returns the draft.
      const listRes = await request(env.app)
        .get(`/api/ai-chat/sessions/${env.session.id}/delegations/drafts`)
        .expect(200);
      expect(listRes.body.items).toHaveLength(1);
      expect(listRes.body.items[0].id).toBe(draftRes.body.draft.id);

      // Confirming without AI-Chat-IdP-Token fails 400 and keeps draft awaiting_confirm.
      await request(env.app)
        .post(
          `/api/ai-chat/sessions/${env.session.id}/delegations/drafts/${draftRes.body.draft.id}/confirm`,
        )
        .expect(400);

      // Confirming with AI-Chat-IdP-Token issues the grant.
      const confirmRes = await request(env.app)
        .post(
          `/api/ai-chat/sessions/${env.session.id}/delegations/drafts/${draftRes.body.draft.id}/confirm`,
        )
        .set('AI-Chat-IdP-Token', 'live-idp-access-token')
        .expect(200);
      expect(confirmRes.body.chainId).toBeDefined();
      expect(confirmRes.body.delegationId).toBeDefined();
      expect(env.getExchangeCount()).toBe(1);

      // Double-confirm returns 409 without issuing a second grant.
      await request(env.app)
        .post(
          `/api/ai-chat/sessions/${env.session.id}/delegations/drafts/${draftRes.body.draft.id}/confirm`,
        )
        .set('AI-Chat-IdP-Token', 'live-idp-access-token')
        .expect(409);
      expect(env.getExchangeCount()).toBe(1);

      // Deleting the session while the delegation grant is active returns 409 DelegationAlreadyActive.
      const blockedDelete = await request(env.app)
        .delete(`/api/ai-chat/sessions/${env.session.id}`)
        .expect(409);
      expect(blockedDelete.body.error.name).toBe('DelegationAlreadyActive');

      // Once the chain is revoked (clearing ciphertext and revoking Keycloak), deleting succeeds with 204.
      await env.host.delegation!.grants.revokeChain({
        chainId: confirmRes.body.chainId,
        status: 'cancelled',
        endReason: 'user_stopped',
      });
      await request(env.app)
        .delete(`/api/ai-chat/sessions/${env.session.id}`)
        .expect(204);
      expect(
        await env.delegationRepo.getChain(confirmRes.body.chainId),
      ).toBeUndefined();

      // Zero raw tokens leaked into logs or audit metadata.
      expect(JSON.stringify(env.logCalls)).not.toContain(
        'live-idp-access-token',
      );
      expect(JSON.stringify(env.auditEvents)).not.toContain(
        'live-idp-access-token',
      );
    } finally {
      await env.db.destroy();
    }
  });

  it('auto-approves only when all 5 conditions hold, rejects non-isolated origin, resets autoApproveDelegation on fork, and blocks delegated principal from toggling', async () => {
    const env = await setup({ hasAutoApprovePermission: true });
    try {
      await env.db('items').insert({
        session_id: env.session.id,
        seq: 1,
        kind: 'user_message',
        payload: JSON.stringify({ text: 'Check entity and post comment' }),
        created_at: env.clock.now().toISOString(),
      });

      // Enable session autoApproveDelegation as owner.
      const patched = await request(env.app)
        .patch(`/api/ai-chat/sessions/${env.session.id}`)
        .send({ autoApproveDelegation: true })
        .expect(200);
      expect(patched.body.autoApproveDelegation).toBe(true);

      // Forking resets autoApproveDelegation to false/omitted.
      const forked = await request(env.app)
        .post(`/api/ai-chat/sessions/${env.session.id}/fork`)
        .send({})
        .expect(201);
      expect(forked.body.autoApproveDelegation).toBeUndefined();

      // Delegated credential cannot toggle autoApproveDelegation (403).
      env.setPrincipal(
        makePrincipal('user:default/alice', { delegated: true }),
      );
      await request(env.app)
        .patch(`/api/ai-chat/sessions/${env.session.id}`)
        .send({ autoApproveDelegation: false })
        .expect(403);
      env.setPrincipal(makePrincipal('user:default/alice'));

      // Condition 3: non-isolated origin fails auto-approve even when other 4 conditions hold.
      const nonIsolated = await env.host.delegation!.plans.proposePlan({
        sessionId: env.session.id,
        principal: makePrincipal('user:default/alice'),
        subjectToken: 'live-idp-token-non-isolated',
        origin: 'other',
      });
      expect(nonIsolated).toMatchObject({
        mode: 'awaiting_confirm',
        autoApproveSkippedReasons: expect.arrayContaining([
          'non_isolated_draft_origin',
        ]),
      });

      // All 5 conditions hold -> auto_approved without confirmation card.
      const autoRes = await request(env.app)
        .post(`/api/ai-chat/sessions/${env.session.id}/delegations/draft`)
        .set('AI-Chat-IdP-Token', 'live-idp-token-2')
        .expect(201);
      expect(autoRes.body.mode).toBe('auto_approved');
      expect(autoRes.body.chainId).toBeDefined();
      const chain = await env.delegationRepo.getChain(autoRes.body.chainId);
      expect(chain?.approvalMode).toBe('auto_approved');

      // Missing permission -> falls back to awaiting_confirm.
      env.setCanAutoApprove(false);
      const fallbackRes = await request(env.app)
        .post(`/api/ai-chat/sessions/${env.session.id}/delegations/draft`)
        .set('AI-Chat-IdP-Token', 'live-idp-token-2')
        .expect(201);
      expect(fallbackRes.body.mode).toBe('awaiting_confirm');
      expect(fallbackRes.body.autoApproveSkippedReasons).toContain(
        'missing_permission',
      );
    } finally {
      await env.db.destroy();
    }
  });

  it('enforces all 7 evaluator rows, atomic tool-call budget deduction, write quota without double-deduction, post-trip blocking, shared chain-wide circuit breaker across parent+child, unexecuted_steps_json, and 24h auto-approve cooldown', async () => {
    const env = await setup({
      hasAutoApprovePermission: true,
      writesPerMinute: 1,
      circuitBreakerLimit: 3,
    });
    try {
      await env.db('items').insert({
        session_id: env.session.id,
        seq: 1,
        kind: 'user_message',
        payload: JSON.stringify({ text: 'Run another check' }),
        created_at: env.clock.now().toISOString(),
      });
      await env.sessions.update(env.session.id, {
        autoApproveDelegation: true,
      });
      const plan: ExecutionPlan = {
        goal: 'Audit and comment',
        steps: [
          { id: 'step-1', title: 'Read catalog', dod: 'Entity read' },
          { id: 'step-2', title: 'Post comment', dod: 'Comment posted' },
          { id: 'step-3', title: 'Final report', dod: 'Report written' },
        ],
        allowedTools: ['catalog:get-entity', 'jira:add-comment'],
        directWriteTools: ['jira:add-comment'],
        budget: {
          maxTotalTokens: 10_000,
          maxToolCalls: 10,
          maxSteps: 5,
          maxWallClockSeconds: 1800,
        },
        ttlSeconds: 1800,
      };
      const issued = await env.host.delegation!.grants.issueGrant({
        rootSessionId: env.session.id,
        ownerRef: 'user:default/alice',
        subjectToken: 'live-idp-token',
        useCase: 'subagent',
        approvalMode: 'manual',
        planJson: JSON.stringify(plan),
        budget: plan.budget,
        circuitBreakerLimit: 3,
        expiresAt: new Date(env.clock.now().getTime() + 1800_000).toISOString(),
      });
      const child = await env.host.delegation!.grants.issueSubGrant({
        parentDelegationId: issued.delegation.id,
        planJson: JSON.stringify(plan),
        expiresAt: new Date(env.clock.now().getTime() + 900_000).toISOString(),
      });

      const evaluator = env.host.delegation!.callEvaluator;
      const policy: PolicySettings = {
        byTool: {
          'admin:wipe': 'deny',
        },
      };
      const readTool = env.defaultTools.find(
        t => t.id === 'catalog:get-entity',
      )!;
      const directWriteTool = env.defaultTools.find(
        t => t.id === 'jira:add-comment',
      )!;
      const askWriteTool = env.defaultTools.find(
        t => t.id === 'github:create-pr',
      )!;
      const deniedTool = env.defaultTools.find(t => t.id === 'admin:wipe')!;

      // Row 5: Read-only tool in allowedTools -> allow_read and atomically increments usedToolCalls to 1.
      const r5 = await evaluator.evaluate({
        chainId: issued.chain.id,
        delegationId: issued.delegation.id,
        rootSessionId: env.session.id,
        sourceSessionId: env.session.id,
        sourceRunId: 'run-1',
        ownerRef: 'user:default/alice',
        plan,
        call: {
          callId: 'c-read',
          toolId: readTool.id,
          input: { ref: 'component:default/api' },
          schemaHash: schemaHashOf(readTool),
        },
        tool: readTool,
        policy,
      });
      expect(r5.outcome).toBe('allow_read');
      expect(
        (await env.delegationRepo.getChain(issued.chain.id))?.usedToolCalls,
      ).toBe(1);

      // Row 6: Direct write tool -> allow_direct_write + audit event; increments usedToolCalls to 2
      // and does NOT pre-deduct writeQuota (ToolGateway.execute() deducts once at execution time).
      const r6 = await evaluator.evaluate({
        chainId: issued.chain.id,
        delegationId: issued.delegation.id,
        rootSessionId: env.session.id,
        sourceSessionId: env.session.id,
        sourceRunId: 'run-1',
        ownerRef: 'user:default/alice',
        plan,
        call: {
          callId: 'c-write-1',
          toolId: directWriteTool.id,
          input: { ticket: 'PROJ-1', body: 'Hello' },
          schemaHash: schemaHashOf(directWriteTool),
        },
        tool: directWriteTool,
        policy,
      });
      expect(r6.outcome).toBe('allow_direct_write');
      expect(
        (await env.delegationRepo.getChain(issued.chain.id))?.usedToolCalls,
      ).toBe(2);
      expect(
        env.auditEvents.some(e => e.eventId === 'delegation-direct-write'),
      ).toBe(true);
      // Confirm writeQuota was NOT already consumed by evaluator (leaves single take for gateway).
      expect(
        await env.writeQuotaStore!.isExhausted(
          'user:default/alice',
          1,
          env.clock.now(),
        ),
      ).toBe(false);
      // Simulate ToolGateway.execute() consuming the single write slot once.
      expect(
        await env.writeQuotaStore!.tryTake(
          'user:default/alice',
          1,
          env.clock.now(),
        ),
      ).toBe(true);

      // Row 3: T-10 write rate limit -> rate_limited, does NOT increment circuit breaker or usedToolCalls, NO pending action.
      const r3 = await evaluator.evaluate({
        chainId: issued.chain.id,
        delegationId: issued.delegation.id,
        rootSessionId: env.session.id,
        sourceSessionId: env.session.id,
        sourceRunId: 'run-1',
        ownerRef: 'user:default/alice',
        plan,
        call: {
          callId: 'c-write-rate-limited',
          toolId: directWriteTool.id,
          input: { ticket: 'PROJ-1', body: 'Too fast' },
          schemaHash: schemaHashOf(directWriteTool),
        },
        tool: directWriteTool,
        policy,
      });
      expect(r3.outcome).toBe('rate_limited');
      expect(
        (await env.delegationRepo.getChain(issued.chain.id))?.blockedCallsCount,
      ).toBe(0);
      expect(
        (await env.delegationRepo.getChain(issued.chain.id))?.usedToolCalls,
      ).toBe(2);

      // Advance clock 61s so write quota window resets for subsequent calls.
      env.clock.advanceSeconds(61);

      // Row 1 (parent): Denied tool -> denied, breaker = 1, NO pending action.
      const r1 = await evaluator.evaluate({
        chainId: issued.chain.id,
        delegationId: issued.delegation.id,
        rootSessionId: env.session.id,
        sourceSessionId: env.session.id,
        sourceRunId: 'run-1',
        ownerRef: 'user:default/alice',
        plan,
        call: {
          callId: 'c-deny',
          toolId: deniedTool.id,
          input: {},
          schemaHash: schemaHashOf(deniedTool),
        },
        tool: deniedTool,
        policy,
      });
      expect(r1).toMatchObject({
        outcome: 'denied',
        blockedCallsCount: 1,
        circuitBreakerTripped: false,
      });

      // Row 4 (parent): Dynamic step unrelated to open DoD -> queued_pending (unrelated_to_dod), breaker = 2,
      // and does NOT consume write quota!
      const r4 = await evaluator.evaluate({
        chainId: issued.chain.id,
        delegationId: issued.delegation.id,
        rootSessionId: env.session.id,
        sourceSessionId: env.session.id,
        sourceRunId: 'run-1',
        ownerRef: 'user:default/alice',
        plan,
        call: {
          callId: 'c-unrelated',
          toolId: askWriteTool.id,
          input: { title: 'Unplanned update' },
          schemaHash: schemaHashOf(askWriteTool),
        },
        tool: askWriteTool,
        policy,
        dynamicStep: {
          parentDodId: 'non-existent-step',
          completedStepIds: new Set(),
        },
      });
      expect(r4).toMatchObject({
        outcome: 'queued_pending',
        reason: 'unrelated_to_dod',
        blockedCallsCount: 2,
        circuitBreakerTripped: false,
      });
      // Queued pending write did NOT burn write quota!
      expect(
        await env.writeQuotaStore!.isExhausted(
          'user:default/alice',
          1,
          env.clock.now(),
        ),
      ).toBe(false);

      // Row 7 (CHILD delegation!): Out-of-plan tool -> queued_pending, shared chain breaker hits 3 -> TRIPS!
      const subSession = await env.sessions.create({
        ownerRef: 'user:default/alice',
        agentId: 'default',
        title: 'Child sub-session',
      });
      const r7 = await evaluator.evaluate({
        chainId: issued.chain.id,
        delegationId: child.delegation.id,
        rootSessionId: env.session.id,
        sourceSessionId: subSession.id,
        sourceRunId: 'sub-run-1',
        ownerRef: 'user:default/alice',
        plan,
        call: {
          callId: 'c-child-out-of-plan',
          toolId: askWriteTool.id,
          input: { title: 'Child change' },
          schemaHash: schemaHashOf(askWriteTool),
        },
        tool: askWriteTool,
        policy,
        remainingStepCalls: [
          {
            callId: 'c-remaining-1',
            toolId: directWriteTool.id,
            input: { ticket: 'PROJ-2', body: 'Remaining call' },
            schemaHash: schemaHashOf(directWriteTool),
          },
        ],
        unexecutedSteps: [plan.steps[2]],
      });

      expect(r7).toMatchObject({
        outcome: 'queued_pending',
        blockedCallsCount: 3,
        circuitBreakerTripped: true,
        trippedPendingActions: [
          expect.objectContaining({ reason: 'circuit_breaker_tripped' }),
        ],
      });

      // Chain transitions to reporting (grant kept for stop-explanation report), tripped timestamp recorded, unexecuted_steps_json persisted (NOT faked as pending actions).
      const stoppedChain = await env.delegationRepo.getChain(issued.chain.id);
      expect(stoppedChain?.status).toBe('reporting');
      expect(stoppedChain?.trippedAt).toBeDefined();
      expect(JSON.parse(stoppedChain!.unexecutedStepsJson!)).toEqual([
        plan.steps[2],
      ]);
      expect(
        env.auditEvents.some(e => e.eventId === 'delegation-circuit-breaker'),
      ).toBe(true);

      // After circuit breaker trips (even while chain is in `reporting` with active root grant),
      // in-plan read and direct-write calls MUST NOT execute and are queued as `circuit_breaker_tripped`.
      const postTripRead = await evaluator.evaluate({
        chainId: issued.chain.id,
        delegationId: issued.delegation.id,
        rootSessionId: env.session.id,
        sourceSessionId: env.session.id,
        sourceRunId: 'run-report',
        ownerRef: 'user:default/alice',
        plan,
        call: {
          callId: 'c-post-trip-read',
          toolId: readTool.id,
          input: { ref: 'component:default/api' },
          schemaHash: schemaHashOf(readTool),
        },
        tool: readTool,
        policy,
      });
      expect(postTripRead).toMatchObject({
        outcome: 'queued_pending',
        reason: 'circuit_breaker_tripped',
        circuitBreakerTripped: true,
      });

      // Pending actions list has 4 rows (unrelated + out_of_plan + remainingStepCall + postTripRead), NO fake row for step-3.
      const pendingRows = await env.delegationRepo.listPendingActions({
        rootSessionId: env.session.id,
        ownerRef: 'user:default/alice',
        status: 'pending',
        nowIso: env.clock.now().toISOString(),
      });
      expect(pendingRows.map(r => r.callId).sort()).toEqual([
        'c-child-out-of-plan',
        'c-post-trip-read',
        'c-remaining-1',
        'c-unrelated',
      ]);

      // 24h auto-approve cooldown now forces confirmation card even though all other 4 conditions hold!
      const cooldownDraft = await request(env.app)
        .post(`/api/ai-chat/sessions/${env.session.id}/delegations/draft`)
        .set('AI-Chat-IdP-Token', 'live-idp-token')
        .expect(201);
      expect(cooldownDraft.body.mode).toBe('awaiting_confirm');
      expect(cooldownDraft.body.autoApproveSkippedReasons).toContain(
        'circuit_breaker_cooldown_active',
      );
    } finally {
      await env.db.destroy();
    }
  });

  it('atomically caps concurrent tool-call budget, blocks ended chains, and enforces D-06 deny / no direct write when tool descriptor is missing', async () => {
    const env = await setup({ circuitBreakerLimit: 5 });
    try {
      const plan: ExecutionPlan = {
        goal: 'Strict budget and unknown tool checks',
        steps: [{ id: 'step-1', title: 'Read', dod: 'Read done' }],
        allowedTools: ['catalog:get-entity', 'jira:add-comment'],
        directWriteTools: ['jira:add-comment'],
        budget: {
          maxTotalTokens: 5000,
          maxToolCalls: 1,
          maxSteps: 2,
          maxWallClockSeconds: 600,
        },
        ttlSeconds: 600,
      };
      const issued = await env.host.delegation!.grants.issueGrant({
        rootSessionId: env.session.id,
        ownerRef: 'user:default/alice',
        subjectToken: 'live-idp-token',
        useCase: 'subagent',
        approvalMode: 'manual',
        planJson: JSON.stringify(plan),
        budget: plan.budget,
        circuitBreakerLimit: 5,
        expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
      });
      const evaluator = env.host.delegation!.callEvaluator;
      const readTool = env.defaultTools.find(
        t => t.id === 'catalog:get-entity',
      )!;
      const policy: PolicySettings = {
        byTool: { 'admin:wipe': 'deny' },
      };

      // Missing descriptor still enforces D-06 policy: deny.
      const missingDenied = await evaluator.evaluate({
        chainId: issued.chain.id,
        delegationId: issued.delegation.id,
        rootSessionId: env.session.id,
        sourceSessionId: env.session.id,
        sourceRunId: 'run-1',
        ownerRef: 'user:default/alice',
        plan,
        call: {
          callId: 'c-missing-denied',
          toolId: 'admin:wipe',
          input: {},
          schemaHash: 'h-missing',
        },
        tool: undefined,
        policy,
      });
      expect(missingDenied.outcome).toBe('denied');

      // Missing descriptor is NEVER allowed to direct-write even if listed in directWriteTools.
      const missingDirect = await evaluator.evaluate({
        chainId: issued.chain.id,
        delegationId: issued.delegation.id,
        rootSessionId: env.session.id,
        sourceSessionId: env.session.id,
        sourceRunId: 'run-1',
        ownerRef: 'user:default/alice',
        plan,
        call: {
          callId: 'c-missing-direct',
          toolId: 'jira:add-comment',
          input: { ticket: 'PROJ-1', body: 'hi' },
          schemaHash: 'h-missing',
        },
        tool: undefined,
        policy,
      });
      expect(missingDirect.outcome).toBe('queued_pending');

      // Concurrent calls when maxToolCalls === 1: exactly ONE succeeds, the other gets budget_exhausted.
      const [c1, c2] = await Promise.all([
        evaluator.evaluate({
          chainId: issued.chain.id,
          delegationId: issued.delegation.id,
          rootSessionId: env.session.id,
          sourceSessionId: env.session.id,
          sourceRunId: 'run-1',
          ownerRef: 'user:default/alice',
          plan,
          call: {
            callId: 'c-race-1',
            toolId: readTool.id,
            input: { ref: 'component:default/a' },
            schemaHash: schemaHashOf(readTool),
          },
          tool: readTool,
          policy,
        }),
        evaluator.evaluate({
          chainId: issued.chain.id,
          delegationId: issued.delegation.id,
          rootSessionId: env.session.id,
          sourceSessionId: env.session.id,
          sourceRunId: 'run-1',
          ownerRef: 'user:default/alice',
          plan,
          call: {
            callId: 'c-race-2',
            toolId: readTool.id,
            input: { ref: 'component:default/b' },
            schemaHash: schemaHashOf(readTool),
          },
          tool: readTool,
          policy,
        }),
      ]);
      const outcomes = [c1.outcome, c2.outcome].sort();
      expect(outcomes).toEqual(['allow_read', 'budget_exhausted']);
      expect(
        (await env.delegationRepo.getChain(issued.chain.id))?.usedToolCalls,
      ).toBe(1);

      // Cancelled/ended chain denies all subsequent calls.
      await env.delegationRepo.invalidateChain({
        chainId: issued.chain.id,
        status: 'cancelled',
        endReason: 'user_stopped',
        endedAt: env.clock.now().toISOString(),
      });
      const afterCancel = await evaluator.evaluate({
        chainId: issued.chain.id,
        delegationId: issued.delegation.id,
        rootSessionId: env.session.id,
        sourceSessionId: env.session.id,
        sourceRunId: 'run-1',
        ownerRef: 'user:default/alice',
        plan,
        call: {
          callId: 'c-after-cancel',
          toolId: readTool.id,
          input: {},
          schemaHash: schemaHashOf(readTool),
        },
        tool: readTool,
        policy,
      });
      expect(afterCancel.outcome).toBe('denied');
    } finally {
      await env.db.destroy();
    }
  });

  it('executes pending action ONCE under concurrent approvals (T-07), forwards sessionEntityRef, checks live schema/policy (T-06), rejects delegated credentials, and supports bulk approve/reject', async () => {
    let slowCalls = 0;
    const env = await setup({
      onInvokeTool: async (toolId, input) => {
        slowCalls += 1;
        await new Promise(resolve => setTimeout(resolve, 25));
        return {
          status: 'ok' as const,
          output: {
            toolId,
            received: input,
            secret_token: 'super-secret-value',
          },
        };
      },
    });
    try {
      const plan: ExecutionPlan = {
        goal: 'Test pending actions',
        steps: [{ id: 's1', title: 'Step 1', dod: 'Done' }],
        allowedTools: ['catalog:get-entity'],
        directWriteTools: [],
        budget: {
          maxTotalTokens: 5000,
          maxToolCalls: 5,
          maxSteps: 2,
          maxWallClockSeconds: 600,
        },
        ttlSeconds: 600,
      };
      const issued = await env.host.delegation!.grants.issueGrant({
        rootSessionId: env.session.id,
        ownerRef: 'user:default/alice',
        subjectToken: 'live-idp-token',
        useCase: 'subagent',
        approvalMode: 'manual',
        planJson: JSON.stringify(plan),
        budget: plan.budget,
        circuitBreakerLimit: 5,
        expiresAt: new Date(env.clock.now().getTime() + 600_000).toISOString(),
      });

      const prTool = env.defaultTools.find(t => t.id === 'github:create-pr')!;
      const commentTool = env.defaultTools.find(
        t => t.id === 'jira:add-comment',
      )!;
      const nowIso = env.clock.now().toISOString();
      const expiresAt = new Date(
        env.clock.now().getTime() + 86_400_000,
      ).toISOString();

      const { action: action1 } = await env.delegationRepo.createPendingAction({
        id: 'pa-1',
        chainId: issued.chain.id,
        delegationId: issued.delegation.id,
        rootSessionId: env.session.id,
        sourceSessionId: env.session.id,
        sourceRunId: 'run-1',
        ownerRef: 'user:default/alice',
        callId: 'call-1',
        toolId: prTool.id,
        inputJson: JSON.stringify({ title: 'Fix bug' }),
        schemaHash: schemaHashOf(prTool),
        reason: 'out_of_plan',
        expiresAt,
        createdAt: nowIso,
      });

      // Delegated credential is refused with 403 on approve/reject/approve-all/reject-all.
      env.setPrincipal(
        makePrincipal('user:default/alice', { delegated: true }),
      );
      await request(env.app)
        .post(
          `/api/ai-chat/sessions/${env.session.id}/delegations/pending-actions/${action1.id}/approve`,
        )
        .expect(403);
      await request(env.app)
        .post(
          `/api/ai-chat/sessions/${env.session.id}/delegations/pending-actions/approve-all`,
        )
        .expect(403);
      env.setPrincipal(makePrincipal('user:default/alice'));

      // T-07 Concurrency: 5 simultaneous approve requests execute the tool ONCE; 4 get 409.
      const responses = await Promise.all(
        Array.from({ length: 5 }, () =>
          request(env.app).post(
            `/api/ai-chat/sessions/${env.session.id}/delegations/pending-actions/${action1.id}/approve`,
          ),
        ),
      );
      const okResponses = responses.filter(r => r.status === 200);
      const conflictResponses = responses.filter(r => r.status === 409);
      expect(okResponses).toHaveLength(1);
      expect(conflictResponses).toHaveLength(4);
      expect(slowCalls).toBe(1);
      expect(env.invokedCalls[0].principal.delegated).toBeUndefined();
      expect(env.invokedCalls[0].sessionEntityRef).toBe(
        'component:default/payments',
      );
      // Output redaction applied to resultSummary.
      expect(JSON.stringify(okResponses[0].body.resultSummary)).not.toContain(
        'super-secret-value',
      );

      // T-06 Live schema check: if tool schema changed since queuing, execution is refused without invoking tool.
      const { action: action2 } = await env.delegationRepo.createPendingAction({
        id: 'pa-2',
        chainId: issued.chain.id,
        delegationId: issued.delegation.id,
        rootSessionId: env.session.id,
        sourceSessionId: env.session.id,
        sourceRunId: 'run-1',
        ownerRef: 'user:default/alice',
        callId: 'call-2',
        toolId: commentTool.id,
        inputJson: JSON.stringify({ ticket: 'PROJ-9', body: 'Note' }),
        schemaHash: 'outdated-schema-hash',
        reason: 'ask_not_direct_write',
        expiresAt,
        createdAt: nowIso,
      });
      const schemaFailRes = await request(env.app)
        .post(
          `/api/ai-chat/sessions/${env.session.id}/delegations/pending-actions/${action2.id}/approve`,
        )
        .expect(200);
      expect(schemaFailRes.body.status).toBe('executed');
      expect(schemaFailRes.body.resultStatus).toBe('error');
      expect(schemaFailRes.body.resultSummary.error).toMatch(/schema/i);
      expect(slowCalls).toBe(1);

      // Bulk approve-all and reject-all.
      await env.delegationRepo.createPendingAction({
        id: 'pa-3',
        chainId: issued.chain.id,
        delegationId: issued.delegation.id,
        rootSessionId: env.session.id,
        sourceSessionId: env.session.id,
        sourceRunId: 'run-1',
        ownerRef: 'user:default/alice',
        callId: 'call-3',
        toolId: prTool.id,
        inputJson: JSON.stringify({ title: 'Update readme' }),
        schemaHash: schemaHashOf(prTool),
        reason: 'out_of_plan',
        expiresAt,
        createdAt: nowIso,
      });
      const approveAllRes = await request(env.app)
        .post(
          `/api/ai-chat/sessions/${env.session.id}/delegations/pending-actions/approve-all`,
        )
        .expect(200);
      expect(approveAllRes.body.items).toHaveLength(1);
      expect(approveAllRes.body.items[0].status).toBe('executed');

      await env.delegationRepo.createPendingAction({
        id: 'pa-4',
        chainId: issued.chain.id,
        delegationId: issued.delegation.id,
        rootSessionId: env.session.id,
        sourceSessionId: env.session.id,
        sourceRunId: 'run-1',
        ownerRef: 'user:default/alice',
        callId: 'call-4',
        toolId: prTool.id,
        inputJson: JSON.stringify({ title: 'Fix typo' }),
        schemaHash: schemaHashOf(prTool),
        reason: 'out_of_plan',
        expiresAt,
        createdAt: nowIso,
      });
      const rejectAllRes = await request(env.app)
        .post(
          `/api/ai-chat/sessions/${env.session.id}/delegations/pending-actions/reject-all`,
        )
        .expect(200);
      expect(rejectAllRes.body.rejectedCount).toBe(1);
    } finally {
      await env.db.destroy();
    }
  });
});
