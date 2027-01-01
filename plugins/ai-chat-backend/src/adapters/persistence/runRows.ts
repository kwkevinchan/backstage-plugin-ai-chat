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

import type {
  Clock,
  IdGenerator,
  ReasoningEffort,
  RunStatus,
} from '@kwkevinchan/ai-chat-harness';
import type { Knex } from 'knex';
import { isPostgres } from './postgres';
import {
  DEFAULT_APPROVAL_TIMEOUT_SECONDS,
  TooManyActiveRuns,
  type LeasedRun,
  type Run,
  type RunPolicy,
} from '../../domain';

/*
 * The steps that more than one repository takes inside a transaction are in
 * this file, `itemRows.ts` and `attachmentRows.ts`; the order of the locks
 * below holds for all three. A run starts in `KnexRunRepository` and in
 * `KnexQueuedMessageRepository.startNext`, and items are written by
 * `KnexItemLog.append` and by `startNext`. A
 * transaction that needs a run takes it first, and with the strongest lock it
 * will need (never a shared lock that it raises later). Then it takes the row
 * of the session (`UPDATE`, or `FOR NO KEY UPDATE`): a transaction that
 * touches `sessions`, `items` or `queued_messages` holds that row, so those
 * transactions of one session go one after the other and none waits for a
 * table while another holds it (architecture, "Database").
 */

export type RunRow = {
  id: string;
  session_id: string;
  parent_run_id: string | null;
  model_id: string | null;
  reasoning_effort: ReasoningEffort | null;
  status: RunStatus;
  active_session_id: string | null;
  lease_owner: string | null;
  lease_expires_at: string | null;
  waiting_since: string | null;
  steps_used: number;
  tool_calls_used: number;
  read_up_to_seq: number;
  elapsed_seconds: number;
  input_tokens: number | null;
  last_input_tokens: number | null;
  output_tokens: number | null;
  cached_input_tokens: number | null;
  cache_write_tokens: number | null;
  cancel_requested: boolean | number;
  policy?: string | null;
  end_reason: string | null;
  started_at: string;
  ended_at: string | null;
};

/** The row of a new run: `running`, active in its session, with a lease. */
export function newRunRow(
  deps: { clock: Clock; ids: IdGenerator; leaseSeconds: number },
  sessionId: string,
  opts?: {
    modelId?: string;
    reasoningEffort?: ReasoningEffort;
    policy?: RunPolicy;
  },
): RunRow {
  const now = deps.clock.now();
  return {
    id: deps.ids.next(),
    session_id: sessionId,
    parent_run_id: null,
    model_id: opts?.modelId ?? null,
    reasoning_effort: opts?.reasoningEffort ?? null,
    status: 'running',
    active_session_id: sessionId,
    lease_owner: deps.ids.next(),
    lease_expires_at: leaseEnd(now, deps.leaseSeconds),
    waiting_since: null,
    steps_used: 0,
    tool_calls_used: 0,
    read_up_to_seq: 0,
    elapsed_seconds: 0,
    input_tokens: null,
    last_input_tokens: null,
    output_tokens: null,
    cached_input_tokens: null,
    cache_write_tokens: null,
    cancel_requested: false,
    ...(opts?.policy !== undefined && { policy: JSON.stringify(opts.policy) }),
    end_reason: null,
    started_at: now.toISOString(),
    ended_at: null,
  };
}

/** Runs one user may have going on at the same time, by default (P-05). */
export const DEFAULT_RUNS_PER_USER = 3;

export { DEFAULT_APPROVAL_TIMEOUT_SECONDS };

/**
 * Inserts the row of a new run, in the transaction of the caller, once the
 * owner of its session has fewer than `runsPerUser` active runs in other
 * sessions (P-05). A run of the same session is left to the unique index on
 * `active_session_id` (`RunAlreadyActive`). Throws `TooManyActiveRuns`.
 *
 * Two transactions that start runs of one user at the same time must count
 * one after the other. PostgreSQL takes a transaction advisory lock on the
 * owner first: it is the first lock of the transaction, and no other
 * transaction takes it, so it adds no cycle to the order of the row locks.
 * SQLite has one connection, so its transactions already go one at a time.
 */
export async function insertRun(
  trx: Knex.Transaction,
  row: RunRow,
  runsPerUser: number,
): Promise<void> {
  const session = await trx('sessions')
    .where({ id: row.session_id })
    .first<{ owner_ref: string } | undefined>('owner_ref');
  if (session) {
    if (isPostgres(trx)) {
      await trx.raw('select pg_advisory_xact_lock(hashtext(?))', [
        `ai-chat:runs:${session.owner_ref}`,
      ]);
    }
    const [{ count }] = await trx('runs')
      .join('sessions', 'sessions.id', 'runs.session_id')
      .where('sessions.owner_ref', session.owner_ref)
      .whereNot('runs.session_id', row.session_id)
      .whereNull('runs.parent_run_id')
      .whereIn('runs.status', ['running', 'waiting_approval'])
      .count<{ count: number | string }[]>({ count: '*' });
    if (Number(count) >= runsPerUser) {
      throw new TooManyActiveRuns(runsPerUser);
    }
  }
  await trx('runs').insert(row);
}

export function leaseEnd(from: Date, leaseSeconds: number): string {
  return new Date(from.getTime() + leaseSeconds * 1000).toISOString();
}

export function toRun(row: RunRow): Run {
  return {
    id: row.id,
    sessionId: row.session_id,
    ...(row.parent_run_id !== null && { parentRunId: row.parent_run_id }),
    ...(row.model_id !== null && { modelId: row.model_id }),
    ...(row.reasoning_effort !== null && {
      reasoningEffort: row.reasoning_effort,
    }),
    status: row.status,
    ...(row.policy && { policy: JSON.parse(row.policy) as RunPolicy }),
    ...(row.waiting_since && { waitingSince: row.waiting_since }),
    ...(row.lease_owner !== null && { leaseOwner: row.lease_owner }),
    ...(row.lease_expires_at !== null && {
      leaseExpiresAt: row.lease_expires_at,
    }),
    usage: {
      stepsUsed: row.steps_used,
      toolCallsUsed: row.tool_calls_used,
      elapsedSeconds: row.elapsed_seconds,
      ...(row.input_tokens !== null && { inputTokens: row.input_tokens }),
      ...(row.output_tokens !== null && { outputTokens: row.output_tokens }),
      ...(row.last_input_tokens !== null && {
        lastInputTokens: row.last_input_tokens,
      }),
      ...(row.cached_input_tokens !== null && {
        cachedInputTokens: row.cached_input_tokens,
      }),
      ...(row.cache_write_tokens !== null && {
        cacheWriteTokens: row.cache_write_tokens,
      }),
    },
    cancelRequested: Boolean(row.cancel_requested),
    ...(row.end_reason !== null && { endReason: row.end_reason }),
    startedAt: row.started_at,
    ...(row.ended_at !== null && { endedAt: row.ended_at }),
  };
}

export function leased(run: Run): LeasedRun {
  if (run.leaseOwner === undefined) {
    throw new Error(`Run ${run.id} has no lease owner`);
  }
  return { ...run, fence: { runId: run.id, leaseOwner: run.leaseOwner } };
}
