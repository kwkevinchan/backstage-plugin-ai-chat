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
  type JsonObject,
  type PolicySettings,
  type ToolDescriptor,
} from '@kwkevinchan/ai-chat-harness';
import type {
  ExecutionPlan,
  ExecutionPlanStep,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  isDynamicStepLinkedToOpenDod,
  matchesAnyToolPattern,
  matchesBoundStatusInput,
} from '../../domain';
import type {
  AuditLog,
  DelegationPendingActionReason,
  DelegationPendingActionRecord,
  DelegationRepository,
  Logger,
  WriteQuota,
} from '../ports';
import type {
  ChainInvalidatedEvent,
  DelegatedIdentityResolver,
} from './DelegatedIdentityResolver';
import type { DelegationGrantService } from './DelegationGrantService';

/** One concrete tool call produced by the model inside a delegated run. */
export type DelegatedToolCall = {
  callId: string;
  toolId: string;
  input: JsonObject;
  schemaHash: string;
};

export type EvaluateDelegatedCallInput = {
  chainId: string;
  delegationId: string;
  rootSessionId: string;
  sourceSessionId: string;
  sourceRunId: string;
  ownerRef: string;
  plan: ExecutionPlan;
  call: DelegatedToolCall;
  tool?: ToolDescriptor;
  policy: PolicySettings;
  /** Whether this call belongs to a dynamically added step. */
  dynamicStep?: {
    parentDodId?: string;
    completedStepIds: ReadonlySet<string>;
  };
  /**
   * Other already-generated tool calls in the same model step that have not
   * been executed yet. If the circuit breaker trips, these are queued as
   * pending actions (`circuit_breaker_tripped`).
   */
  remainingStepCalls?: readonly DelegatedToolCall[];
  /**
   * Unexpanded plan steps that have not produced tool calls yet. Stored in
   * `delegation_chains.unexecuted_steps_json` on trip (never faked as pending
   * actions).
   */
  unexecutedSteps?: readonly ExecutionPlanStep[];
  /**
   * Whether the delegation grant is still valid and able to run a tool-less
   * stop-explanation report in the main session. Defaults to true.
   */
  keepGrantForReporting?: boolean;
  signal?: AbortSignal;
};

export type DelegatedCallDecision =
  | {
      outcome: 'allow_read';
      circuitBreakerTripped: false;
    }
  | {
      outcome: 'allow_direct_write';
      circuitBreakerTripped: false;
    }
  | {
      outcome: 'denied';
      modelMessage: string;
      blockedCallsCount: number;
      circuitBreakerTripped: boolean;
      trippedPendingActions?: DelegationPendingActionRecord[];
    }
  | {
      outcome: 'budget_exhausted';
      modelMessage: string;
      blockedCallsCount: number;
      circuitBreakerTripped: boolean;
      trippedPendingActions?: DelegationPendingActionRecord[];
    }
  | {
      outcome: 'rate_limited';
      modelMessage: string;
      circuitBreakerTripped: false;
    }
  | {
      outcome: 'queued_pending';
      reason: DelegationPendingActionReason;
      pendingAction: DelegationPendingActionRecord;
      modelMessage: string;
      blockedCallsCount: number;
      circuitBreakerTripped: boolean;
      trippedPendingActions?: DelegationPendingActionRecord[];
    };

export type DelegatedCallEvaluatorOptions = {
  delegations: DelegationRepository;
  audit: AuditLog;
  clock: Clock;
  ids: IdGenerator;
  logger: Logger;
  delegationDeny: readonly string[];
  pendingActionTtlSeconds: number;
  writeQuota?: { quota: WriteQuota; perMinute: number };
  identityResolver?: Pick<DelegatedIdentityResolver, 'evictMany'>;
  grants?: Pick<DelegationGrantService, 'revokeKeycloakIfUnshared'>;
  onChainInvalidated?: (event: ChainInvalidatedEvent) => Promise<void> | void;
};

