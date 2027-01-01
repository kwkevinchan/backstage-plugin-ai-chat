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
  InvalidRunTransition,
  LeaseLost,
  assertTransition,
  isActiveStatus,
  type Clock,
  type IdGenerator,
  type ReasoningEffort,
  type RunFence,
  type RunStatus,
  type RunUsage,
} from '@kwkevinchan/ai-chat-harness';
import type { Knex } from 'knex';
import type {
  RunRepository,
  RunTransitionTarget,
} from '../../application/ports';
import {
  callsAwaitingDecision,
  RunAlreadyActive,
  RunNotFound,
  UnreadMessages,
  type LeasedRun,
  type Run,
  type RunPolicy,
} from '../../domain';
import {
  DEFAULT_APPROVAL_TIMEOUT_SECONDS,
  DEFAULT_RUNS_PER_USER,
  insertRun,
  leased,
  leaseEnd,
  newRunRow,
  toRun,
  type RunRow,
} from './runRows';
import { toItem, type ItemRow } from './itemRows';
import { isUniqueViolation } from './uniqueViolation';

const ACTIVE: RunStatus[] = ['running', 'waiting_approval'];

/**
 * The runs in the `runs` table. It also is the `RunControl` of the loop.
 *
 * - One active run per session (H-03): `active_session_id` holds the session
 *   id while the run is active and is null after, and a unique index on it
 *   refuses a second active run.
 * - The lease: `lease_owner` and `lease_expires_at`. Every `start` and every
 *   `acquireLease` makes a new owner value with the `IdGenerator`, so each
 *   lease has its own fence, also when the same backend takes the same run
 *   again. Taking a lease is one UPDATE with the condition in its WHERE, so
 *   the database decides between callers at the same time.
 */
export class KnexRunRepository implements RunRepository {
  private readonly leaseSeconds: number;
  private readonly runsPerUser: number;
  private readonly approvalTimeoutSeconds: number;

  /**
   * @param options.leaseSeconds - How long a lease or a heartbeat lasts. 30
   * by default.
   * @param options.runsPerUser - Runs one user may have going on (P-05). 3
   * by default.
   * @param options.approvalTimeoutSeconds - How long a run may wait in
   * `waiting_approval` before expiring. 86400 (1 day) by default.
   */
  constructor(
    private readonly knex: Knex,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
    options: {
      leaseSeconds?: number;
      runsPerUser?: number;
      approvalTimeoutSeconds?: number;
    } = {},
  ) {
    this.leaseSeconds = options.leaseSeconds ?? 30;
    this.runsPerUser = options.runsPerUser ?? DEFAULT_RUNS_PER_USER;
    this.approvalTimeoutSeconds =
      options.approvalTimeoutSeconds ?? DEFAULT_APPROVAL_TIMEOUT_SECONDS;
  }

  async start(
    sessionId: string,
    opts: {
      modelId?: string;
      reasoningEffort?: ReasoningEffort;
      policy?: RunPolicy;
    } = {},
  ): Promise<LeasedRun> {
    const row = newRunRow(this.timing(), sessionId, {
      ...(opts.modelId !== undefined && { modelId: opts.modelId }),
      ...(opts.reasoningEffort !== undefined && {
        reasoningEffort: opts.reasoningEffort,
      }),
      ...(opts.policy !== undefined && { policy: opts.policy }),
    });
    try {
      await this.knex.transaction(trx => insertRun(trx, row, this.runsPerUser));
    } catch (error) {
      if (isUniqueViolation(error, 'active_session_id')) {
        throw new RunAlreadyActive(sessionId);
      }
      throw error;
    }
    return leased(toRun(row));
  }

  async get(runId: string): Promise<Run> {
    const row = await this.knex<RunRow>('runs').where({ id: runId }).first();
    if (!row) throw new RunNotFound(runId);
    return toRun(row);
  }

  async findActive(sessionId: string): Promise<Run | undefined> {
    const row = await this.knex<RunRow>('runs')
      .where({ active_session_id: sessionId })
      .first();
    return row ? toRun(row) : undefined;
  }

