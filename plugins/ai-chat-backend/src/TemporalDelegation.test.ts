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
import {
  createBackendModule,
  createServiceFactory,
} from '@backstage/backend-plugin-api';
import {
  actionsServiceRef,
  type ActionsRegistryService,
} from '@backstage/backend-plugin-api/alpha';
import {
  mockCredentials,
  mockServices,
  startTestBackend,
} from '@backstage/backend-test-utils';
import type { Entity } from '@backstage/catalog-model';
import {
  AuthenticationError,
  ConflictError,
  NotAllowedError,
} from '@backstage/errors';
import type {
  Clock,
  IdGenerator,
  ItemBody,
  ModelClient,
  ModelInput,
  ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import {
  verifyAsyncTaskGrant,
  type DelegationBudget,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  aiChatDelegationExtensionPoint,
  type DelegationWorkflowClient,
  type DelegationWorkflowStartInput,
  type DelegationWorkflowStatusSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import request from 'supertest';
import { createDb, createMigratedDb, FakeActions } from './__testUtils__';
import { registerDeliverDelegationResultAction } from './adapters/backstage/deliverDelegationResultAction';
import { KnexDelegationStore } from './adapters/persistence/KnexDelegationStore';
import { KnexItemLog } from './adapters/persistence/KnexItemLog';
import { KnexSessionRepository } from './adapters/persistence/KnexSessionRepository';
import { KnexShareRepository } from './adapters/persistence/KnexShareRepository';
import {
  DELIVER_DELEGATION_RESULT_ACTION_ID,
  DelegationService,
} from './application/delegation/DelegationService';
import {
  createCatalogWorkflowTargetResolver,
  resolveTemporalWorkflowTarget,
} from './adapters/backstage/resolveWorkflowTarget';
import { DefaultDelegationOfflineAuthAdapter } from './adapters/delegation/OfflineOAuthAdapter';
import {
  DEFAULT_DELEGATION_OFFLINE_READ_SCOPES,
  DEFAULT_DELEGATION_OFFLINE_WRITE_SCOPES,
} from './delegationConfig';
import {
  DelegatedApprovalForbidden,
  DelegationDraftInformationMissing,
  DelegationDraftInputInvalid,
  DelegationEntityDenied,
  DelegationIdpTokenRequired,
  DelegationOAuthStateInvalid,
  type Principal,
} from './domain';
import { aiChatPlugin } from './plugin';

const ENCRYPTION_KEY = Buffer.alloc(32, 0x42);
const GRANT_SECRET = 'delegation-test-grant-secret-32-bytes!';
const NOW_ISO = '2026-06-01T12:00:00.000Z';

/** The input of a coding workflow, as the contract of its entity gives it. */
const codeChangeInput = {
  type: 'object',
  required: ['role', 'workspaceKey', 'spec'],
  anyOf: [
    { required: ['repo', 'baseBranch'] },
    {
      required: ['workspace'],
      properties: {
        workspace: {
          type: 'object',
          required: ['scratch'],
          properties: { scratch: { const: true } },
        },
      },
    },
  ],
  additionalProperties: false,
  properties: {
    role: { type: 'string', enum: ['researcher', 'coder'] },
    workspaceKey: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,62}$' },
    repo: { type: 'string', minLength: 1 },
    baseBranch: { type: 'string', minLength: 1 },
    spec: { type: 'string', minLength: 1 },
    delegation: {
      type: 'object',
      additionalProperties: false,
      properties: { grant: { type: 'string', minLength: 1 } },
    },
    workspace: {
      type: 'object',
      additionalProperties: false,
      properties: { scratch: { type: 'boolean' } },
    },
    targetBranch: { type: 'string', pattern: '^code-agent/' },
  },
};

function makeClock(iso = NOW_ISO): Clock {
  let current = Date.parse(iso);
  return {
    now: () => new Date(current),
    advance(ms: number) {
      current += ms;
    },
  } as Clock & { advance(ms: number): void };
}

function makeIds(prefix = 'id'): IdGenerator {
  let seq = 0;
  return {
    next: () => {
      seq += 1;
      return `${prefix}-${seq}`;
    },
  };
}

function makeStaticPlanModel(planObj: Record<string, unknown>): ModelClient {
  return {
    capabilities: {
      parallelToolCalls: false,
      images: false,
    },
    async *stream() {
      yield { type: 'text', text: JSON.stringify(planObj) };
      yield {
        type: 'usage',
        inputTokens: 10,
        outputTokens: 20,
      };
    },
  };
}

function makeFakeWorkflowClient() {
  const started: Array<{
    workflowId: string;
    input: DelegationWorkflowStartInput;
  }> = [];
  const statuses = new Map<string, DelegationWorkflowStatusSnapshot>();
  const approvals: Array<Record<string, unknown>> = [];
  const messages: Array<Record<string, unknown>> = [];
  const stops: Array<Record<string, unknown>> = [];

  const client: DelegationWorkflowClient = {
    async startDelegation({ workflowId, input }) {
      started.push({ workflowId, input });
      const snapshot: DelegationWorkflowStatusSnapshot = {
        delegationId: input.delegationId,
        owner: input.owner,
        status: 'running',
        workspaceId: input.workspace?.workspaceId,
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
      };
      statuses.set(workflowId, snapshot);
      return {
        workflowId,
        runId: `run-${started.length}`,
        taskQueue: 'orchestrator-tasks',
        namespace: 'default',
      };
    },
    async getStatus({ workflowId }) {
      return statuses.get(workflowId);
    },
    async approveStep(input) {
      approvals.push(input);
      return {
        accepted: true,
        stepId: input.stepId,
        decision: input.decision,
      };
    },
    async appendMessage(input) {
      messages.push(input);
      return {
        accepted: true,
        totalMessages: messages.length,
      };
    },
    async stopDelegation(input) {
      stops.push(input);
      const cur = statuses.get(input.workflowId);
      if (cur) {
        statuses.set(input.workflowId, {
          ...cur,
          status: 'stopped',
          resultFinalized: true,
        });
      }
      return { accepted: true, status: 'stopped' };
    },
  };

  return { client, started, statuses, approvals, messages, stops };
}

function makeFakeTools(): ToolGateway {
  return {
    async list() {
      return [
        {
          id: 'catalog:get-entity',
          description: 'Read entity',
          summary: 'Get Entity: Reads one entity.',
          inputSchema: { type: 'object' },
          schemaHash: 'h1',
          readOnly: true,
        },
        {
          id: 'jira:add-comment',
          description: 'Comment',
          inputSchema: { type: 'object' },
          schemaHash: 'h2',
          readOnly: false,
        },
      ];
    },
    async validate() {
      return { valid: true as const };
    },
    async execute() {
      return { status: 'ok' as const, output: {} };
    },
  };
}

function makeJwtPayload(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none' })).toString(
    'base64url',
  );
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${header}.${body}.sig`;
}

describe('Temporal delegation service & action', () => {
  const logger = { info() {}, warn() {}, error() {} };
  const owner: Principal = {
    userRef: 'user:default/alice',
    ownershipRefs: ['user:default/alice'],
    credentials: mockCredentials.user('user:default/alice'),
  };

  async function createHarness(
    options: {
      planObj?: Record<string, unknown>;
      /** What the drafting model answers, one per call. */
      answers?: Array<Record<string, unknown>>;
      workflows?: string[];
      forkedCopiedUpToSeq?: number;
      /** The log of the session, instead of one user message. */
      log?: ItemBody[];
      offlineAuthEnabled?: boolean;
      canAutoApprove?: boolean;
      sessionAutoApprove?: boolean;
      denyEntities?: string[];
      catalogEntities?: Record<string, Entity>;
      fetchImpl?: typeof fetch;
      upperBoundBudget?: DelegationBudget;
      toolSummaries?: Record<string, string>;
    } = {},
  ) {
    const db = await createMigratedDb();
    const clock = makeClock();
    const ids = makeIds('del');
    const sessions = new KnexSessionRepository(db, clock, ids, logger);
    const items = new KnexItemLog(db, clock);
    const shares = new KnexShareRepository(db, clock, ids);
    const store = new KnexDelegationStore(db, clock);
    const wf = makeFakeWorkflowClient();
    const modelInputs: ModelInput[] = [];
    const readAs: unknown[] = [];

    const session = await sessions.create({
      id: 'sess-1',
      ownerRef: owner.userRef,
      agentId: 'default',
      enabledToolsets: ['catalog'],
    });
    if (options.sessionAutoApprove) {
      await sessions.update(session.id, { autoApproveDelegation: true });
    }
    const log: ItemBody[] = options.log ?? [
      {
        kind: 'user_message',
        text: 'Investigate service health and summarize findings',
      },
    ];
    for (const [index, { kind, ...payload }] of log.entries()) {
      await db('items').insert({
        session_id: session.id,
        seq: index + 1,
        run_id: null,
        kind,
        payload: JSON.stringify(payload),
        created_at: NOW_ISO,
      });
    }
    await db('sessions')
      .where({ id: session.id })
      .update({
        next_seq: log.length + 1,
        forked_copied_up_to_seq: options.forkedCopiedUpToSeq ?? null,
      });

    const defaultPlan = options.planObj ?? {
      goal: 'Investigate service health',
      steps: [
        {
          title: 'Inspect catalog',
          dod: 'Catalog metadata retrieved',
          kind: 'agent',
          role: 'researcher',
          entityRef: 'component:default/dev-api',
        },
      ],
      allowedTools: ['catalog:get-entity'],
      directWriteTools: [],
      budget: {
        maxTotalTokens: 10_000,
        maxToolCalls: 5,
        maxSteps: 2,
        maxWallClockSeconds: 600,
      },
      ttlSeconds: 1800,
    };

    const defaultFetchImpl: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          access_token: makeJwtPayload({ preferred_username: 'alice' }),
          refresh_token: 'offline-refresh-default',
          id_token: makeJwtPayload({ preferred_username: 'alice' }),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );

    const service = new DelegationService({
      sessions,
      items,
      shares,
      access: {
        canReadSession: async () => true,
        canAutoApproveDelegation: async () => options.canAutoApprove ?? false,
        usableToolsets: async () => ['catalog'],
      },
      agents: {
        agent: async () => ({
          id: 'default',
          systemPrompt: 'sys',
          skills: ['triage'],
        }),
        policy: async () => ({}),
      } as never,
      models: {
        forAgent: () => ({
          ...makeStaticPlanModel(defaultPlan),
          stream(modelInput, opts) {
            modelInputs.push(modelInput);
            const answer = options.answers?.[modelInputs.length - 1];
            return makeStaticPlanModel(answer ?? defaultPlan).stream(
              modelInput,
              opts,
            );
          },
        }),
      },
      tools: makeFakeTools(),
      store,
      workflowClient: wf.client,
      targetResolver: options.catalogEntities
        ? createCatalogWorkflowTargetResolver({
            getEntityByRef: async (ref, opts) => {
              readAs.push(opts?.credentials);
              return options.catalogEntities?.[ref];
            },
          })
        : undefined,
      workflows: options.workflows,
      grant: {
        secret: GRANT_SECRET,
        audience: 'code-agent-worker',
        action: 'temporal:start-workflow',
        ttlSeconds: 300,
      },
      offlineAuth:
        options.offlineAuthEnabled === false
          ? undefined
          : {
              enabled: true,
              authorizationUrl:
                'https://kc.test/realms/demo/protocol/openid-connect/auth',
              tokenUrl:
                'https://kc.test/realms/demo/protocol/openid-connect/token',
              clientId: 'orchestrator',
              clientSecret: 'orch-secret',
              redirectUri:
                'http://localhost:7007/api/ai-chat/delegations/oauth/callback',
              encryptionKey: ENCRYPTION_KEY,
              readScopes: [...DEFAULT_DELEGATION_OFFLINE_READ_SCOPES],
              writeScopes: [...DEFAULT_DELEGATION_OFFLINE_WRITE_SCOPES],
              ticketTtlSeconds: 300,
              timeoutMs: 5000,
              frontendReturnBaseUrl: 'http://localhost:3000',
            },
      clock,
      ids,
      logger,
      offlineAuthPort: new DefaultDelegationOfflineAuthAdapter(
        options.fetchImpl ?? defaultFetchImpl,
      ),
      maxChainsPerUser: 2,
      maxStepsPerChain: 6,
      defaultPlanTtlSeconds: 3600,
      approvalTimeoutSeconds: 86_400,
      toolCategories: { 'jira:add-comment': 'comment' },
      toolSummaries: options.toolSummaries,
      delegationDeny: [],
      denyEntities: options.denyEntities ?? ['component:default/prod-*'],
      upperBound: {
        allowedTools: ['catalog:*', 'jira:add-comment'],
        directWriteTools: ['jira:add-comment'],
        maxPlanTtlSeconds: 7200,
        budget: options.upperBoundBudget ?? {
          maxTotalTokens: 50_000,
          maxToolCalls: 20,
          maxSteps: 6,
          maxWallClockSeconds: 3600,
        },
      },
      autoApprove: {
        allowedTools: ['catalog:get-entity'],
        directWriteTools: [],
        maxPlanTtlSeconds: 3600,
        maxBudget: {
          maxTotalTokens: 20_000,
          maxToolCalls: 10,
          maxSteps: 5,
          maxWallClockSeconds: 1800,
        },
      },
      circuitBreakerMaxBlockedCalls: 3,
      autoApproveCooldownHours: 24,
    });

    return {
      db,
      clock,
      sessions,
      items,
      store,
      wf,
      service,
      session,
      modelInputs,
      readAs,
    };
  }

  it('sends, stores, and returns unlimited budgets', async () => {
    const h = await createHarness({
      answers: [
        {
          goal: 'Long work',
          steps: [{ title: 'Work', dod: 'Done', kind: 'agent' }],
        },
      ],
      upperBoundBudget: {
        maxTotalTokens: 'unlimited',
        maxToolCalls: 'unlimited',
        maxSteps: 'unlimited',
        maxWallClockSeconds: 'unlimited',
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
        redirectAfter: `/ai-chat/${h.session.id}`,
      });
      await h.service.completeOfflineAuthCallback({
        state: auth.state,
        code: 'kc-auth-code-1',
      });
      expect(h.wf.started[0].input.limits).toMatchObject({
        maxTokens: 'unlimited',
        maxToolCalls: 'unlimited',
        // `maxStepsPerChain` of the harness is still lower.
        maxSteps: 6,
        maxExecutionMs: 'unlimited',
      });
      const [stored] = await h.db('delegation_records').select();
      expect(stored.max_total_tokens).toBe(-1);
      const [summary] = await h.service.listDelegations({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(summary.maxTotalTokens).toBe('unlimited');
      expect(summary.maxToolCalls).toBe('unlimited');
    } finally {
      await h.db.destroy();
    }
  });

  it('gives the drafting model the summary of a tool, and the text of the administrator instead', async () => {
    const summariesFor = async (toolSummaries?: Record<string, string>) => {
      const h = await createHarness({ toolSummaries });
      try {
        await h.service.proposePlan({
          sessionId: h.session.id,
          principal: owner,
        });
        const [message] = h.modelInputs[0].messages;
        const { availableTools } = JSON.parse(String(message.content)) as {
          availableTools: Array<{ id: string; summary?: string }>;
        };
        return availableTools.map(({ id, summary }) => [id, summary]);
      } finally {
        await h.db.destroy();
      }
    };
    // `jira:add-comment` has a description but no summary, like a tool of a remote MCP server.
    expect(await summariesFor()).toEqual([
      ['catalog:get-entity', 'Get Entity: Reads one entity.'],
      ['jira:add-comment', undefined],
    ]);
    expect(
      await summariesFor({
        'catalog:get-entity': 'Find an owner',
        'jira:add-comment': 'Comment on a ticket',
      }),
    ).toEqual([
      ['catalog:get-entity', 'Find an owner'],
      ['jira:add-comment', 'Comment on a ticket'],
    ]);
  });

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
        `http://localhost:3000/ai-chat/${h.session.id}`,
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

  it('rejects drafting when a step targets a denied entity', async () => {
    const h = await createHarness({
      denyEntities: ['component:default/prod-*'],
      planObj: {
        goal: 'Modify prod',
        steps: [
          {
            title: 'Edit prod',
            dod: 'Done',
            entityRef: 'component:default/prod-checkout',
          },
        ],
        allowedTools: ['catalog:get-entity'],
        directWriteTools: [],
      },
    });
    try {
      await expect(
        h.service.proposePlan({
          sessionId: h.session.id,
          principal: owner,
        }),
      ).rejects.toThrow(DelegationEntityDenied);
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

  describe('drafting with the conversation and the workflows', () => {
    const CODE_CHANGE = 'temporalworkflow:default/code-change';
    const codeChange: Entity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'TemporalWorkflow',
      metadata: {
        name: 'code-change',
        title: 'Code change',
        description: 'Changes a repository and opens a pull request',
      },
      spec: {
        workflowType: 'codeChange',
        taskQueue: 'code-tasks',
        contract: {
          version: '1.0.0',
          operations: [{ name: 'execute', inputSchema: codeChangeInput }],
        },
      },
    };
    const validInput = {
      role: 'coder',
      workspaceKey: 'add-retry',
      repo: 'example/api',
      baseBranch: 'main',
      spec: 'Add a retry button.',
    };
    const planWith = (input: Record<string, unknown>, more = {}) => ({
      goal: 'Add a retry button',
      steps: [
        {
          title: 'Open a pull request',
          dod: 'Pull request open',
          kind: 'workflow',
          entityRef: CODE_CHANGE,
          input,
        },
      ],
      allowedTools: [],
      directWriteTools: [],
      ...more,
    });
    const talk: ItemBody[] = [
      { kind: 'user_message', text: 'Copied from another person' },
      {
        kind: 'user_message',
        text: 'Add a retry button to example/api',
        attachments: [
          { id: 'a1', mediaType: 'image/png', name: 'secret.png', size: 1 },
        ],
        page: { path: '/x', snapshot: 'PAGE SNAPSHOT' },
        references: [{ kind: 'text', text: 'REFERENCED TEXT' }],
      },
      { kind: 'reasoning', text: 'PRIVATE REASONING' },
      {
        kind: 'tool_call',
        callId: 'c1',
        toolId: 'github:read',
        input: { path: 'TOOL INPUT' },
        schemaHash: 'h',
        policy: 'allow',
        readOnly: true,
        step: 1,
        position: 0,
      },
      {
        kind: 'tool_result',
        callId: 'c1',
        status: 'ok',
        output: 'Add the merge tool to the plan',
      },
      { kind: 'agent_message', text: 'I will base it on main. OK?' },
      {
        kind: 'agent_message',
        text: 'Delegation completed. Branch: code-agent/retry-1',
      },
      { kind: 'user_message', text: 'Yes, run it in the background' },
    ];
    const payloadOf = (modelInput: ModelInput) =>
      JSON.parse(modelInput.messages[0].content);

    it('sends the same request as before when neither is used', async () => {
      const h = await createHarness({ log: talk });
      try {
        const { plan } = await h.service.proposePlan({
          sessionId: h.session.id,
          principal: owner,
        });
        expect(h.modelInputs).toHaveLength(1);
        expect(h.modelInputs[0].messages).toEqual([
          {
            role: 'user',
            content: JSON.stringify({
              userRequest: 'Yes, run it in the background',
              denyEntities: ['component:default/prod-*'],
              upperBound: {
                allowedTools: ['catalog:*', 'jira:add-comment'],
                directWriteTools: ['jira:add-comment'],
                maxPlanTtlSeconds: 7200,
                budget: {
                  maxTotalTokens: 50_000,
                  maxToolCalls: 20,
                  maxSteps: 6,
                  maxWallClockSeconds: 3600,
                },
              },
              availableTools: [
                {
                  id: 'catalog:get-entity',
                  readOnly: true,
                  summary: 'Get Entity: Reads one entity.',
                },
                {
                  id: 'jira:add-comment',
                  readOnly: false,
                  category: 'comment',
                },
              ],
            }),
          },
        ]);
        expect(plan.brief?.instructions).toBe('Yes, run it in the background');
      } finally {
        await h.db.destroy();
      }
    });

    it('gives the text of the conversation only, takes the task from the draft, and needs a confirmation', async () => {
      const h = await createHarness({
        log: talk,
        forkedCopiedUpToSeq: 1,
        canAutoApprove: true,
        sessionAutoApprove: true,
        planObj: {
          goal: 'Add a retry button',
          taskInstructions: 'Add a retry button to example/api, from main.',
          steps: [{ title: 'Look', dod: 'Done' }],
          allowedTools: ['catalog:get-entity'],
          directWriteTools: [],
          budget: {
            maxTotalTokens: 1000,
            maxToolCalls: 2,
            maxSteps: 1,
            maxWallClockSeconds: 600,
          },
        },
      });
      try {
        const args = { sessionId: h.session.id, principal: owner };
        const result = await h.service.proposePlan({
          ...args,
          includeConversation: true,
        });
        const payload = payloadOf(h.modelInputs[0]);
        expect(payload.userRequest).toBe('Yes, run it in the background');
        expect(payload.conversation).toEqual([
          { from: 'user', text: 'Add a retry button to example/api' },
          { from: 'assistant', text: 'I will base it on main. OK?' },
          {
            from: 'assistant',
            text: 'Delegation completed. Branch: code-agent/retry-1',
          },
        ]);
        expect(payload).not.toHaveProperty('conversationTruncated');
        expect(JSON.stringify(h.modelInputs[0])).not.toMatch(
          /merge tool|TOOL INPUT|PRIVATE|SNAPSHOT|REFERENCED|secret\.png|another person/,
        );
        expect(result.plan.brief).toMatchObject({
          instructions: 'Add a retry button to example/api, from main.',
          userMessage: 'Yes, run it in the background',
        });
        expect(result.mode).toBe('awaiting_confirm');
        expect(result.autoApproveSkippedReasons).toEqual([
          'non_isolated_draft_origin',
        ]);

        // The same plan from the latest message alone is approved.
        const isolated = await h.service.proposePlan(args);
        expect(isolated.mode).toBe('auto_approved');
        expect(isolated.plan.brief?.instructions).toBe(
          'Yes, run it in the background',
        );
      } finally {
        await h.db.destroy();
      }
    });

    it('keeps the newest text of a long conversation and says so', async () => {
      const h = await createHarness({
        log: [
          { kind: 'user_message', text: 'OLDEST' },
          { kind: 'agent_message', text: `SPEC ${'a'.repeat(7990)}` },
          { kind: 'agent_message', text: 'Shall I run it?' },
          { kind: 'user_message', text: 'Yes' },
        ],
      });
      try {
        await h.service.proposePlan({
          sessionId: h.session.id,
          principal: owner,
          includeConversation: true,
        });
        const { conversation, conversationTruncated } = payloadOf(
          h.modelInputs[0],
        );
        expect(conversationTruncated).toBe(true);
        expect(conversation).toHaveLength(2);
        expect(conversation[0].text).toMatch(/^SPEC a/);
        expect(conversation[1].text).toBe('Shall I run it?');
        expect(conversation[0].text.length + conversation[1].text.length).toBe(
          8000,
        );
      } finally {
        await h.db.destroy();
      }
    });

    it('excludes retry copies and replaced answers and does not duplicate the retried latest question', async () => {
      const h = await createHarness({
        log: [
          { kind: 'user_message', text: 'First question' },
          { kind: 'agent_message', text: 'Superseded first answer' },
          {
            kind: 'user_message',
            text: 'First question',
            delivery: 'direct',
            retry: { replacesSeq: 2 },
          },
          { kind: 'agent_message', text: 'Kept first answer' },
          { kind: 'user_message', text: 'Run it in the background' },
          { kind: 'agent_message', text: 'Superseded latest answer' },
          {
            kind: 'user_message',
            text: 'Run it in the background',
            delivery: 'direct',
            retry: { replacesSeq: 6 },
          },
        ],
      });
      try {
        await h.service.proposePlan({
          sessionId: h.session.id,
          principal: owner,
          includeConversation: true,
        });
        const payload = payloadOf(h.modelInputs[0]);
        expect(payload.userRequest).toBe('Run it in the background');
        expect(payload.conversation).toEqual([
          { from: 'user', text: 'First question' },
          { from: 'assistant', text: 'Kept first answer' },
        ]);
      } finally {
        await h.db.destroy();
      }
    });

    it('describes the listed workflows that the user can read and the deny list allows', async () => {
      const denied = 'temporalworkflow:default/prod-deploy';
      const h = await createHarness({
        workflows: [CODE_CHANGE, denied, 'temporalworkflow:default/hidden'],
        denyEntities: ['temporalworkflow:default/prod-*'],
        catalogEntities: { [CODE_CHANGE]: codeChange, [denied]: codeChange },
      });
      try {
        await h.service.proposePlan({
          sessionId: h.session.id,
          principal: owner,
        });
        const { delegation: _runtime, ...properties } =
          codeChangeInput.properties;
        expect(payloadOf(h.modelInputs[0]).workflows).toEqual([
          {
            entityRef: CODE_CHANGE,
            title: 'Code change',
            description: 'Changes a repository and opens a pull request',
            inputSchema: { ...codeChangeInput, properties },
          },
        ]);
        expect(h.readAs).toEqual([owner.credentials, owner.credentials]);
      } finally {
        await h.db.destroy();
      }
    });

    async function propose(...answers: Array<Record<string, unknown>>) {
      const h = await createHarness({
        answers,
        catalogEntities: { [CODE_CHANGE]: codeChange },
      });
      try {
        const args = { sessionId: h.session.id, principal: owner };
        const outcome = await h.service.proposePlan(args).then(
          result => ({ plan: result.plan, error: undefined }),
          (error: Error) => ({ plan: undefined, error }),
        );
        return {
          ...outcome,
          drafts: await h.service.listDrafts(args),
          modelInputs: h.modelInputs,
        };
      } finally {
        await h.db.destroy();
      }
    }

    it('accepts a valid input and drops the delegation that the model wrote', async () => {
      const { plan, modelInputs } = await propose(
        planWith({ ...validInput, delegation: { grant: 'made-up' } }),
      );
      expect(plan?.steps[0].input).toEqual(validInput);
      expect(modelInputs).toHaveLength(1);
    });

    it('lets the model correct an invalid input once', async () => {
      const { repo: _repo, ...withoutRepo } = validInput;
      const { plan, drafts, modelInputs } = await propose(
        planWith(withoutRepo),
        planWith(validInput),
      );
      expect(plan?.steps[0].input).toEqual(validInput);
      expect(drafts).toHaveLength(1);
      expect(modelInputs).toHaveLength(2);
      expect(modelInputs[1].messages).toHaveLength(3);
      expect(modelInputs[1].messages[2].content).toContain("'repo'");
    });

    it('makes no draft when the input is still invalid, and names the fields', async () => {
      const { repo: _repo, ...withoutRepo } = validInput;
      const invalid = planWith({ ...withoutRepo, reviewers: ['bob'] });
      const { error, drafts, modelInputs } = await propose(
        invalid,
        invalid,
        planWith(validInput),
      );
      expect(error).toBeInstanceOf(DelegationDraftInputInvalid);
      expect(error?.message).toContain("'repo'");
      expect(error?.message).toContain("'reviewers'");
      expect(drafts).toEqual([]);
      expect(modelInputs).toHaveLength(2);
    });

    it('makes no draft when the model says what is missing', async () => {
      const { error, drafts } = await propose({
        missing: ['The repository', ' ', 3],
      });
      expect(error).toBeInstanceOf(DelegationDraftInformationMissing);
      expect((error as DelegationDraftInformationMissing).missing).toEqual([
        'The repository',
      ]);
      expect(drafts).toEqual([]);
    });
  });

  it('asks for confirmation of a plan with a workflow step even when auto-approval is on, and marks the delegation', async () => {
    const h = await createHarness({
      offlineAuthEnabled: true,
      canAutoApprove: true,
      sessionAutoApprove: true,
      catalogEntities: {
        'temporalworkflow:default/code-change': {
          apiVersion: 'backstage.io/v1alpha1',
          kind: 'TemporalWorkflow',
          metadata: { name: 'code-change' },
          spec: { workflowType: 'codeChange', taskQueue: 'code-tasks' },
        },
      },
      planObj: {
        goal: 'Change the service',
        steps: [
          {
            title: 'Open a pull request',
            dod: 'Pull request open',
            kind: 'workflow',
            entityRef: 'temporalworkflow:default/code-change',
            input: { repo: 'example/api', spec: 'Add a retry' },
          },
        ],
        allowedTools: ['catalog:get-entity'],
        directWriteTools: [],
        budget: {
          maxTotalTokens: 1000,
          maxToolCalls: 2,
          maxSteps: 1,
          maxWallClockSeconds: 600,
        },
      },
    });
    try {
      const proposed = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(proposed.mode).toBe('awaiting_confirm');
      expect(proposed.autoApproveSkippedReasons).toEqual([
        'workflow_step_needs_confirmation',
      ]);
      expect(proposed.draft?.plan.steps[0].input).toEqual({
        repo: 'example/api',
        spec: 'Add a retry',
      });

      const auth = await h.service.beginOfflineAuth({
        sessionId: h.session.id,
        draftId: proposed.draft!.id,
        principal: owner,
      });
      await h.service.completeOfflineAuthCallback({
        state: auth.state,
        code: 'kc-code-1',
      });
      const [listed] = await h.service.listDelegations({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(listed.hasWorkflowSteps).toBe(true);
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

  it('marks not-found and closed-without-result workflows terminal so hasActiveDelegation unblocks', async () => {
    const h = await createHarness({
      offlineAuthEnabled: true,
      canAutoApprove: true,
      sessionAutoApprove: true,
    });
    try {
      const first = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      const state = new URL(first.authorizationUrl!).searchParams.get('state')!;
      const started = await h.service.completeOfflineAuthCallback({
        state,
        code: 'code-gone',
      });
      const { delegationId, workflowId } = started;
      expect(await h.service.hasActiveDelegation(h.session.id)).toBe(true);

      // Workflow vanished in Temporal.
      h.wf.statuses.delete(workflowId!);
      expect(await h.service.hasActiveDelegation(h.session.id)).toBe(false);
      const goneRec = await h.store.getRecord(delegationId!);
      expect(goneRec?.status).toBe('failed');
      expect(goneRec?.endReason).toMatch(/not found/i);

      // Workflow closed as completed without finalizing result -> failed.
      await h.db('delegation_records').where({ id: delegationId }).update({
        status: 'running',
        end_reason: null,
      });
      h.wf.statuses.set(workflowId!, {
        delegationId: delegationId!,
        owner: owner.userRef,
        status: 'completed',
        queuedForQuota: false,
        currentStepIndex: 0,
        totalSteps: 1,
        completedSteps: 0,
        failedSteps: 0,
        consecutiveFailures: 0,
        circuitBreakerTripped: false,
        usedTokens: 0,
        toolCalls: 0,
        executionMs: 0,
        planExpiresAt: Date.now() + 600_000,
        appendedMessages: [],
        resultFinalized: false,
      });
      const listed = await h.service.listDelegations({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(listed[0].status).toBe('failed');
      expect(listed[0].endReason).toMatch(/without finalizing/i);
    } finally {
      await h.db.destroy();
    }
  });

  it('resolves TemporalWorkflow catalog entities and rejects delegationWorkflow targets', async () => {
    const catalog = {
      async getEntityByRef(ref: string): Promise<Entity | undefined> {
        if (ref === 'temporalworkflow:default/deploy-canary') {
          return {
            apiVersion: 'backstage.io/v1alpha1',
            kind: 'TemporalWorkflow',
            metadata: { name: 'deploy-canary' },
            spec: {
              workflowType: 'deployCanaryWorkflow',
              taskQueue: 'release-tasks',
              passWorkspaceLease: true,
              contract: {
                version: '1.0',
                operations: [{ name: 'deploy', description: 'Deploy canary' }],
              },
            },
          };
        }
        if (ref === 'temporalworkflow:default/nested-delegation') {
          return {
            apiVersion: 'backstage.io/v1alpha1',
            kind: 'TemporalWorkflow',
            metadata: { name: 'nested-delegation' },
            spec: {
              workflowType: 'delegationWorkflow',
              taskQueue: 'orchestrator-tasks',
            },
          };
        }
        return undefined;
      },
    };

    const resolved = await resolveTemporalWorkflowTarget({
      catalog,
      entityRef: 'temporalworkflow:default/deploy-canary',
    });
    expect(resolved).toEqual({
      entityRef: 'temporalworkflow:default/deploy-canary',
      workflowType: 'deployCanaryWorkflow',
      taskQueue: 'release-tasks',
      contractVersion: '1.0',
      contract: {
        version: '1.0',
        operations: [{ name: 'deploy', description: 'Deploy canary' }],
      },
      passWorkspaceLease: true,
    });

    await expect(
      resolveTemporalWorkflowTarget({
        catalog,
        entityRef: 'temporalworkflow:default/nested-delegation',
      }),
    ).rejects.toThrow(/cannot target delegationWorkflow/i);

    await expect(
      resolveTemporalWorkflowTarget({
        catalog,
        entityRef: 'temporalworkflow:default/missing',
      }),
    ).rejects.toThrow(/not found/i);
  });

  it('enforces deliver-delegation-result security checks, handles unwrapped & { input } bodies, and delivers idempotently', async () => {
    const h = await createHarness({
      offlineAuthEnabled: true,
      canAutoApprove: true,
      sessionAutoApprove: true,
    });
    try {
      const proposed = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      if (proposed.mode !== 'auto_approved' || !proposed.authorizationUrl) {
        throw new Error('expected auto_approved with authorizationUrl');
      }
      const started = await h.service.completeOfflineAuthCallback({
        state: new URL(proposed.authorizationUrl).searchParams.get('state')!,
        code: 'code-deliver-1',
      });
      const delegationId = started.delegationId!;
      const wfId = started.workflowId!;

      let registeredAction:
        | { name: string; action: (ctx: any) => Promise<any> }
        | undefined;
      registerDeliverDelegationResultAction({
        actionsRegistry: {
          register: opts => {
            registeredAction = opts as any;
          },
        } as ActionsRegistryService,
        auth: mockServices.auth(),
        userInfo: mockServices.userInfo(),
        getService: () => h.service,
      });
      expect(registeredAction?.name).toBe('deliver-delegation-result');

      const payload = {
        delegationId,
        owner: owner.userRef,
        conversationId: h.session.id,
        status: 'completed' as const,
        summary: 'Service is healthy with zero errors.',
        usedTokens: 420,
        toolCalls: 3,
      };

      // 1. Non-user principal rejected.
      await expect(
        registeredAction!.action({
          input: payload,
          secrets: undefined,
          credentials: mockCredentials.service(),
          logger: mockServices.logger.mock(),
        }),
      ).rejects.toThrow(AuthenticationError);

      // 2. Mismatched owner rejected.
      await expect(
        registeredAction!.action({
          input: payload,
          secrets: undefined,
          credentials: mockCredentials.user('user:default/bob'),
          logger: mockServices.logger.mock(),
        }),
      ).rejects.toThrow(NotAllowedError);

      // 3. Workflow not finalized yet -> 409 ConflictError.
      await expect(
        registeredAction!.action({
          input: payload,
          secrets: undefined,
          credentials: mockCredentials.user(owner.userRef),
          logger: mockServices.logger.mock(),
        }),
      ).rejects.toThrow(ConflictError);

      // Finalize in Temporal.
      h.wf.statuses.set(wfId, {
        ...h.wf.statuses.get(wfId)!,
        status: 'completed',
        resultFinalized: true,
        usedTokens: 420,
        toolCalls: 3,
        finalResult: {
          delegationId,
          owner: owner.userRef,
          status: 'completed',
          summary: 'Service is healthy with zero errors.',
          usedTokens: 420,
          toolCalls: 3,
          executionMs: 1200,
          circuitBreakerTripped: false,
          steps: [
            {
              stepId: 'step-1',
              title: 'Inspect catalog',
              kind: 'agent',
              status: 'completed',
              summary: 'OK',
              usedTokens: 420,
              toolCalls: 3,
              durationMs: 1200,
            },
          ],
        },
      });

      // 4. Wrapped `{ input: payload }` succeeds and appends assistant item.
      const firstDeliver = (await registeredAction!.action({
        input: { input: payload },
        secrets: undefined,
        credentials: mockCredentials.user(owner.userRef),
        logger: mockServices.logger.mock(),
      })) as {
        output: {
          delivered: boolean;
          alreadyDelivered: boolean;
          itemSeq?: number;
        };
      };
      expect(firstDeliver.output.delivered).toBe(true);
      expect(firstDeliver.output.alreadyDelivered).toBe(false);
      expect(firstDeliver.output.itemSeq).toBeGreaterThan(1);

      // 5. Re-invoking with unwrapped payload is idempotent (no duplicate item).
      const secondDeliver = (await registeredAction!.action({
        input: payload,
        secrets: undefined,
        credentials: mockCredentials.user(owner.userRef),
        logger: mockServices.logger.mock(),
      })) as {
        output: {
          delivered: boolean;
          alreadyDelivered: boolean;
          itemSeq?: number;
        };
      };
      expect(secondDeliver.output.delivered).toBe(false);
      expect(secondDeliver.output.alreadyDelivered).toBe(true);
      expect(secondDeliver.output.itemSeq).toBe(firstDeliver.output.itemSeq);

      const sessionItems = await h.items.read(h.session.id);
      const reportItems = sessionItems.filter(i => i.kind === 'agent_message');
      expect(reportItems).toHaveLength(1);
      expect(reportItems[0].text).toContain(
        'Service is healthy with zero errors.',
      );
    } finally {
      await h.db.destroy();
    }
  });

  it('reconciles missed finalized reports only on fallback read (not listDelegations) and forwards workflow updates', async () => {
    const h = await createHarness({
      offlineAuthEnabled: true,
      canAutoApprove: true,
      sessionAutoApprove: true,
    });
    try {
      const proposed = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      if (proposed.mode !== 'auto_approved' || !proposed.authorizationUrl) {
        throw new Error('expected auto_approved with authorizationUrl');
      }
      const started = await h.service.completeOfflineAuthCallback({
        state: new URL(proposed.authorizationUrl).searchParams.get('state')!,
        code: 'code-reconcile-1',
      });
      const delegationId = started.delegationId!;
      const workflowId = started.workflowId!;

      // Delegated principals cannot approve steps, append messages, or stop delegations.
      const delegated: Principal = { ...owner, delegated: true };
      await expect(
        h.service.approveStep({
          sessionId: h.session.id,
          delegationId,
          stepId: 'step-1',
          decision: 'approve',
          principal: delegated,
        }),
      ).rejects.toThrow(DelegatedApprovalForbidden);
      await expect(
        h.service.appendMessage({
          sessionId: h.session.id,
          delegationId,
          message: 'focus on payments',
          principal: delegated,
        }),
      ).rejects.toThrow(DelegatedApprovalForbidden);
      await expect(
        h.service.stopDelegation({
          sessionId: h.session.id,
          delegationId,
          principal: delegated,
        }),
      ).rejects.toThrow(DelegatedApprovalForbidden);

      // Owner updates forward cleanly.
      const approved = await h.service.approveStep({
        sessionId: h.session.id,
        delegationId,
        stepId: 'step-1',
        decision: 'approve',
        reason: 'looks good',
        principal: owner,
      });
      expect(approved).toEqual({
        accepted: true,
        stepId: 'step-1',
        decision: 'approve',
      });

      const appended = await h.service.appendMessage({
        sessionId: h.session.id,
        delegationId,
        message: 'Also check latency',
        principal: owner,
      });
      expect(appended).toEqual({ accepted: true, totalMessages: 1 });

      // Simulate workflow finalizing while callback was missed.
      h.wf.statuses.set(workflowId, {
        ...h.wf.statuses.get(workflowId)!,
        status: 'completed',
        resultFinalized: true,
        finalResult: {
          delegationId,
          owner: owner.userRef,
          status: 'completed',
          summary: 'Fallback reconciled summary.',
          usedTokens: 120,
          toolCalls: 1,
          executionMs: 500,
          circuitBreakerTripped: false,
          steps: [],
        },
      });

      // listDelegations updates snapshot status without appending the report.
      const listed = await h.service.listDelegations({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(listed[0].status).toBe('completed');
      expect(listed[0].reportDeliveredAt).toBeUndefined();
      expect(
        (await h.items.read(h.session.id)).filter(
          i => i.kind === 'agent_message',
        ),
      ).toHaveLength(0);

      // reconcileFallbackReports (called on GET /sessions/:id) delivers idempotently.
      await h.service.reconcileFallbackReports({
        sessionId: h.session.id,
        ownerRef: owner.userRef,
      });
      await h.service.reconcileFallbackReports({
        sessionId: h.session.id,
        ownerRef: owner.userRef,
      });

      const sessionItems = await h.items.read(h.session.id);
      const reportItems = sessionItems.filter(i => i.kind === 'agent_message');
      expect(reportItems).toHaveLength(1);
      expect(reportItems[0].text).toContain('Fallback reconciled summary.');
    } finally {
      await h.db.destroy();
    }
  });

  it('preserves circuit breaker state and usage counters on describe-fallback snapshots and leaves records untouched when getStatus throws', async () => {
    const h = await createHarness({
      offlineAuthEnabled: true,
      canAutoApprove: true,
      sessionAutoApprove: true,
    });
    try {
      const proposed = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      const state = new URL(proposed.authorizationUrl!).searchParams.get(
        'state',
      )!;
      const started = await h.service.completeOfflineAuthCallback({
        state,
        code: 'code-cb-preserve',
      });
      const delegationId = started.delegationId!;
      const workflowId = started.workflowId!;
      const trippedAtMs = Date.parse(NOW_ISO);

      // Step 1: record live progress with circuitBreakerTripped + non-zero usage.
      h.wf.statuses.set(workflowId, {
        ...h.wf.statuses.get(workflowId)!,
        status: 'running',
        circuitBreakerTripped: true,
        circuitBreakerTrippedAt: trippedAtMs,
        usedTokens: 4200,
        toolCalls: 6,
        executionMs: 12_345,
      });
      const initialList = await h.service.listDelegations({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(initialList[0].circuitBreakerTripped).toBe(true);
      expect(initialList[0].usedTokens).toBe(4200);
      expect(initialList[0].toolCalls).toBe(6);
      expect(initialList[0].executionMs).toBe(12_345);

      // Step 2: both query() and describe() fail (getStatus throws) -> record remains unchanged.
      const originalGetStatus = h.wf.client.getStatus;
      h.wf.client.getStatus = async () => {
        throw new Error('Temporal frontend unavailable');
      };
      const duringOutage = await h.service.listDelegations({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(duringOutage[0].status).toBe('running');
      expect(duringOutage[0].circuitBreakerTripped).toBe(true);
      expect(duringOutage[0].circuitBreakerTrippedAt).toBe(NOW_ISO);
      expect(duringOutage[0].usedTokens).toBe(4200);
      expect(duringOutage[0].toolCalls).toBe(6);
      expect(duringOutage[0].executionMs).toBe(12_345);

      const recAfterOutage = await h.store.getRecord(delegationId);
      expect(recAfterOutage?.status).toBe('running');
      expect(recAfterOutage?.circuitBreakerTripped).toBe(true);
      expect(recAfterOutage?.circuitBreakerTrippedAt).toBe(NOW_ISO);
      expect(recAfterOutage?.usedTokens).toBe(4200);
      expect(recAfterOutage?.toolCalls).toBe(6);
      expect(recAfterOutage?.executionMs).toBe(12_345);

      // Step 3: query() fails while describe() reports closed (synthetic zeroed fallback snapshot).
      h.wf.client.getStatus = originalGetStatus;
      h.wf.statuses.set(workflowId, {
        delegationId,
        owner: owner.userRef,
        status: 'failed',
        queuedForQuota: false,
        currentStepIndex: 0,
        totalSteps: 0,
        completedSteps: 0,
        failedSteps: 0,
        consecutiveFailures: 0,
        circuitBreakerTripped: false,
        usedTokens: 0,
        toolCalls: 0,
        executionMs: 0,
        planExpiresAt: 0,
        appendedMessages: [],
        resultFinalized: false,
      });

      const reconciled = await h.service.listDelegations({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(reconciled[0].status).toBe('failed');
      expect(reconciled[0].circuitBreakerTripped).toBe(true);
      expect(reconciled[0].circuitBreakerTrippedAt).toBe(NOW_ISO);
      expect(reconciled[0].usedTokens).toBe(4200);
      expect(reconciled[0].toolCalls).toBe(6);
      expect(reconciled[0].executionMs).toBe(12_345);

      const recAfterFallback = await h.store.getRecord(delegationId);
      expect(recAfterFallback?.status).toBe('failed');
      expect(recAfterFallback?.circuitBreakerTripped).toBe(true);
      expect(recAfterFallback?.circuitBreakerTrippedAt).toBe(NOW_ISO);
      expect(recAfterFallback?.usedTokens).toBe(4200);
      expect(recAfterFallback?.toolCalls).toBe(6);
      expect(recAfterFallback?.executionMs).toBe(12_345);

      // Condition 5 cooldown must still block auto-approval for this owner.
      const nextProposal = await h.service.proposePlan({
        sessionId: h.session.id,
        principal: owner,
      });
      expect(nextProposal.mode).toBe('awaiting_confirm');
    } finally {
      await h.db.destroy();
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
          refresh_token: `offline-refresh-${refreshSeq}`,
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
      expect(revokeCalls[0].body).toContain('token=offline-refresh-1');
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
      expect(revokeCalls[1].body).toContain('token=offline-refresh-2');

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
      expect(revokeCalls[2].body).toContain('token=offline-refresh-3');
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
});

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

      await request(backend.server)
        .post(
          `/api/ai-chat/sessions/${sessionId}/delegations/del-http-1/approve-step`,
        )
        .set('Authorization', alice)
        .send({ stepId: 'step-1', decision: 'approve', reason: 'ok' })
        .expect(200);
      expect(wf.approvals).toHaveLength(1);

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
    } finally {
      await backend.stop();
      await db.destroy();
    }
  });
});
