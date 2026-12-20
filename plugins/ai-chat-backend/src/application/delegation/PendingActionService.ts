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
  type JsonObject,
  type JsonValue,
  type ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import type { DelegationPendingAction } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  DelegatedApprovalForbidden,
  matchesAnyToolPattern,
  PendingActionConflict,
  PendingActionNotFound,
  redactFields,
  toolOutputLimits,
  withPendingActionApproval,
  type Principal,
  type ToolOutputRule,
} from '../../domain';
import { assertOwnerCanRead } from '../sessionRead';
import type {
  AccessControl,
  AgentCatalog,
  AuditLog,
  DelegationPendingActionRecord,
  DelegationRepository,
  Logger,
  SessionRepository,
  ShareRepository,
} from '../ports';

const MAX_RESULT_SUMMARY_CHARS = 4000;

export type PendingActionServiceOptions = {
  sessions: SessionRepository;
  shares: ShareRepository;
  access: Pick<AccessControl, 'canReadSession'>;
  agents: AgentCatalog;
  tools: ToolGateway;
  delegations: DelegationRepository;
  audit: AuditLog;
  clock: Clock;
  logger: Logger;
  delegationDeny: readonly string[];
  toolOutputRules?: readonly ToolOutputRule[];
};

/**
 * Manages delegated-run pending actions: listing, single or bulk approval with
 * atomic execute-once semantics (T-07), live schema/policy verification (T-06),
 * live user-credential execution, and rejection.
 *
 * Delegated credentials (`principal.delegated === true`) are unconditionally
 * refused with `DelegatedApprovalForbidden` (403).
 */
export class PendingActionService {
  constructor(private readonly options: PendingActionServiceOptions) {}