/**
 * Evaluates a tool call inside a delegated run against the seven-row decision
 * table (deny, budget, write quota, DoD linkage, allowed read, direct write,
 * and pending-action fallback) and enforces the shared chain-wide circuit
 * breaker.
 */
export class DelegatedCallEvaluator {
  constructor(private readonly options: DelegatedCallEvaluatorOptions) {}

  async evaluate(
    input: EvaluateDelegatedCallInput,
  ): Promise<DelegatedCallDecision> {
    const now = this.options.clock.now();
    const nowIso = now.toISOString();
    const nowMs = now.getTime();
    const policyDescriptor: ToolDescriptor = input.tool ?? {
      id: input.call.toolId,
      readOnly: false,
      description: '',
      inputSchema: {},
      schemaHash: input.call.schemaHash,
    };
    const policyDecision = decidePolicy(policyDescriptor, input.policy);

    const chain = await this.options.delegations.getChain(input.chainId);

    // Row 1: Administrator delegation.deny or D-06 policy deny -> reject, +1 breaker, NO pending action.
    if (
      policyDecision === 'deny' ||
      matchesAnyToolPattern(input.call.toolId, this.options.delegationDeny)
    ) {
      if (!chain || isChainEndedOrTripped(chain)) {
        return {
          outcome: 'denied',
          modelMessage: `Tool "${input.call.toolId}" is denied by administrator policy.`,
          blockedCallsCount: chain?.blockedCallsCount ?? 0,
          circuitBreakerTripped: Boolean(
            chain?.trippedAt || chain?.status === 'tripped',
          ),
        };
      }
      const trip = await this.bumpBreakerAndHandleTrip(input, nowIso, nowMs, {
        includeCurrentCallOnTrip: false,
      });
      return {
        outcome: 'denied',
        modelMessage: `Tool "${input.call.toolId}" is denied by administrator policy.`,
        blockedCallsCount: trip.blockedCallsCount,
        circuitBreakerTripped: trip.tripped,
        ...(trip.trippedPendingActions
          ? { trippedPendingActions: trip.trippedPendingActions }
          : {}),
      };
    }

    // Never allow execution on a missing, already-tripped, or non-active chain.
    if (!chain) {
      return {
        outcome: 'denied',
        modelMessage: 'Delegation chain is no longer active.',
        blockedCallsCount: 0,
        circuitBreakerTripped: false,
      };
    }
    if (chain.trippedAt) {
      if (chain.status === 'reporting' || chain.status === 'tripped') {
        const pendingAction = await this.queuePendingAction(
          input,
          input.call,
          'circuit_breaker_tripped',
          nowIso,
          nowMs,
        );
        return {
          outcome: 'queued_pending',
          reason: 'circuit_breaker_tripped',
          pendingAction,
          modelMessage:
            'Circuit breaker has already tripped for this delegation chain; tool call queued for owner approval.',
          blockedCallsCount: chain.blockedCallsCount,
          circuitBreakerTripped: true,
        };
      }
      return {
        outcome: 'denied',
        modelMessage: 'Delegation chain is no longer active.',
        blockedCallsCount: chain.blockedCallsCount,
        circuitBreakerTripped: true,
      };
    }
    if (chain.status !== 'active' && chain.status !== 'reporting') {
      return {
        outcome: 'denied',
        modelMessage: `Delegation chain is not executable (${chain.status}).`,
        blockedCallsCount: chain.blockedCallsCount,
        circuitBreakerTripped: false,
      };
    }

    // Row 2: Shared chain budget exhausted -> reject, +1 breaker; queues call only if trip occurs.
    if (isChainBudgetExhausted(chain, nowMs)) {
      const trip = await this.bumpBreakerAndHandleTrip(input, nowIso, nowMs, {
        includeCurrentCallOnTrip: true,
      });
      return {
        outcome: 'budget_exhausted',
        modelMessage: 'Delegation budget is exhausted.',
        blockedCallsCount: trip.blockedCallsCount,
        circuitBreakerTripped: trip.tripped,
        ...(trip.trippedPendingActions
          ? { trippedPendingActions: trip.trippedPendingActions }
          : {}),
      };
    }

    // Row 3: T-10 write rate limit -> read-only check so pending/blocked calls
    // never consume quota and allowed writes are deducted once by ToolGateway.execute().
    const isWriteLike = !input.tool || !input.tool.readOnly;
    if (isWriteLike && this.options.writeQuota?.quota.isExhausted) {
      const exhausted = await this.options.writeQuota.quota.isExhausted(
        input.ownerRef,
        this.options.writeQuota.perMinute,
        now,
      );
      if (exhausted) {
        return {
          outcome: 'rate_limited',
          modelMessage: 'Write rate limit exceeded. Try again later.',
          circuitBreakerTripped: false,
        };
      }
    }

    // Row 4: Dynamic step unrelated to any open DoD -> queue pending (unrelated_to_dod), +1 breaker.
    if (
      input.dynamicStep &&
      !isDynamicStepLinkedToOpenDod({
        parentDodId: input.dynamicStep.parentDodId,
        plan: input.plan,
        completedStepIds: input.dynamicStep.completedStepIds,
      })
    ) {
      const pendingAction = await this.queuePendingAction(
        input,
        input.call,
        'unrelated_to_dod',
        nowIso,
        nowMs,
      );
      const trip = await this.bumpBreakerAndHandleTrip(input, nowIso, nowMs, {
        includeCurrentCallOnTrip: false,
      });
      return {
        outcome: 'queued_pending',
        reason: 'unrelated_to_dod',
        pendingAction,
        modelMessage:
          'This step is not linked to an open plan DoD and has been queued for owner approval.',
        blockedCallsCount: trip.blockedCallsCount,
        circuitBreakerTripped: trip.tripped,
        ...(trip.trippedPendingActions
          ? { trippedPendingActions: trip.trippedPendingActions }
          : {}),
      };
    }

    // A proactive report may read only the task it reports on: the status
    // action with exactly the bound input. Any other input is out of plan.
    const bound = chain.asyncTask;
    const readsOtherTask =
      bound !== undefined &&
      input.call.toolId === bound.toolId &&
      !matchesBoundStatusInput(input.call.input, bound.input);
    const inAllowedTools =
      input.plan.allowedTools.includes(input.call.toolId) && !readsOtherTask;
    const inDirectWriteTools = input.plan.directWriteTools.includes(
      input.call.toolId,
    );

    const isEligibleRead =
      Boolean(input.tool?.readOnly) &&
      policyDecision === 'allow' &&
      inAllowedTools;
    const isEligibleDirectWrite = Boolean(input.tool) && inDirectWriteTools;

    // Row 5 / Row 6: Atomically reserve tool-call budget under lock before allowing execution.
    if (isEligibleRead || isEligibleDirectWrite) {
      const reservation = await this.options.delegations.reserveToolCallBudget({
        chainId: input.chainId,
        nowIso,
      });
      if (!reservation.allowed) {
        if (reservation.reason === 'tripped') {
          const pendingAction = await this.queuePendingAction(
            input,
            input.call,
            'circuit_breaker_tripped',
            nowIso,
            nowMs,
          );
          return {
            outcome: 'queued_pending',
            reason: 'circuit_breaker_tripped',
            pendingAction,
            modelMessage:
              'Circuit breaker has already tripped for this delegation chain; tool call queued for owner approval.',
            blockedCallsCount: reservation.chain?.blockedCallsCount ?? 0,
            circuitBreakerTripped: true,
          };
        }
        if (
          reservation.reason === 'inactive' ||
          reservation.reason === 'not_found'
        ) {
          return {
            outcome: 'denied',
            modelMessage: 'Delegation chain is no longer active.',
            blockedCallsCount: reservation.chain?.blockedCallsCount ?? 0,
            circuitBreakerTripped: false,
          };
        }
        const trip = await this.bumpBreakerAndHandleTrip(input, nowIso, nowMs, {
          includeCurrentCallOnTrip: true,
        });
        return {
          outcome: 'budget_exhausted',
          modelMessage: 'Delegation budget is exhausted.',
          blockedCallsCount: trip.blockedCallsCount,
          circuitBreakerTripped: trip.tripped,
          ...(trip.trippedPendingActions
            ? { trippedPendingActions: trip.trippedPendingActions }
            : {}),
        };
      }

      if (isEligibleRead) {
        return {
          outcome: 'allow_read',
          circuitBreakerTripped: false,
        };
      }

      await this.recordAudit({
        eventId: 'delegation-direct-write',
        actorRef: input.ownerRef,
        sessionId: input.rootSessionId,
        chainId: input.chainId,
        delegationId: input.delegationId,
        runId: input.sourceRunId,
        toolId: input.call.toolId,
      });
      return {
        outcome: 'allow_direct_write',
        circuitBreakerTripped: false,
      };
    }

    // Row 7: Out of plan or policy 'ask' not in directWriteTools -> queue pending, +1 breaker.
    const reason: DelegationPendingActionReason = !inAllowedTools
      ? 'out_of_plan'
      : 'ask_not_direct_write';
    const pendingAction = await this.queuePendingAction(
      input,
      input.call,
      reason,
      nowIso,
      nowMs,
    );
    const trip = await this.bumpBreakerAndHandleTrip(input, nowIso, nowMs, {
      includeCurrentCallOnTrip: false,
    });
    return {
      outcome: 'queued_pending',
      reason,
      pendingAction,
      modelMessage:
        'Tool call queued for owner approval; continue remaining steps.',
      blockedCallsCount: trip.blockedCallsCount,
      circuitBreakerTripped: trip.tripped,
      ...(trip.trippedPendingActions
        ? { trippedPendingActions: trip.trippedPendingActions }
        : {}),
    };
  }

