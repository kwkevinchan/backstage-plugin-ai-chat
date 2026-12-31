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
  ChatDelegationApprovalMode,
  ChatDelegationStatus,
  DelegationBudgetLimit,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { Knex } from 'knex';
import type {
  ClaimedDraft,
  DelegationDraftRecord,
  DelegationDraftRecordStatus,
  DelegationOAuthStateRecord,
  DelegationStore,
  DelegationWorkflowRecord,
  DeliverReportIdempotentInput,
  DeliverReportIdempotentResult,
  OpenDraftStatus,
} from '../../application/ports/DelegationStore';
import {
  ACTIVE_DELEGATION_STATUSES,
  DEFAULT_REUSABLE_WORKSPACES,
  DEFAULT_WORKSPACE_IDLE_TTL_DAYS,
  DEFAULT_WORKSPACE_MAX_LIFETIME_DAYS,
  MAX_REUSABLE_WORKSPACES,
  TERMINAL_WORKSPACE_ERRORS,
  WORKSPACE_ID_RE,
  type ReusableWorkspace,
} from '../../domain';
import { reserveSeq, writeItems } from './itemRows';
import { isUniqueViolation } from './uniqueViolation';

/** The integer columns store `unlimited` as -1. */
const UNLIMITED_COLUMN = -1;

function limitToColumn(limit: DelegationBudgetLimit): number {
  return limit === 'unlimited' ? UNLIMITED_COLUMN : limit;
}

function limitFromColumn(value: unknown): DelegationBudgetLimit {
  const limit = Number(value) || 0;
  return limit === UNLIMITED_COLUMN ? 'unlimited' : limit;
}

type DraftRow = {
  id: string;
  root_session_id: string;
  owner_ref: string;
  origin: string;
  plan_json: string;
  plan_hash: string;
  status: DelegationDraftRecordStatus;
  expires_at: string;
  created_at: string;
  updated_at: string;
};

type OAuthStateRow = {
  state: string;
  draft_id: string;
  session_id: string;
  owner_ref: string;
  code_verifier: string;
  scopes: string;
  redirect_after: string | null;
  expires_at: string;
  created_at: string;
};

type RecordRow = {
  id: string;
  session_id: string;
  owner_ref: string;
  workflow_id: string;
  run_id: string | null;
  task_queue: string | null;
  namespace: string | null;
  goal: string;
  approval_mode: ChatDelegationApprovalMode;
  plan_json: string;
  status: ChatDelegationStatus;
  workspace_id: string | null;
  summary: string | null;
  end_reason: string | null;
  current_step_index: number | null;
  completed_steps: number | null;
  failed_steps: number | null;
  used_tokens: number;
  max_total_tokens: number;
  tool_calls: number;
  max_tool_calls: number;
  execution_ms: number;
  circuit_breaker_tripped: boolean | number;
  circuit_breaker_tripped_at: string | null;
  report_delivered_at: string | null;
  report_item_seq: number | null;
  created_at: string;
  updated_at: string;
};

/** The progress columns to update; a value that is not known stays as it is. */
function progressColumns(input: {
  currentStepIndex?: number;
  completedSteps?: number;
  failedSteps?: number;
}): Partial<RecordRow> {
  return {
    ...(input.currentStepIndex !== undefined
      ? { current_step_index: input.currentStepIndex }
      : {}),
    ...(input.completedSteps !== undefined
      ? { completed_steps: input.completedSteps }
      : {}),
    ...(input.failedSteps !== undefined
      ? { failed_steps: input.failedSteps }
      : {}),
  };
}

