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

import type { Clock } from '@kwkevinchan/ai-chat-harness';
import type {
  ChatDelegationSummary,
  ExecutionPlan,
  ExecutionPlanStep,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { DelegationChainNotFound, type Principal } from '../../domain';
import type { RunSupervisor } from '../RunSupervisor';
import { assertNotChildSession, assertOwnerCanRead } from '../sessionRead';
import type {
  AccessControl,
  DelegationChainRecord,
  DelegationRecord,
  DelegationRepository,
  Logger,
  RunCancelSignal,
  RunRepository,
  SessionRepository,
} from '../ports';
import type { DelegationGrantService } from './DelegationGrantService';

export type DelegationChainServiceDeps = {
  sessions: SessionRepository;
  runs: RunRepository;
  access: Pick<AccessControl, 'canReadSession'>;
  delegations: DelegationRepository;
  grants: Pick<DelegationGrantService, 'revokeChain'>;
  supervisor: Pick<RunSupervisor, 'cancel'>;
  cancelSignal?: RunCancelSignal;
  clock: Clock;
  logger: Logger;
  onChainStopped?: (ownerRef: string) => void;
};

/**
 * Lists delegation chains for a main session and handles owner-initiated stop
 * requests (cancelling active child/report runs, pending actions, and grant
 * ciphertexts).
 */
export class DelegationChainService {
  constructor(private readonly deps: DelegationChainServiceDeps) {}

  async listChains(input: {
    sessionId: string;
    principal: Principal;
  }): Promise<ChatDelegationSummary[]> {
    const session = await this.deps.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    assertNotChildSession(session);
    if (!this.deps.delegations.listChainsBySession) {
      return [];
    }
    const entries = await this.deps.delegations.listChainsBySession(session.id);
    // A proactive report is plumbing for one task, not a background job the
    // owner manages, so it is not listed.
    return entries
      .filter(entry => entry.chain.useCase === 'subagent')
      .map(entry =>
        toSummary(entry.chain, entry.delegations, entry.queuedAheadCount),
      );
  }

  async stopChain(input: {
    sessionId: string;
    chainId: string;
    principal: Principal;
    signal?: AbortSignal;
  }): Promise<{
    chain: ChatDelegationSummary;
    cancelledPendingActions: number;
  }> {
    const session = await this.deps.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    assertNotChildSession(session);

    const chain = await this.deps.delegations.getChain(input.chainId);
    if (!chain || chain.rootSessionId !== session.id) {
      throw new DelegationChainNotFound(input.chainId);
    }

    const delegations = await this.deps.delegations.listDelegationsByChain(
      chain.id,
    );
    const delegationIds = new Set(delegations.map(d => d.id));

    // Cancel active runs on all child sessions belonging to this chain.
    for (const del of delegations) {
      if (!del.childSessionId) continue;
      const active = await this.deps.runs.findActive(del.childSessionId);
      if (active) {
        await this.cancelActiveRun(active.id);
      }
    }

    // Cancel an active report run on the main session if it belongs to this chain.
    const mainActive = await this.deps.runs.findActive(session.id);
    if (
      mainActive &&
      mainActive.delegationId &&
      delegationIds.has(mainActive.delegationId)
    ) {
      await this.cancelActiveRun(mainActive.id);
    }

    const nowIso = this.deps.clock.now().toISOString();
    const cancelledPendingActions =
      await this.deps.delegations.cancelPendingActionsForChain({
        chainId: chain.id,
        nowIso,
      });

    await this.deps.grants.revokeChain({
      chainId: chain.id,
      status: 'cancelled',
      endReason: 'user_stopped',
      auditEvent: 'delegation-revoke',
      signal: input.signal,
    });

    const refreshed = await this.deps.delegations.getChain(chain.id);
    const refreshedDelegations =
      await this.deps.delegations.listDelegationsByChain(chain.id);
    this.deps.onChainStopped?.(session.ownerRef);

    return {
      chain: toSummary(refreshed ?? chain, refreshedDelegations),
      cancelledPendingActions,
    };
  }

  private async cancelActiveRun(runId: string): Promise<void> {
    await this.deps.runs.requestCancel(runId);
    this.deps.supervisor.cancel(runId);
    if (this.deps.cancelSignal) {
      try {
        await this.deps.cancelSignal.notify(runId);
      } catch (error) {
        this.deps.logger.warn('Could not announce delegated run cancellation', {
          runId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
}

function toSummary(
  chain: DelegationChainRecord,
  delegations: readonly DelegationRecord[],
  queuedAheadCount?: number,
): ChatDelegationSummary {
  const latest = delegations[delegations.length - 1];
  const withChild = [...delegations]
    .reverse()
    .find(d => d.childSessionId !== undefined);
  let goal: string | undefined;
  if (delegations[0]?.planJson) {
    try {
      const parsed = JSON.parse(
        delegations[0].planJson,
      ) as Partial<ExecutionPlan>;
      if (typeof parsed.goal === 'string') goal = parsed.goal;
    } catch {
      // Ignore malformed stored plan JSON.
    }
  }
  let unexecutedSteps: ExecutionPlanStep[] | undefined;
  if (chain.unexecutedStepsJson) {
    try {
      const parsed = JSON.parse(
        chain.unexecutedStepsJson,
      ) as ExecutionPlanStep[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        unexecutedSteps = parsed;
      }
    } catch {
      // Ignore malformed stored JSON.
    }
  }
  return {
    chainId: chain.id,
    rootSessionId: chain.rootSessionId,
    ...(latest && { delegationId: latest.id }),
    ...(withChild?.childSessionId && {
      childSessionId: withChild.childSessionId,
    }),
    ...(goal !== undefined && { goal }),
    status: chain.status,
    useCase: chain.useCase,
    approvalMode: chain.approvalMode,
    usedTotalTokens: chain.usedTotalTokens,
    maxTotalTokens: chain.maxTotalTokens,
    usedToolCalls: chain.usedToolCalls,
    maxToolCalls: chain.maxToolCalls,
    usedSteps: chain.usedSteps,
    maxSteps: chain.maxSteps,
    blockedCallsCount: chain.blockedCallsCount,
    circuitBreakerLimit: chain.circuitBreakerLimit,
    ...(queuedAheadCount !== undefined && { queuedAheadCount }),
    ...(unexecutedSteps !== undefined && { unexecutedSteps }),
    ...(chain.trippedAt !== undefined && { trippedAt: chain.trippedAt }),
    ...(chain.startedAt !== undefined && { startedAt: chain.startedAt }),
    ...(chain.endedAt !== undefined && { endedAt: chain.endedAt }),
    ...(chain.endReason !== undefined && { endReason: chain.endReason }),
    expiresAt: chain.expiresAt,
    createdAt: chain.createdAt,
    updatedAt: chain.updatedAt,
  };
}
