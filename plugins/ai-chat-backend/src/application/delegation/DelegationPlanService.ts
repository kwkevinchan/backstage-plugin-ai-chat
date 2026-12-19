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
  decidePolicy,
  type Clock,
  type IdGenerator,
  type ItemLog,
  type ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import type {
  DelegationDraft,
  ExecutionPlan,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  DelegatedApprovalForbidden,
  DelegationDraftConflict,
  DelegationDraftNotFound,
  DelegationDraftUserMessageMissing,
  DelegationIdpTokenRequired,
  evaluateAutoApproveEligibility,
  type AutoApproveSkippedReason,
  type DelegationPlanOrigin,
  type DraftAvailableTool,
  type PlanAutoApproveTemplate,
  type PlanUpperBoundTemplate,
  type Principal,
} from '../../domain';
import type { ModelCatalog } from '../models';
import { assertNotChildSession, assertOwnerCanRead } from '../sessionRead';
import type {
  AccessControl,
  AgentCatalog,
  DelegationCrypto,
  DelegationDraftRecord,
  DelegationRepository,
  SessionRepository,
  ShareRepository,
} from '../ports';
import type { DelegationGrantService } from './DelegationGrantService';
import { DraftExecutionPlan } from './DraftExecutionPlan';

/** Default draft expiry before confirmation (30 minutes). */
export const DEFAULT_DRAFT_EXPIRY_SECONDS = 1800;

export type DraftItemReader = Pick<ItemLog, 'read'> & {
  latestUserMessage?(
    sessionId: string,
  ): Promise<{ seq: number; text: string } | undefined>;
};

export type DelegationPlanServiceOptions = {
  sessions: SessionRepository;
  items: DraftItemReader;
  shares: ShareRepository;
  access: Pick<
    AccessControl,
    'canReadSession' | 'canAutoApproveDelegation' | 'usableToolsets'
  >;
  agents: AgentCatalog;
  models: Pick<ModelCatalog, 'forAgent'>;
  tools: ToolGateway;
  delegations: DelegationRepository;
  crypto: DelegationCrypto;
  grants: Pick<DelegationGrantService, 'issueGrant'>;
  clock: Clock;
  ids: IdGenerator;
  drafter?: DraftExecutionPlan;
  maxStepsPerChain: number;
  maxChainsPerUser?: number;
  defaultPlanTtlSeconds: number;
  draftExpirySeconds?: number;
  onChainActivated?: (info: { chainId: string; delegationId: string }) => void;
  toolCategories: Readonly<Record<string, string>>;
  /** Optional administrator-authored tool summaries; raw tool descriptions are never forwarded. */
  toolSummaries?: Readonly<Record<string, string>>;
  delegationDeny: readonly string[];
  upperBound: PlanUpperBoundTemplate;
  autoApprove: PlanAutoApproveTemplate;
  circuitBreakerMaxBlockedCalls: number;
  autoApproveCooldownHours: number;
};

export type ProposePlanResult =
  | {
      mode: 'auto_approved';
      plan: ExecutionPlan;
      chainId: string;
      delegationId: string;
      status: 'active' | 'queued';
      queuedAheadCount?: number;
    }
  | {
      mode: 'awaiting_confirm';
      plan: ExecutionPlan;
      draft: DelegationDraft;
      autoApproveSkippedReasons: AutoApproveSkippedReason[];
    };

export type ConfirmDraftResult = {
  draft: DelegationDraft;
  chainId: string;
  delegationId: string;
  plan: ExecutionPlan;
  status: 'active' | 'queued';
  queuedAheadCount?: number;
};

/**
 * Orchestrates isolated execution-plan drafting, five-condition auto-approval,
 * and manual confirmation/rejection of pre-confirmation drafts.
 *
 * Pre-confirmation drafts are stored in `delegation_drafts` and never enter
 * `delegation_chains` until confirmed or auto-approved, so unconfirmed drafts
 * never consume the per-user concurrent delegation quota.
 */
export class DelegationPlanService {
  private readonly drafter: DraftExecutionPlan;
  private readonly draftExpirySeconds: number;