  private async bumpBreakerAndHandleTrip(
    input: EvaluateDelegatedCallInput,
    nowIso: string,
    nowMs: number,
    opts: { includeCurrentCallOnTrip: boolean },
  ): Promise<{
    blockedCallsCount: number;
    tripped: boolean;
    trippedPendingActions?: DelegationPendingActionRecord[];
  }> {
    const unexecutedStepsJson =
      input.unexecutedSteps && input.unexecutedSteps.length > 0
        ? JSON.stringify(input.unexecutedSteps)
        : undefined;
    const res =
      await this.options.delegations.incrementBlockedCallsAndMaybeTrip({
        chainId: input.chainId,
        nowIso,
        ...(unexecutedStepsJson ? { unexecutedStepsJson } : {}),
        keepGrantForReporting: input.keepGrantForReporting ?? true,
      });

    if (!res.tripped) {
      return {
        blockedCallsCount: res.blockedCallsCount,
        tripped: false,
      };
    }

    const callsToQueue: DelegatedToolCall[] = [
      ...(opts.includeCurrentCallOnTrip ? [input.call] : []),
      ...(input.remainingStepCalls ?? []),
    ];
    const trippedPendingActions: DelegationPendingActionRecord[] = [];
    for (const call of callsToQueue) {
      const action = await this.queuePendingAction(
        input,
        call,
        'circuit_breaker_tripped',
        nowIso,
        nowMs,
      );
      trippedPendingActions.push(action);
    }

    if (!res.alreadyTripped) {
      if (this.options.identityResolver && res.delegationIds.length > 0) {
        if (input.keepGrantForReporting === false) {
          this.options.identityResolver.evictMany(res.delegationIds);
        } else {
          // Evict terminated child delegations (those with a parent) immediately.
          const clearedIds = res.clearedCredentials.map(c => c.delegationId);
          if (clearedIds.length > 0) {
            this.options.identityResolver.evictMany(clearedIds);
          }
        }
      }
      if (this.options.grants && res.clearedCredentials.length > 0) {
        try {
          await this.options.grants.revokeKeycloakIfUnshared({
            credentials: res.clearedCredentials,
            excludeDelegationIds: res.clearedCredentials.map(
              c => c.delegationId,
            ),
            forceRevokeKeycloak: false,
            signal: input.signal,
          });
        } catch (error) {
          this.options.logger.warn(
            'Could not revoke Keycloak credentials on circuit breaker trip',
            {
              chainId: input.chainId,
              error: error instanceof Error ? error.name : 'failed',
            },
          );
        }
      }
      if (this.options.onChainInvalidated) {
        try {
          await this.options.onChainInvalidated({
            chainId: input.chainId,
            rootSessionId: input.rootSessionId,
            ownerRef: input.ownerRef,
            delegationIds: res.delegationIds,
            reason: 'circuit_breaker_tripped',
          });
        } catch (error) {
          this.options.logger.warn(
            'Delegation invalidation hook failed on circuit breaker trip',
            {
              chainId: input.chainId,
              error: error instanceof Error ? error.name : 'failed',
            },
          );
        }
      }
      await this.recordAudit({
        eventId: 'delegation-circuit-breaker',
        actorRef: input.ownerRef,
        sessionId: input.rootSessionId,
        chainId: input.chainId,
        blockedCallsCount: res.blockedCallsCount,
      });
    }

    return {
      blockedCallsCount: res.blockedCallsCount,
      tripped: true,
      trippedPendingActions,
    };
  }

