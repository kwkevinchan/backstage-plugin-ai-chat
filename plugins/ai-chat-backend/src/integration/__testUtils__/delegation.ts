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

import { mockCredentials } from '@backstage/backend-test-utils';
import type { Entity } from '@backstage/catalog-model';
import type {
  Clock,
  IdGenerator,
  ItemBody,
  ModelClient,
  ModelInput,
  ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import type { DelegationBudget } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type {
  DelegationWorkflowClient,
  DelegationWorkflowStartInput,
  DelegationWorkflowStatusSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { createMigratedDb } from '../../__testUtils__';
import { KnexDelegationStore } from '../../adapters/persistence/KnexDelegationStore';
import { KnexItemLog } from '../../adapters/persistence/KnexItemLog';
import { KnexSessionRepository } from '../../adapters/persistence/KnexSessionRepository';
import { KnexShareRepository } from '../../adapters/persistence/KnexShareRepository';
import { DelegationService, DraftExecutionPlan } from '../../application';
import type { DelegationServiceOptions } from '../../application/delegation/options';
import { createCatalogWorkflowTargetResolver } from '../../adapters/backstage/resolveWorkflowTarget';
import { DefaultDelegationOfflineAuthAdapter } from '../../adapters/delegation/OfflineOAuthAdapter';
import {
  DEFAULT_DELEGATION_OFFLINE_READ_SCOPES,
  DEFAULT_DELEGATION_OFFLINE_WRITE_SCOPES,
} from '../../config/delegationAuth';
import type { Principal } from '../../domain';

export const ENCRYPTION_KEY = Buffer.alloc(32, 0x42);
export const GRANT_SECRET = 'delegation-test-grant-secret-32-bytes!';
export const NOW_ISO = '2026-06-01T12:00:00.000Z';

/** The input of a coding workflow, as the contract of its entity gives it. */
export const codeChangeInput = {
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

export function makeFakeWorkflowClient() {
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

export function makeJwtPayload(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none' })).toString(
    'base64url',
  );
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${header}.${body}.sig`;
}

/** A refresh token that the adapter is allowed to revoke. */
export function makeOfflineRefreshToken(id: string): string {
  return makeJwtPayload({ typ: 'Offline', jti: id });
}

const logger = { info() {}, warn() {}, error() {} };
export const owner: Principal = {
  userRef: 'user:default/alice',
  ownershipRefs: ['user:default/alice'],
  credentials: mockCredentials.user('user:default/alice'),
};

/** The delegation service of one session of the owner, on a real database. */
export async function createHarness(
  options: {
    planObj?: Record<string, unknown>;
    /** What the drafting model answers, one per call. */
    answers?: Array<Record<string, unknown>>;
    workflows?: string[];
    forkedCopiedUpToSeq?: number;
    /** The log of the session, instead of one user message. */
    log?: ItemBody[];
    offlineAuthEnabled?: boolean;
    revokeOpaqueTokens?: boolean;
    requireOfflineToken?: boolean;
    telemetry?: DelegationServiceOptions['telemetry'];
    canAutoApprove?: boolean;
    sessionAutoApprove?: boolean;
    denyEntities?: string[];
    catalogEntities?: Record<string, Entity>;
    fetchImpl?: typeof fetch;
    upperBoundBudget?: DelegationBudget;
    toolSummaries?: Record<string, string>;
    logger?: {
      info: (...args: unknown[]) => void;
      warn: (...args: unknown[]) => void;
      error: (...args: unknown[]) => void;
    };
    model?: ModelClient;
    drafter?: DraftExecutionPlan;
    statusQueryTimeoutMs?: number;
    reconcileBudgetMs?: number;
    reconcileConcurrency?: number;
    compensationStopTimeoutMs?: number;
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
      forAgent: () =>
        options.model ?? {
          ...makeStaticPlanModel(defaultPlan),
          stream(modelInput, opts) {
            modelInputs.push(modelInput);
            const answer = options.answers?.[modelInputs.length - 1];
            return makeStaticPlanModel(answer ?? defaultPlan).stream(
              modelInput,
              opts,
            );
          },
        },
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
            revokeOpaqueTokens: options.revokeOpaqueTokens,
            requireOfflineToken: options.requireOfflineToken,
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
    logger: options.logger ?? logger,
    drafter: options.drafter ?? new DraftExecutionPlan(),
    notificationLinkPath: '/ai-chat',
    ...(options.statusQueryTimeoutMs !== undefined && {
      statusQueryTimeoutMs: options.statusQueryTimeoutMs,
    }),
    ...(options.reconcileBudgetMs !== undefined && {
      reconcileBudgetMs: options.reconcileBudgetMs,
    }),
    ...(options.reconcileConcurrency !== undefined && {
      reconcileConcurrency: options.reconcileConcurrency,
    }),
    ...(options.compensationStopTimeoutMs !== undefined && {
      compensationStopTimeoutMs: options.compensationStopTimeoutMs,
    }),
    offlineAuthPort: new DefaultDelegationOfflineAuthAdapter(
      options.logger ?? logger,
      options.fetchImpl ?? defaultFetchImpl,
    ),
    ...(options.telemetry && { telemetry: options.telemetry }),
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