  async listBySession(sessionId: string): Promise<Run[]> {
    const rows = await this.knex<RunRow>('runs')
      .where({ session_id: sessionId })
      .orderBy([
        { column: 'started_at', order: 'asc' },
        { column: 'id', order: 'asc' },
      ]);
    return rows.map(row => toRun(row));
  }

  async findActiveForSessions(sessionIds: readonly string[]): Promise<Run[]> {
    if (sessionIds.length === 0) return [];
    const rows = await this.knex<RunRow>('runs').whereIn('active_session_id', [
      ...sessionIds,
    ]);
    return rows.map(row => toRun(row));
  }

  async hasOtherNormalEnd(sessionId: string, runId: string): Promise<boolean> {
    const row = await this.knex('runs')
      .where({ session_id: sessionId, status: 'completed' })
      .whereNull('end_reason')
      .whereNot({ id: runId })
      .whereExists(function hasConversationItem() {
        this.select(1)
          .from('items')
          .where('items.session_id', sessionId)
          .whereRaw('items.run_id = runs.id')
          .whereIn('items.kind', ['user_message', 'agent_message']);
      })
      .first('id');
    return row !== undefined;
  }

  async acquireLease(runId: string): Promise<LeasedRun | undefined> {
    const now = this.clock.now();
    const [row] = await this.knex<RunRow>('runs')
      .where({ id: runId })
      .whereIn('status', ACTIVE)
      .andWhere(builder =>
        builder
          .where('status', 'waiting_approval')
          .orWhereNull('lease_owner')
          .orWhere('lease_expires_at', '<', now.toISOString()),
      )
      .update({
        status: 'running',
        lease_owner: this.ids.next(),
        lease_expires_at: leaseEnd(now, this.leaseSeconds),
        waiting_since: null,
      })
      .returning('*');
    return row ? leased(toRun(row)) : undefined;
  }

  async heartbeat(fence: RunFence): Promise<{ cancelRequested: boolean }> {
    const [row] = await this.held(fence)
      .update({
        lease_expires_at: leaseEnd(this.clock.now(), this.leaseSeconds),
      })
      .returning('cancel_requested');
    if (!row) throw new LeaseLost(fence.runId);
    return { cancelRequested: Boolean(row.cancel_requested) };
  }

  async recordUsage(fence: RunFence, usage: RunUsage): Promise<void> {
    const count = await this.held(fence).update({
      steps_used: usage.stepsUsed,
      tool_calls_used: usage.toolCallsUsed,
      elapsed_seconds: usage.elapsedSeconds,
      input_tokens: usage.inputTokens ?? null,
      last_input_tokens: usage.lastInputTokens ?? null,
      output_tokens: usage.outputTokens ?? null,
      cached_input_tokens: usage.cachedInputTokens ?? null,
      cache_write_tokens: usage.cacheWriteTokens ?? null,
    });
    if (count === 0) throw new LeaseLost(fence.runId);
  }

  async transition(
    runId: string,
    to: RunTransitionTarget,
    opts: {
      from?: RunStatus;
      leaseOwner?: string;
      endReason?: string;
      requireAllRead?: boolean;
    } = {},
  ): Promise<Run> {
    return this.knex.transaction(async trx => {
      const row = await trx<RunRow>('runs')
        .where({ id: runId })
        .forUpdate()
        .first();
      if (!row) throw new RunNotFound(runId);
      if (
        opts.leaseOwner !== undefined &&
        row.lease_owner !== opts.leaseOwner
      ) {
        throw new LeaseLost(runId);
      }
      if (opts.from !== undefined && row.status !== opts.from) {
        throw new InvalidRunTransition(row.status, to);
      }
      assertTransition(row.status, to);
      if (opts.requireAllRead) {
        // A query of its own, after the lock: it sees what an insert that held
        // the row before us committed (READ COMMITTED takes a snapshot for each
        // statement).
        const unread = await trx('items')
          .where({ session_id: row.session_id, run_id: runId })
          .andWhere({ kind: 'user_message' })
          .andWhere('seq', '>', row.read_up_to_seq)
          .first('seq');
        if (unread) throw new UnreadMessages(runId);
      }
      const nowIso = this.clock.now().toISOString();
      const changes: Partial<RunRow> = {
        status: to,
        lease_owner: null,
        lease_expires_at: null,
        waiting_since: to === 'waiting_approval' ? nowIso : null,
      };
      if (!isActiveStatus(to)) {
        changes.active_session_id = null;
        changes.ended_at = nowIso;
        changes.end_reason = opts.endReason ?? null;
      }
      await trx('runs').where({ id: runId }).update(changes);
      return toRun({ ...row, ...changes });
    });
  }