  constructor(private readonly options: DelegationPlanServiceOptions) {
    this.drafter = options.drafter ?? new DraftExecutionPlan();
    this.draftExpirySeconds =
      options.draftExpirySeconds ?? DEFAULT_DRAFT_EXPIRY_SECONDS;
  }

  async proposePlan(input: {
    sessionId: string;
    principal: Principal;
    subjectToken?: string;
    /** Internal caller origin; defaults to isolated server-read user turn. */
    origin?: DelegationPlanOrigin;
    signal?: AbortSignal;
  }): Promise<ProposePlanResult> {
    if (input.principal.delegated) {
      throw new DelegatedApprovalForbidden();
    }
    const session = await this.options.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.options, session, input.principal);
    assertNotChildSession(session);

    // A fork copies the original author's messages. A plan is only drafted
    // from a message the session owner wrote after the fork, never from copied
    // text.
    const latestUserMessage = await readLatestUserMessage(
      this.options.items,
      session.id,
      session.forkedCopiedUpToSeq ?? 0,
    );
    if (!latestUserMessage) {
      throw new DelegationDraftUserMessageMissing(session.id);
    }
    const userTurnText = latestUserMessage.text;

    const origin: DelegationPlanOrigin =
      input.origin ?? 'isolated_user_turn_draft';

    const agent = await this.options.agents.agent(session.agentId);
    const model = this.options.models.forAgent(agent);
    const policy = await this.options.agents.policy();
    const rawTools = await this.options.tools.list(
      {
        sessionId: session.id,
        runId: 'delegation-draft',
        principal: input.principal,
        ...(session.entityRef ? { sessionEntityRef: session.entityRef } : {}),
      },
      ...(input.signal ? [{ signal: input.signal }] : []),
    );

    const policyDeniedToolIds = new Set<string>();
    const availableTools: DraftAvailableTool[] = [];
    for (const tool of rawTools) {
      const decision = decidePolicy(tool, policy);
      if (decision === 'deny') {
        policyDeniedToolIds.add(tool.id);
        continue;
      }
      const category = this.options.toolCategories[tool.id];
      // Never forward untrusted remote MCP or plugin-authored tool descriptions
      // into drafting input; only administrator-authored summaries are allowed.
      const adminSummary = this.options.toolSummaries?.[tool.id]?.trim();
      availableTools.push({
        id: tool.id,
        readOnly: tool.readOnly,
        ...(category ? { category } : {}),
        ...(adminSummary ? { adminSummary: adminSummary.slice(0, 200) } : {}),
      });
    }

    const plan = await this.drafter.execute({
      input: {
        userTurnText,
        upperBound: this.options.upperBound,
        availableTools,
        maxStepsPerChain: this.options.maxStepsPerChain,
        defaultPlanTtlSeconds: this.options.defaultPlanTtlSeconds,
      },
      model,
      sessionId: session.id,
      delegationDeny: this.options.delegationDeny,
      policyDeniedToolIds,
      signal: input.signal,
    });

    const now = this.options.clock.now();
    const nowIso = now.toISOString();
    const planWithExpiry: ExecutionPlan = {
      ...plan,
      expiresAt: new Date(now.getTime() + plan.ttlSeconds * 1000).toISOString(),
    };

    const hasAutoApprovePermission = this.options.access
      .canAutoApproveDelegation
      ? await this.options.access.canAutoApproveDelegation(input.principal)
      : false;
    const cooldownSinceIso = new Date(
      now.getTime() - this.options.autoApproveCooldownHours * 3600 * 1000,
    ).toISOString();
    const hasRecentCircuitBreakerTrip =
      await this.options.delegations.hasRecentCircuitBreakerTrip({
        ownerRef: session.ownerRef,
        sinceIso: cooldownSinceIso,
      });

    const evaluation = evaluateAutoApproveEligibility({
      plan: planWithExpiry,
      origin,
      hasAutoApprovePermission,
      sessionAutoApproveDelegation: session.autoApproveDelegation === true,
      autoApproveTemplate: this.options.autoApprove,
      availableTools,
      toolCategories: this.options.toolCategories,
      hasRecentCircuitBreakerTrip,
    });