  private async queuePendingAction(
    input: EvaluateDelegatedCallInput,
    call: DelegatedToolCall,
    reason: DelegationPendingActionReason,
    nowIso: string,
    nowMs: number,
  ): Promise<DelegationPendingActionRecord> {
    const expiresAt = new Date(
      nowMs + this.options.pendingActionTtlSeconds * 1000,
    ).toISOString();
    const { action, created } =
      await this.options.delegations.createPendingAction({
        id: this.options.ids.next(),
        chainId: input.chainId,
        delegationId: input.delegationId,
        rootSessionId: input.rootSessionId,
        sourceSessionId: input.sourceSessionId,
        sourceRunId: input.sourceRunId,
        callId: call.callId,
        ownerRef: input.ownerRef,
        toolId: call.toolId,
        inputJson: JSON.stringify(call.input),
        schemaHash: call.schemaHash,
        reason,
        expiresAt,
        createdAt: nowIso,
      });
    if (created) {
      await this.recordAudit({
        eventId: 'delegation-pending-create',
        actorRef: input.ownerRef,
        sessionId: input.rootSessionId,
        chainId: input.chainId,
        delegationId: input.delegationId,
        actionId: action.id,
        toolId: action.toolId,
        reason,
      });
    }
    return action;
  }

  private async recordAudit(
    event: Parameters<AuditLog['begin']>[0],
  ): Promise<void> {
    try {
      const span = await this.options.audit.begin(event);
      await span.success();
    } catch (error) {
      this.options.logger.warn('Could not record delegation audit event', {
        eventId: event.eventId,
        error: error instanceof Error ? error.name : 'failed',
      });
    }
  }
}

function isChainEndedOrTripped(chain: {
  status: string;
  trippedAt?: string;
}): boolean {
  return (
    Boolean(chain.trippedAt) ||
    (chain.status !== 'active' && chain.status !== 'reporting')
  );
}

function isChainBudgetExhausted(
  chain: {
    maxTotalTokens: number;
    maxToolCalls: number;
    maxSteps: number;
    maxWallClockSeconds: number;
    usedTotalTokens: number;
    usedToolCalls: number;
    usedSteps: number;
    startedAt?: string;
    expiresAt: string;
  },
  nowMs: number,
): boolean {
  if (chain.usedTotalTokens >= chain.maxTotalTokens) return true;
  if (chain.usedToolCalls >= chain.maxToolCalls) return true;
  // Plan steps are charged only when a step completes or is redispatched
  // (checked atomically in `redispatchStep`), so they never gate tool calls.
  if (Date.parse(chain.expiresAt) <= nowMs) return true;
  if (chain.startedAt) {
    const elapsedSeconds = (nowMs - Date.parse(chain.startedAt)) / 1000;
    if (elapsedSeconds >= chain.maxWallClockSeconds) return true;
  }
  return false;
}