function toDraft(row: DraftRow): DelegationDraftRecord {
  return {
    id: row.id,
    rootSessionId: row.root_session_id,
    ownerRef: row.owner_ref,
    origin: row.origin,
    planJson: row.plan_json,
    planHash: row.plan_hash,
    status: row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toOAuthState(row: OAuthStateRow): DelegationOAuthStateRecord {
  let scopes: string[] = [];
  try {
    const parsed = JSON.parse(row.scopes);
    if (Array.isArray(parsed)) {
      scopes = parsed.filter((s): s is string => typeof s === 'string');
    }
  } catch {
    scopes = [];
  }
  return {
    state: row.state,
    draftId: row.draft_id,
    sessionId: row.session_id,
    ownerRef: row.owner_ref,
    codeVerifier: row.code_verifier,
    scopes,
    ...(row.redirect_after ? { redirectAfter: row.redirect_after } : {}),
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

function toRecord(row: RecordRow): DelegationWorkflowRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    ownerRef: row.owner_ref,
    workflowId: row.workflow_id,
    ...(row.run_id ? { runId: row.run_id } : {}),
    ...(row.task_queue ? { taskQueue: row.task_queue } : {}),
    ...(row.namespace ? { namespace: row.namespace } : {}),
    goal: row.goal,
    approvalMode: row.approval_mode,
    planJson: row.plan_json,
    status: row.status,
    ...(row.workspace_id ? { workspaceId: row.workspace_id } : {}),
    ...(row.summary !== null ? { summary: row.summary } : {}),
    ...(row.end_reason !== null ? { endReason: row.end_reason } : {}),
    ...(row.current_step_index !== null
      ? { currentStepIndex: Number(row.current_step_index) }
      : {}),
    ...(row.completed_steps !== null
      ? { completedSteps: Number(row.completed_steps) }
      : {}),
    ...(row.failed_steps !== null
      ? { failedSteps: Number(row.failed_steps) }
      : {}),
    usedTokens: Number(row.used_tokens) || 0,
    maxTotalTokens: limitFromColumn(row.max_total_tokens),
    toolCalls: Number(row.tool_calls) || 0,
    maxToolCalls: limitFromColumn(row.max_tool_calls),
    executionMs: Number(row.execution_ms) || 0,
    circuitBreakerTripped: Boolean(row.circuit_breaker_tripped),
    ...(row.circuit_breaker_tripped_at
      ? { circuitBreakerTrippedAt: row.circuit_breaker_tripped_at }
      : {}),
    ...(row.report_delivered_at
      ? { reportDeliveredAt: row.report_delivered_at }
      : {}),
    ...(row.report_item_seq !== null
      ? { reportItemSeq: Number(row.report_item_seq) }
      : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The repository and the branch of the first step of a plan that names one. A
 * `workflow` step names them in its `input`.
 */
function repositoryOf(planJson: string): {
  repo?: string;
  baseBranch?: string;
} {
  try {
    const steps: unknown = JSON.parse(planJson)?.steps;
    if (!Array.isArray(steps)) return {};
    const named = (value: unknown) => typeof value === 'string' && value !== '';
    const target = steps
      .map(step => (named(step?.repo) ? step : step?.input))
      .find(source => named(source?.repo));
    if (!target) return {};
    return {
      repo: target.repo,
      ...(named(target.baseBranch) ? { baseBranch: target.baseBranch } : {}),
    };
  } catch {
    return {};
  }
}

/** Knex-backed `DelegationStore` supporting both SQLite and PostgreSQL. */
export class KnexDelegationStore implements DelegationStore {
  constructor(private readonly knex: Knex, private readonly clock: Clock) {}

  async createDraft(
    draft: Omit<DelegationDraftRecord, 'status' | 'updatedAt'> & {
      status: OpenDraftStatus;
    },
  ): Promise<DelegationDraftRecord> {
    const row: DraftRow = {
      id: draft.id,
      root_session_id: draft.rootSessionId,
      owner_ref: draft.ownerRef,
      origin: draft.origin,
      plan_json: draft.planJson,
      plan_hash: draft.planHash,
      status: draft.status,
      expires_at: draft.expiresAt,
      created_at: draft.createdAt,
      updated_at: draft.createdAt,
    };
    await this.knex<DraftRow>('delegation_drafts').insert(row);
    return toDraft(row);
  }

  async getDraft(draftId: string): Promise<DelegationDraftRecord | undefined> {
    const row = await this.knex<DraftRow>('delegation_drafts')
      .where({ id: draftId })
      .first();
    return row ? toDraft(row) : undefined;
  }

  async listAwaitingDrafts(input: {
    rootSessionId: string;
    ownerRef: string;
    nowIso: string;
  }): Promise<DelegationDraftRecord[]> {
    const scope = {
      root_session_id: input.rootSessionId,
      owner_ref: input.ownerRef,
    };
    await this.expireAndDemoteDrafts(scope, input.nowIso);
    const rows = await this.knex<DraftRow>('delegation_drafts')
      .where({ ...scope, status: 'awaiting_confirm' })
      .andWhere('expires_at', '>', input.nowIso)
      .orderBy('created_at', 'desc');
    return rows.map(toDraft);
  }

  async listAwaitingDraftsByOwner(input: {
    ownerRef: string;
    nowIso: string;
    limit: number;
  }): Promise<DelegationDraftRecord[]> {
    const scope = { owner_ref: input.ownerRef };
    await this.expireAndDemoteDrafts(scope, input.nowIso);
    const rows = await this.knex<DraftRow>('delegation_drafts')
      .where(scope)
      .whereIn('status', ['awaiting_confirm', 'auto_approve_pending'])
      .andWhere('expires_at', '>', input.nowIso)
      .orderBy('created_at', 'desc')
      .limit(input.limit);
    return rows.map(toDraft);
  }

  private async expireAndDemoteDrafts(
    scope: Partial<DraftRow>,
    nowIso: string,
  ): Promise<void> {
    // 1. Expire both manual and auto-approve-pending drafts past their deadline.
    await this.knex<DraftRow>('delegation_drafts')
      .where(scope)
      .whereIn('status', ['awaiting_confirm', 'auto_approve_pending'])
      .andWhere('expires_at', '<=', nowIso)
      .update({ status: 'expired', updated_at: nowIso });

    // 2. Downgrade unexpired auto_approve_pending drafts whose single-use OAuth
    //    state has expired or disappeared (for example, user closed the tab
    //    or waited past the 10-minute OAuth state TTL) so they surface for
    //    manual approval or rejection instead of becoming invisible zombies.
    await this.knex<DraftRow>('delegation_drafts')
      .where({ ...scope, status: 'auto_approve_pending' })
      .andWhere('expires_at', '>', nowIso)
      .whereNotExists(
        this.knex<OAuthStateRow>('delegation_oauth_states')
          .select(this.knex.raw('1'))
          .where(
            'delegation_oauth_states.draft_id',
            this.knex.ref('delegation_drafts.id'),
          )
          .andWhere('delegation_oauth_states.expires_at', '>', nowIso),
      )
      .update({ status: 'awaiting_confirm', updated_at: nowIso });
  }

  async claimDraftForConfirmation(input: {
    draftId: string;
    rootSessionId: string;
    ownerRef: string;
    nowIso: string;
  }): Promise<ClaimedDraft | undefined> {
    return this.knex.transaction(async trx => {
      const existing = await trx<DraftRow>('delegation_drafts')
        .where({
          id: input.draftId,
          root_session_id: input.rootSessionId,
          owner_ref: input.ownerRef,
        })
        .whereIn('status', ['awaiting_confirm', 'auto_approve_pending'])
        .andWhere('expires_at', '>', input.nowIso)
        .first();
      if (!existing) return undefined;
      const previousStatus = existing.status as OpenDraftStatus;
      const updated = await trx<DraftRow>('delegation_drafts')
        .where({
          id: input.draftId,
          root_session_id: input.rootSessionId,
          owner_ref: input.ownerRef,
          status: previousStatus,
        })
        .andWhere('expires_at', '>', input.nowIso)
        .update({ status: 'confirmed', updated_at: input.nowIso });
      if (updated === 0) return undefined;
      const row = await trx<DraftRow>('delegation_drafts')
        .where({ id: input.draftId })
        .first();
      return row ? { draft: toDraft(row), previousStatus } : undefined;
    });
  }

  async revertDraftToAwaitingConfirm(input: {
    draftId: string;
    nowIso: string;
    status: OpenDraftStatus;
  }): Promise<void> {
    await this.knex.transaction(async trx => {
      await trx<DraftRow>('delegation_drafts')
        .where({ id: input.draftId, status: 'confirmed' })
        .andWhere('expires_at', '<=', input.nowIso)
        .update({ status: 'expired', updated_at: input.nowIso });

      await trx<DraftRow>('delegation_drafts')
        .where({ id: input.draftId, status: 'confirmed' })
        .andWhere('expires_at', '>', input.nowIso)
        .update({
          status: input.status,
          updated_at: input.nowIso,
        });
    });
  }

  async demoteAutoApprovePendingDraft(input: {
    draftId: string;
    nowIso: string;
  }): Promise<void> {
    await this.knex.transaction(async trx => {
      await this.demoteAutoApprovePendingInTrx(
        trx,
        input.draftId,
        input.nowIso,
      );
    });
  }

  private async demoteAutoApprovePendingInTrx(
    trx: Knex.Transaction,
    draftId: string,
    nowIso: string,
  ): Promise<void> {
    await trx<DraftRow>('delegation_drafts')
      .where({ id: draftId, status: 'auto_approve_pending' })
      .andWhere('expires_at', '<=', nowIso)
      .update({ status: 'expired', updated_at: nowIso });

    await trx<DraftRow>('delegation_drafts')
      .where({ id: draftId, status: 'auto_approve_pending' })
      .andWhere('expires_at', '>', nowIso)
      .update({ status: 'awaiting_confirm', updated_at: nowIso });
  }

  async rejectDraft(input: {
    draftId: string;
    rootSessionId: string;
    ownerRef: string;
    nowIso: string;
  }): Promise<boolean> {
    const updated = await this.knex<DraftRow>('delegation_drafts')
      .where({
        id: input.draftId,
        root_session_id: input.rootSessionId,
        owner_ref: input.ownerRef,
        status: 'awaiting_confirm',
      })
      .update({ status: 'rejected', updated_at: input.nowIso });
    return updated > 0;
  }

  async createOAuthState(state: DelegationOAuthStateRecord): Promise<void> {
    // Opportunistically clean up expired states.
    await this.knex<OAuthStateRow>('delegation_oauth_states')
      .where('expires_at', '<=', state.createdAt)
      .delete();

    await this.knex<OAuthStateRow>('delegation_oauth_states').insert({
      state: state.state,
      draft_id: state.draftId,
      session_id: state.sessionId,
      owner_ref: state.ownerRef,
      code_verifier: state.codeVerifier,
      scopes: JSON.stringify(state.scopes),
      redirect_after: state.redirectAfter ?? null,
      expires_at: state.expiresAt,
      created_at: state.createdAt,
    });
  }

  async consumeOAuthState(input: {
    state: string;
    nowIso: string;
  }): Promise<DelegationOAuthStateRecord | undefined> {
    return this.knex.transaction(async trx => {
      const row = await trx<OAuthStateRow>('delegation_oauth_states')
        .where({ state: input.state })
        .first();
      if (!row) return undefined;
      const deleted = await trx<OAuthStateRow>('delegation_oauth_states')
        .where({ state: input.state })
        .delete();
      if (deleted === 0) return undefined;
      if (row.expires_at <= input.nowIso) {
        // State timed out: downgrade any pending auto-approve draft so the
        // user can manually confirm or reject when returning to the session.
        await this.demoteAutoApprovePendingInTrx(
          trx,
          row.draft_id,
          input.nowIso,
        );
        return undefined;
      }
      return toOAuthState(row);
    });
  }

  async createRecord(record: DelegationWorkflowRecord): Promise<void> {
    const row: RecordRow = {
      id: record.id,
      session_id: record.sessionId,
      owner_ref: record.ownerRef,
      workflow_id: record.workflowId,
      run_id: record.runId ?? null,
      task_queue: record.taskQueue ?? null,
      namespace: record.namespace ?? null,
      goal: record.goal,
      approval_mode: record.approvalMode,
      plan_json: record.planJson,
      status: record.status,
      workspace_id: record.workspaceId ?? null,
      summary: record.summary ?? null,
      end_reason: record.endReason ?? null,
      current_step_index: record.currentStepIndex ?? null,
      completed_steps: record.completedSteps ?? null,
      failed_steps: record.failedSteps ?? null,
      used_tokens: record.usedTokens,
      max_total_tokens: limitToColumn(record.maxTotalTokens),
      tool_calls: record.toolCalls,
      max_tool_calls: limitToColumn(record.maxToolCalls),
      execution_ms: record.executionMs,
      circuit_breaker_tripped: record.circuitBreakerTripped,
      circuit_breaker_tripped_at: record.circuitBreakerTrippedAt ?? null,
      report_delivered_at: record.reportDeliveredAt ?? null,
      report_item_seq: record.reportItemSeq ?? null,
      created_at: record.createdAt,
      updated_at: record.updatedAt,
    };
    await this.knex<RecordRow>('delegation_records').insert(row);
  }

  async getRecord(
    delegationId: string,
  ): Promise<DelegationWorkflowRecord | undefined> {
    const row = await this.knex<RecordRow>('delegation_records')
      .where({ id: delegationId })
      .first();
    return row ? toRecord(row) : undefined;
  }

  async listRecordsBySession(input: {
    sessionId: string;
    ownerRef: string;
  }): Promise<DelegationWorkflowRecord[]> {
    const rows = await this.knex<RecordRow>('delegation_records')
      .where({ session_id: input.sessionId, owner_ref: input.ownerRef })
      .orderBy('created_at', 'desc');
    return rows.map(toRecord);
  }

  async listActiveRecordsBySession(
    sessionId: string,
  ): Promise<DelegationWorkflowRecord[]> {
    const rows = await this.knex<RecordRow>('delegation_records')
      .where({ session_id: sessionId })
      .whereIn('status', ACTIVE_DELEGATION_STATUSES)
      .orderBy('created_at', 'desc');
    return rows.map(toRecord);
  }

  async listRecentRecordsByOwner(input: {
    ownerRef: string;
    sinceIso: string;
    limit: number;
  }): Promise<DelegationWorkflowRecord[]> {
    const rows = await this.knex<RecordRow>('delegation_records')
      .where({ owner_ref: input.ownerRef })
      .andWhere('created_at', '>=', input.sinceIso)
      .orderBy('created_at', 'desc')
      .limit(input.limit);
    return rows.map(toRecord);
  }

  async listRecordsByOwner(input: {
    ownerRef: string;
    statuses?: readonly ChatDelegationStatus[];
    limit: number;
  }): Promise<DelegationWorkflowRecord[]> {
    const query = this.knex<RecordRow>('delegation_records')
      .where({ owner_ref: input.ownerRef })
      .orderBy('updated_at', 'desc')
      .limit(input.limit);
    if (input.statuses) query.whereIn('status', input.statuses);
    return (await query).map(toRecord);
  }

  async hasActiveRecordForSession(sessionId: string): Promise<boolean> {
    const row = await this.knex<RecordRow>('delegation_records')
      .where({ session_id: sessionId })
      .whereIn('status', ACTIVE_DELEGATION_STATUSES)
      .first('id');
    return Boolean(row);
  }

  async listReusableWorkspaces(
    ownerRef: string,
    options: {
      sessionId?: string;
      limit?: number;
      now?: Date;
      idleTtlMs?: number;
      maxLifetimeMs?: number;
    } = {},
  ): Promise<ReusableWorkspace[]> {
    const limit = Math.max(
      0,
      Math.min(
        Math.trunc(options.limit ?? DEFAULT_REUSABLE_WORKSPACES),
        MAX_REUSABLE_WORKSPACES,
      ),
    );
    if (limit === 0) return [];
    const now = (options.now ?? this.clock.now()).getTime();
    const idleTtlMs =
      options.idleTtlMs ?? DEFAULT_WORKSPACE_IDLE_TTL_DAYS * DAY_MS;
    const maxLifetimeMs =
      options.maxLifetimeMs ?? DEFAULT_WORKSPACE_MAX_LIFETIME_DAYS * DAY_MS;
    const groups: Array<{
      workspace_id: string;
      earliest: string;
      latest: string;
      in_session: number | string;
    }> = await this.knex('delegation_records')
      .select(
        'workspace_id',
        this.knex.raw('min(created_at) as earliest'),
        this.knex.raw('max(updated_at) as latest'),
        this.knex.raw(
          'max(case when session_id = ? then 1 else 0 end) as in_session',
          [options.sessionId ?? ''],
        ),
      )
      .where({ owner_ref: ownerRef })
      .whereNotNull('workspace_id')
      .groupBy('workspace_id')
      .orderBy([
        { column: 'in_session', order: 'desc' },
        { column: 'latest', order: 'desc' },
      ]);

    const found = await Promise.all(
      groups
        // Before the limit, so that a made up or an expired workspace takes no
        // place in the list.
        .filter(
          group =>
            WORKSPACE_ID_RE.test(group.workspace_id) &&
            now - Date.parse(group.latest) <= idleTtlMs &&
            now - Date.parse(group.earliest) <= maxLifetimeMs,
        )
        .map(async group => {
          const row = await this.knex<RecordRow>('delegation_records')
            .where({
              owner_ref: ownerRef,
              workspace_id: group.workspace_id,
              updated_at: group.latest,
            })
            .first('goal', 'plan_json', 'status', 'end_reason');
          if (!row) return undefined;
          const gone = TERMINAL_WORKSPACE_ERRORS.some(error =>
            row.end_reason?.includes(error),
          );
          if (gone) return undefined;
          return {
            workspaceId: group.workspace_id,
            goal: row.goal,
            ...repositoryOf(row.plan_json),
            status: row.status,
            inCurrentSession: Number(group.in_session) === 1,
            updatedAt: group.latest,
          };
        }),
    );
    return found.filter(workspace => workspace !== undefined).slice(0, limit);
  }

  async updateRecordSnapshot(input: {
    id: string;
    status: ChatDelegationStatus;
    workspaceId?: string;
    summary?: string;
    endReason?: string;
    currentStepIndex?: number;
    completedSteps?: number;
    failedSteps?: number;
    usedTokens: number;
    toolCalls: number;
    executionMs: number;
    circuitBreakerTripped: boolean;
    circuitBreakerTrippedAt?: string;
    updatedAt: string;
  }): Promise<void> {
    await this.knex<RecordRow>('delegation_records')
      .where({ id: input.id })
      .update({
        status: input.status,
        ...(input.workspaceId !== undefined
          ? { workspace_id: input.workspaceId }
          : {}),
        ...(input.summary !== undefined ? { summary: input.summary } : {}),
        ...(input.endReason !== undefined
          ? { end_reason: input.endReason }
          : {}),
        ...progressColumns(input),
        used_tokens: input.usedTokens,
        tool_calls: input.toolCalls,
        execution_ms: input.executionMs,
        circuit_breaker_tripped: input.circuitBreakerTripped,
        ...(input.circuitBreakerTrippedAt !== undefined
          ? { circuit_breaker_tripped_at: input.circuitBreakerTrippedAt }
          : {}),
        updated_at: input.updatedAt,
      });
  }

  async deliverReportIdempotent(
    input: DeliverReportIdempotentInput,
  ): Promise<DeliverReportIdempotentResult> {
    try {
      return await this.knex.transaction(async trx => {
        const claimed = await trx<RecordRow>('delegation_records')
          .where({ id: input.delegationId, session_id: input.sessionId })
          .whereNull('report_delivered_at')
          .update({
            status: input.status,
            ...(input.summary !== undefined ? { summary: input.summary } : {}),
            ...(input.endReason !== undefined
              ? { end_reason: input.endReason }
              : {}),
            ...(input.workspaceId !== undefined
              ? { workspace_id: input.workspaceId }
              : {}),
            ...progressColumns(input),
            ...(input.usedTokens !== undefined
              ? { used_tokens: input.usedTokens }
              : {}),
            ...(input.toolCalls !== undefined
              ? { tool_calls: input.toolCalls }
              : {}),
            ...(input.executionMs !== undefined
              ? { execution_ms: input.executionMs }
              : {}),
            ...(input.circuitBreakerTripped !== undefined
              ? { circuit_breaker_tripped: input.circuitBreakerTripped }
              : {}),
            ...(input.circuitBreakerTrippedAt !== undefined
              ? { circuit_breaker_tripped_at: input.circuitBreakerTrippedAt }
              : {}),
            report_delivered_at: input.deliveredAt,
            updated_at: input.deliveredAt,
          });

        if (claimed === 0) {
          const existing = await trx<RecordRow>('delegation_records')
            .where({ id: input.delegationId })
            .first('report_item_seq', 'report_delivered_at');
          return {
            delivered: false,
            alreadyDelivered: Boolean(existing?.report_delivered_at),
            ...(existing?.report_item_seq !== null &&
            existing?.report_item_seq !== undefined
              ? { itemSeq: Number(existing.report_item_seq) }
              : {}),
          };
        }

        const firstSeq = await reserveSeq(trx, input.sessionId, 1);
        await writeItems(trx, this.clock, {
          sessionId: input.sessionId,
          firstSeq,
          drafts: [{ kind: 'agent_message', text: input.reportText }],
          keys: [`delegation-report:${input.delegationId}`],
        });
        await trx<RecordRow>('delegation_records')
          .where({ id: input.delegationId })
          .update({ report_item_seq: firstSeq });

        return {
          delivered: true,
          alreadyDelivered: false,
          itemSeq: firstSeq,
        };
      });
    } catch (error) {
      if (isUniqueViolation(error, 'dedupe_key')) {
        const existing = await this.knex<RecordRow>('delegation_records')
          .where({ id: input.delegationId })
          .first('report_item_seq');
        return {
          delivered: false,
          alreadyDelivered: true,
          ...(existing?.report_item_seq !== null &&
          existing?.report_item_seq !== undefined
            ? { itemSeq: Number(existing.report_item_seq) }
            : {}),
        };
      }
      throw error;
    }
  }
}