    const planJson = JSON.stringify(planWithExpiry);
    const planHash = this.options.crypto.hashPlan(planJson);

    if (evaluation.eligible && input.subjectToken) {
      const issued = await this.options.grants.issueGrant({
        rootSessionId: session.id,
        ownerRef: session.ownerRef,
        subjectToken: input.subjectToken,
        useCase: 'subagent',
        approvalMode: 'auto_approved',
        planJson,
        budget: planWithExpiry.budget,
        circuitBreakerLimit: this.options.circuitBreakerMaxBlockedCalls,
        expiresAt: planWithExpiry.expiresAt!,
        ...(this.options.maxChainsPerUser !== undefined && {
          maxActiveSubagentChainsPerUser: this.options.maxChainsPerUser,
        }),
        signal: input.signal,
      });
      const status = issued.chain.status === 'queued' ? 'queued' : 'active';
      if (status === 'active') {
        this.options.onChainActivated?.({
          chainId: issued.chain.id,
          delegationId: issued.delegation.id,
        });
      }
      return {
        mode: 'auto_approved',
        plan: planWithExpiry,
        chainId: issued.chain.id,
        delegationId: issued.delegation.id,
        status,
        ...(issued.queuedAheadCount !== undefined && {
          queuedAheadCount: issued.queuedAheadCount,
        }),
      };
    }