  async requestCancel(runId: string): Promise<boolean> {
    const count = await this.knex('runs')
      .where({ id: runId })
      .whereIn('status', ACTIVE)
      .update({ cancel_requested: true });
    return count > 0;
  }

  async expireStale(): Promise<string[]> {
    const nowDate = this.clock.now();
    const now = nowDate.toISOString();
    const leaseExpired = await this.knex('runs')
      .where({ status: 'running' })
      .andWhere('lease_expires_at', '<', now)
      .update({
        status: 'expired',
        active_session_id: null,
        lease_owner: null,
        lease_expires_at: null,
        waiting_since: null,
        ended_at: now,
        end_reason: 'lease_expired',
      })
      .returning('id');

    const approvalCutoff = new Date(
      nowDate.getTime() - this.approvalTimeoutSeconds * 1000,
    ).toISOString();
    const candidates = await this.knex<RunRow>('runs')
      .where({ status: 'waiting_approval' })
      .andWhere(builder =>
        builder
          .where('waiting_since', '<', approvalCutoff)
          .orWhere(fallback =>
            fallback
              .whereNull('waiting_since')
              .andWhere('started_at', '<', approvalCutoff),
          ),
      )
      .select('id');

    const approvalExpired: string[] = [];
    for (const candidate of candidates) {
      const expired = await this.knex.transaction(async trx => {
        // Lock the run row first (same runs -> items order as KnexItemLog):
        // if DecideApproval holds FOR SHARE to store the final approval, we
        // wait until it commits and then see the new decision below. If we
        // lock first, DecideApproval's append sees status === 'expired' and
        // fails with LeaseLost -> RunNotWaiting.
        const row = await trx<RunRow>('runs')
          .where({ id: candidate.id })
          .forUpdate()
          .first();
        if (!row || row.status !== 'waiting_approval') return false;
        const waitedSince = row.waiting_since ?? row.started_at;
        if (waitedSince >= approvalCutoff) return false;

        const itemRows = await trx<ItemRow>('items')
          .where({ session_id: row.session_id, run_id: row.id })
          .orderBy('seq', 'asc');
        const runItems = itemRows.map(toItem);
        const awaiting = callsAwaitingDecision(runItems, row.id);
        if (awaiting.length === 0) {
          // Every pending call already has a decision. If a decision was just
          // stored within the timeout window, let the caller's acquireLease
          // resume the run instead of racing to expire it.
          let latestApprovalAt: string | undefined;
          for (const item of runItems) {
            if (
              item.kind === 'approval' &&
              (latestApprovalAt === undefined ||
                item.createdAt > latestApprovalAt)
            ) {
              latestApprovalAt = item.createdAt;
            }
          }
          if (
            latestApprovalAt !== undefined &&
            latestApprovalAt >= approvalCutoff
          ) {
            return false;
          }
        }

        await trx('runs').where({ id: row.id }).update({
          status: 'expired',
          active_session_id: null,
          lease_owner: null,
          lease_expires_at: null,
          waiting_since: null,
          ended_at: now,
          end_reason: 'approval_timeout',
        });
        return true;
      });
      if (expired) approvalExpired.push(candidate.id);
    }

    return [...leaseExpired.map(row => row.id), ...approvalExpired];
  }

  /** The run of the fence, if its owner holds the lease and it is running. */
  private held(fence: RunFence) {
    return this.knex('runs').where({
      id: fence.runId,
      status: 'running',
      lease_owner: fence.leaseOwner,
    });
  }

  private timing() {
    return {
      clock: this.clock,
      ids: this.ids,
      leaseSeconds: this.leaseSeconds,
    };
  }
}