  async list(input: {
    sessionId: string;
    principal: Principal;
    status?: DelegationPendingActionRecord['status'];
  }): Promise<DelegationPendingAction[]> {
    const session = await this.options.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.options, session, input.principal);
    const nowIso = this.options.clock.now().toISOString();
    const rows = await this.options.delegations.listPendingActions({
      rootSessionId: session.id,
      ownerRef: session.ownerRef,
      ...(input.status ? { status: input.status } : {}),
      nowIso,
    });
    return rows.map(toPublicPendingAction);
  }

  async approveOne(input: {
    sessionId: string;
    actionId: string;
    principal: Principal;
    signal?: AbortSignal;
  }): Promise<DelegationPendingAction> {
    if (input.principal.delegated) {
      throw new DelegatedApprovalForbidden();
    }
    const session = await this.options.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.options, session, input.principal);

    const nowIso = this.options.clock.now().toISOString();
    const claimed =
      await this.options.delegations.claimPendingActionForExecution({
        actionId: input.actionId,
        rootSessionId: session.id,
        ownerRef: session.ownerRef,
        nowIso,
      });

    if (!claimed) {
      const existing = await this.options.delegations.getPendingAction(
        input.actionId,
      );
      if (
        !existing ||
        existing.rootSessionId !== session.id ||
        existing.ownerRef !== session.ownerRef
      ) {
        throw new PendingActionNotFound(input.actionId);
      }
      throw new PendingActionConflict(
        `Pending action ${input.actionId} cannot be approved (status: ${existing.status})`,
      );
    }

    await this.recordAudit({
      eventId: 'delegation-pending-approve',
      actorRef: input.principal.userRef,
      sessionId: session.id,
      chainId: claimed.chainId,
      actionId: claimed.id,
      toolId: claimed.toolId,
      status: 'claimed',
    });

    return this.executeClaimedAction(
      claimed,
      input.principal,
      session.entityRef,
      input.signal,
    );
  }

  async approveAll(input: {
    sessionId: string;
    principal: Principal;
    signal?: AbortSignal;
  }): Promise<DelegationPendingAction[]> {
    if (input.principal.delegated) {
      throw new DelegatedApprovalForbidden();
    }
    const session = await this.options.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.options, session, input.principal);

    const nowIso = this.options.clock.now().toISOString();
    const pending = await this.options.delegations.listPendingActions({
      rootSessionId: session.id,
      ownerRef: session.ownerRef,
      status: 'pending',
      nowIso,
    });

    const results: DelegationPendingAction[] = [];
    for (const row of pending) {
      if (input.signal?.aborted) break;
      try {
        const executed = await this.approveOne({
          sessionId: session.id,
          actionId: row.id,
          principal: input.principal,
          signal: input.signal,
        });
        results.push(executed);
      } catch (error) {
        // Another concurrent approval may have already claimed this row (T-07).
        if (error instanceof PendingActionConflict) {
          continue;
        }
        throw error;
      }
    }
    return results;
  }

  async rejectOne(input: {
    sessionId: string;
    actionId: string;
    principal: Principal;
  }): Promise<DelegationPendingAction> {
    if (input.principal.delegated) {
      throw new DelegatedApprovalForbidden();
    }
    const session = await this.options.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.options, session, input.principal);

    const nowIso = this.options.clock.now().toISOString();
    const rejected = await this.options.delegations.rejectPendingAction({
      actionId: input.actionId,
      rootSessionId: session.id,
      ownerRef: session.ownerRef,
      nowIso,
    });
    if (!rejected) {
      const existing = await this.options.delegations.getPendingAction(
        input.actionId,
      );
      if (
        !existing ||
        existing.rootSessionId !== session.id ||
        existing.ownerRef !== session.ownerRef
      ) {
        throw new PendingActionNotFound(input.actionId);
      }
      throw new PendingActionConflict(
        `Pending action ${input.actionId} cannot be rejected (status: ${existing.status})`,
      );
    }

    await this.recordAudit({
      eventId: 'delegation-pending-reject',
      actorRef: input.principal.userRef,
      sessionId: session.id,
      chainId: rejected.chainId,
      actionId: rejected.id,
      toolId: rejected.toolId,
      status: 'rejected',
    });

    return toPublicPendingAction(rejected);
  }

  async rejectAll(input: {
    sessionId: string;
    principal: Principal;
  }): Promise<number> {
    if (input.principal.delegated) {
      throw new DelegatedApprovalForbidden();
    }
    const session = await this.options.sessions.get(input.sessionId);
    await assertOwnerCanRead(this.options, session, input.principal);

    const nowIso = this.options.clock.now().toISOString();
    const pending = await this.options.delegations.listPendingActions({
      rootSessionId: session.id,
      ownerRef: session.ownerRef,
      status: 'pending',
      nowIso,
    });

    let count = 0;
    for (const row of pending) {
      const rejected = await this.options.delegations.rejectPendingAction({
        actionId: row.id,
        rootSessionId: session.id,
        ownerRef: session.ownerRef,
        nowIso: this.options.clock.now().toISOString(),
      });
      if (rejected) {
        count += 1;
        await this.recordAudit({
          eventId: 'delegation-pending-reject',
          actorRef: input.principal.userRef,
          sessionId: session.id,
          chainId: rejected.chainId,
          actionId: rejected.id,
          toolId: rejected.toolId,
          status: 'rejected',
        });
      }
    }
    return count;
  }

  private async executeClaimedAction(
    claimed: DelegationPendingActionRecord,
    principal: Principal,
    sessionEntityRef?: string,
    signal?: AbortSignal,
  ): Promise<DelegationPendingAction> {
    const finish = async (
      resultStatus: 'ok' | 'error',
      summary: JsonObject,
      status: string,
    ): Promise<DelegationPendingAction> => {
      const doneIso = this.options.clock.now().toISOString();
      const summaryJson = serializeSummary(
        summary,
        claimed.toolId,
        this.options.toolOutputRules,
      );
      const updated = await this.options.delegations.completePendingAction({
        actionId: claimed.id,
        resultStatus,
        resultSummaryJson: summaryJson,
        nowIso: doneIso,
      });
      await this.recordAudit({
        eventId: 'delegation-pending-execute',
        actorRef: principal.userRef,
        sessionId: claimed.rootSessionId,
        chainId: claimed.chainId,
        actionId: claimed.id,
        toolId: claimed.toolId,
        status,
      });
      return toPublicPendingAction(
        updated ?? {
          ...claimed,
          status: 'executed',
          resultStatus,
          resultSummaryJson: summaryJson,
          updatedAt: doneIso,
        },
      );
    };

    // Re-check administrator policy and tool schema hash (T-06).
    const execSignal = signal ?? new AbortController().signal;
    const callCtx = {
      principal,
      sessionId: claimed.rootSessionId,
      runId: claimed.sourceRunId,
      ...(sessionEntityRef ? { sessionEntityRef } : {}),
    };
    const policy = await this.options.agents.policy();
    const liveTools = await this.options.tools.list(callCtx, {
      signal: execSignal,
    });
    const liveTool = liveTools.find(t => t.id === claimed.toolId);
    if (!liveTool) {
      return finish(
        'error',
        { error: 'Tool is no longer available' },
        'tool_missing',
      );
    }
    const livePolicy = decidePolicy(liveTool, policy);
    if (
      livePolicy === 'deny' ||
      matchesAnyToolPattern(liveTool.id, this.options.delegationDeny)
    ) {
      return finish(
        'error',
        { error: 'Tool is denied by administrator policy' },
        'policy_denied',
      );
    }
    if (liveTool.schemaHash !== claimed.schemaHash) {
      return finish(
        'error',
        { error: 'Tool input schema changed since the call was proposed' },
        'schema_changed',
      );
    }

    let parsedInput: JsonObject;
    try {
      parsedInput = JSON.parse(claimed.inputJson) as JsonObject;
    } catch {
      return finish(
        'error',
        { error: 'Stored tool input is invalid JSON' },
        'invalid_input',
      );
    }

    const validation = await this.options.tools.validate(
      claimed.toolId,
      parsedInput,
      callCtx,
      { signal: execSignal },
    );
    if (!validation.valid) {
      return finish(
        'error',
        { error: validation.message },
        'validation_failed',
      );
    }
    const validatedInput: JsonObject = validation.input ?? parsedInput;

    try {
      const execution = await this.options.tools.execute(
        {
          kind: 'tool_call',
          sessionId: claimed.rootSessionId,
          seq: 0,
          runId: claimed.sourceRunId,
          createdAt: claimed.createdAt,
          callId: claimed.callId,
          toolId: claimed.toolId,
          input: validatedInput,
          schemaHash: claimed.schemaHash,
          policy: livePolicy,
          readOnly: liveTool.readOnly,
          step: 1,
          position: 0,
        },
        withPendingActionApproval(callCtx, {
          actionId: claimed.id,
          approvedBy: claimed.decidedBy ?? principal.userRef,
          approvedAt:
            claimed.decidedAt ?? this.options.clock.now().toISOString(),
        }),
        { signal: execSignal },
      );
      if (execution.status === 'ok') {
        const outputObj =
          execution.output &&
          typeof execution.output === 'object' &&
          !Array.isArray(execution.output)
            ? (execution.output as JsonObject)
            : { output: execution.output ?? null };
        return finish('ok', outputObj, 'ok');
      }
      return finish(
        'error',
        {
          error:
            execution.message ?? `Tool returned status ${execution.status}`,
        },
        execution.status,
      );
    } catch (error) {
      return finish(
        'error',
        { error: error instanceof Error ? error.name : 'execution_failed' },
        'error',
      );
    }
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

function serializeSummary(
  summary: JsonObject,
  toolId: string,
  rules?: readonly ToolOutputRule[],
): string {
  let sanitized: unknown = summary;
  let maxChars = MAX_RESULT_SUMMARY_CHARS;
  if (rules && rules.length > 0) {
    try {
      const limits = toolOutputLimits(toolId, rules, MAX_RESULT_SUMMARY_CHARS);
      maxChars = Math.min(MAX_RESULT_SUMMARY_CHARS, limits.maxChars);
      sanitized = redactFields(summary as JsonValue, limits.redact);
    } catch {
      sanitized = { redacted: true };
    }
  }
  const raw = JSON.stringify(sanitized);
  if (raw.length <= maxChars) {
    return raw;
  }
  return JSON.stringify({
    truncated: true,
    preview: raw.slice(0, Math.max(0, maxChars - 64)),
  });
}

function toPublicPendingAction(
  row: DelegationPendingActionRecord,
): DelegationPendingAction {
  let input: JsonObject = {};
  try {
    const parsed = JSON.parse(row.inputJson);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      input = parsed as JsonObject;
    }
  } catch {
    input = {};
  }
  let resultSummary: JsonObject | undefined;
  if (row.resultSummaryJson) {
    try {
      const parsed = JSON.parse(row.resultSummaryJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        resultSummary = parsed as JsonObject;
      }
    } catch {
      resultSummary = undefined;
    }
  }
  return {
    id: row.id,
    chainId: row.chainId,
    delegationId: row.delegationId,
    rootSessionId: row.rootSessionId,
    sourceSessionId: row.sourceSessionId,
    sourceRunId: row.sourceRunId,
    callId: row.callId,
    toolId: row.toolId,
    input,
    reason: row.reason,
    status: row.status,
    ...(row.decidedBy !== undefined && { decidedBy: row.decidedBy }),
    ...(row.decidedAt !== undefined && { decidedAt: row.decidedAt }),
    ...(row.resultStatus !== undefined && { resultStatus: row.resultStatus }),
    ...(resultSummary !== undefined && { resultSummary }),
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