    const draftExpiresAt = new Date(
      now.getTime() + this.draftExpirySeconds * 1000,
    ).toISOString();
    const record = await this.options.delegations.createDraft({
      id: this.options.ids.next(),
      rootSessionId: session.id,
      ownerRef: session.ownerRef,
      origin,
      planJson,
      planHash,
      expiresAt: draftExpiresAt,
      createdAt: nowIso,
    });
    return {
      mode: 'awaiting_confirm',
      plan: planWithExpiry,
      draft: toPublicDraft(record, planWithExpiry),
      autoApproveSkippedReasons: evaluation.skippedReasons,
    };
  }

  async listDrafts(input: {
    sessionId: string;
    principal: Principal;
  }): Promise<DelegationDraft[]> {
    const session = await this.options.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.options, session, input.principal);
    assertNotChildSession(session);
    const nowIso = this.options.clock.now().toISOString();
    const records = await this.options.delegations.listAwaitingDrafts({
      rootSessionId: session.id,
      ownerRef: session.ownerRef,
      nowIso,
    });
    return records.map(r => toPublicDraft(r));
  }

  async confirmDraft(input: {
    sessionId: string;
    draftId: string;
    principal: Principal;
    subjectToken?: string;
    signal?: AbortSignal;
  }): Promise<ConfirmDraftResult> {
    if (input.principal.delegated) {
      throw new DelegatedApprovalForbidden();
    }
    const session = await this.options.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.options, session, input.principal);
    assertNotChildSession(session);

    if (!input.subjectToken) {
      throw new DelegationIdpTokenRequired();
    }

    const now = this.options.clock.now();
    const nowIso = now.toISOString();

    const claimed = await this.options.delegations.claimDraftForConfirmation({
      draftId: input.draftId,
      rootSessionId: session.id,
      ownerRef: session.ownerRef,
      nowIso,
    });
    if (!claimed) {
      const existing = await this.options.delegations.getDraft(input.draftId);
      if (
        !existing ||
        existing.rootSessionId !== session.id ||
        existing.ownerRef !== session.ownerRef
      ) {
        throw new DelegationDraftNotFound(input.draftId);
      }
      throw new DelegationDraftConflict(
        `Draft ${input.draftId} is no longer awaiting confirmation (${existing.status})`,
      );
    }

    const parsedPlan = parseStoredPlan(claimed.planJson);
    const resolvedExpiry = new Date(
      now.getTime() + parsedPlan.ttlSeconds * 1000,
    ).toISOString();
    const finalPlan: ExecutionPlan = {
      ...parsedPlan,
      expiresAt: resolvedExpiry,
    };
    const finalPlanJson = JSON.stringify(finalPlan);

    try {
      const issued = await this.options.grants.issueGrant({
        rootSessionId: session.id,
        ownerRef: session.ownerRef,
        subjectToken: input.subjectToken,
        useCase: 'subagent',
        approvalMode: 'manual',
        planJson: finalPlanJson,
        budget: finalPlan.budget,
        circuitBreakerLimit: this.options.circuitBreakerMaxBlockedCalls,
        expiresAt: resolvedExpiry,
        ...(this.options.maxChainsPerUser !== undefined && {
          maxActiveSubagentChainsPerUser: this.options.maxChainsPerUser,
        }),
        signal: input.signal,
      });
      const status = issued.chain.status === 'queued' ? 'queued' : 'active';
      if (status === 'active') {
        this.options.onChainActivated?.({
          chainId: issued.chain.id,
          delegationId: issued.delegation.id,
        });
      }
      return {
        draft: toPublicDraft(claimed, finalPlan),
        chainId: issued.chain.id,
        delegationId: issued.delegation.id,
        plan: finalPlan,
        status,
        ...(issued.queuedAheadCount !== undefined && {
          queuedAheadCount: issued.queuedAheadCount,
        }),
      };
    } catch (error) {
      // If token exchange fails before a chain is created, put the draft back
      // into awaiting_confirm so the owner can retry after signing in again.
      await this.options.delegations.revertDraftToAwaitingConfirm({
        draftId: claimed.id,
        nowIso: this.options.clock.now().toISOString(),
      });
      throw error;
    }
  }

  async rejectDraft(input: {
    sessionId: string;
    draftId: string;
    principal: Principal;
  }): Promise<void> {
    if (input.principal.delegated) {
      throw new DelegatedApprovalForbidden();
    }
    const session = await this.options.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.options, session, input.principal);
    assertNotChildSession(session);
    const nowIso = this.options.clock.now().toISOString();
    const rejected = await this.options.delegations.rejectDraft({
      draftId: input.draftId,
      rootSessionId: session.id,
      ownerRef: session.ownerRef,
      nowIso,
    });
    if (!rejected) {
      const existing = await this.options.delegations.getDraft(input.draftId);
      if (
        !existing ||
        existing.rootSessionId !== session.id ||
        existing.ownerRef !== session.ownerRef
      ) {
        throw new DelegationDraftNotFound(input.draftId);
      }
      throw new DelegationDraftConflict(
        `Draft ${input.draftId} is no longer awaiting confirmation (${existing.status})`,
      );
    }
  }
}

function parseStoredPlan(planJson: string): ExecutionPlan {
  return JSON.parse(planJson) as ExecutionPlan;
}

/**
 * The newest non-empty user message written after `afterSeq` (the last item
 * copied in by a fork; `0` when the session is not a fork).
 */
async function readLatestUserMessage(
  items: DraftItemReader,
  sessionId: string,
  afterSeq: number,
): Promise<{ seq: number; text: string } | undefined> {
  if (items.latestUserMessage) {
    const latest = await items.latestUserMessage(sessionId);
    const trimmed = latest?.text.trim();
    return latest && trimmed && latest.seq > afterSeq
      ? { seq: latest.seq, text: trimmed }
      : undefined;
  }
  const all = await items.read(sessionId);
  for (let i = all.length - 1; i >= 0; i -= 1) {
    const item = all[i];
    if (item.seq <= afterSeq) break;
    if (item.kind === 'user_message') {
      const trimmed = item.text.trim();
      if (trimmed) return { seq: item.seq, text: trimmed };
    }
  }
  return undefined;
}

function toPublicDraft(
  record: DelegationDraftRecord,
  planOverride?: ExecutionPlan,
): DelegationDraft {
  return {
    id: record.id,
    rootSessionId: record.rootSessionId,
    status: record.status,
    plan: planOverride ?? parseStoredPlan(record.planJson),
    planHash: record.planHash,
    expiresAt: record.expiresAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}
