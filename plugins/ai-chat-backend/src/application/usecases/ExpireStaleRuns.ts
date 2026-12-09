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

import type { Run, Session } from '../../domain';
import { notifyActivity, type ActivityNotifier } from '../notifyActivity';
import type { NotifyExpired } from '../notifyExpired';
import type { RunEnded } from '../runEnded';
import type {
  AuditLog,
  Logger,
  RunRepository,
  SessionRepository,
} from '../ports';

/**
 * Marks stale active runs as `expired` (H-04): running runs whose lease was
 * not renewed, and `waiting_approval` runs that waited past
 * `aiChat.approvalTimeoutSeconds`. The session and `runsPerUser` slot are
 * freed so the user can start a new run or resume a paused queue.
 *
 * Afterwards, in the background, it records an audit event for approval
 * timeouts, tells the owner of each session (via Signals and, when the
 * Notifications module is installed, Backstage Notifications, H-04a), and
 * runs the `onRunEnd` hooks of each run. `expireStale` returns a run only to
 * the call that changed it (on PostgreSQL a second backend sees the row is
 * no longer active), so the audit event, hooks and notifications run once,
 * on one backend.
 */
export class ExpireStaleRuns {
  constructor(
    private readonly deps: {
      runs: RunRepository;
      logger: Logger;
      notify?: ActivityNotifier;
      sessions?: Pick<SessionRepository, 'get'>;
      runEnded?: RunEnded;
      notifyExpired?: NotifyExpired;
      audit?: AuditLog;
    },
  ) {}

  /** Returns the ids of the runs that were marked. */
  async execute(): Promise<string[]> {
    const ids = await this.deps.runs.expireStale();
    if (ids.length > 0) {
      this.deps.logger.warn(
        `Marked ${ids.length} run(s) expired: lease or approval wait timed out`,
        { runIds: ids },
      );
      if (
        this.deps.notify ||
        this.deps.runEnded ||
        this.deps.notifyExpired ||
        this.deps.audit
      ) {
        void this.afterExpiry(ids);
      }
    }
    return ids;
  }

  private async afterExpiry(ids: string[]): Promise<void> {
    const { notify, logger, audit } = this.deps;
    const results = await Promise.allSettled(
      ids.map(id => this.deps.runs.get(id)),
    );
    const seen = new Set<string>();
    for (const result of results) {
      if (result.status === 'rejected') {
        logger.warn('Could not notify the activity of a session', {
          error: describe(result.reason),
        });
        continue;
      }
      const run = result.value;
      const firstForSession = !seen.has(run.sessionId);
      if (firstForSession) {
        seen.add(run.sessionId);
        if (notify) {
          notifyActivity(notify, logger, run.sessionId, 'idle');
        }
      }
      const session = await this.sessionOf(run);
      if (!session) continue;
      const isApprovalTimeout = run.endReason === 'approval_timeout';
      if (isApprovalTimeout && audit) {
        try {
          const span = await audit.begin({
            eventId: 'run-approval-timeout',
            actorRef: session.ownerRef,
            sessionId: session.id,
            runId: run.id,
          });
          await span.success();
        } catch (error) {
          logger.warn('Could not record an approval-timeout audit event', {
            runId: run.id,
            sessionId: session.id,
            error: describe(error),
          });
        }
      }
      if (firstForSession) {
        await this.deps.notifyExpired?.(
          session,
          isApprovalTimeout ? 'approval_timeout' : 'lease_expired',
        );
      }
      this.deps.runEnded?.({
        run,
        agentId: session.agentId,
        userRef: session.ownerRef,
      });
    }
  }

  /**
   * The session of the run, read once for the audit event, the notice and the
   * hooks. `undefined` when none of them needs it, or when it cannot be read.
   */
  private async sessionOf(run: Run): Promise<Session | undefined> {
    const { sessions, runEnded, notifyExpired, audit, logger } = this.deps;
    const needsAudit = Boolean(audit && run.endReason === 'approval_timeout');
    if (!sessions || (!runEnded && !notifyExpired && !needsAudit)) {
      return undefined;
    }
    try {
      return await sessions.get(run.sessionId);
    } catch (error) {
      logger.warn('Could not read the session of an expired run', {
        runId: run.id,
        sessionId: run.sessionId,
        error: describe(error),
      });
      return undefined;
    }
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
