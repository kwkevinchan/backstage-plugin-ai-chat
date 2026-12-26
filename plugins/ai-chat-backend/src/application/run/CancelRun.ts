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

import { NotSessionOwner, RunNotFound, type Principal } from '../../domain';
import { cancelWaitingRun } from './cancelWaitingRun';
import type { ActivityNotifier } from './notifyActivity';
import type { RunEnded } from './runEnded';
import type { RunSupervisor } from './RunSupervisor';
import { authorizeRead } from '../session/sessionRead';
import type {
  AccessControl,
  AuditLog,
  Logger,
  RunCancelSignal,
  RunRepository,
  SessionRepository,
  ShareRepository,
} from '../ports';
import { auditFailureReason } from '../auditFailure';

/**
 * The user stops a run (H-06). The results that are stored stay. Who may is
 * `ai-chat.run.cancel` (D-38): by default the owner only.
 */
export class CancelRun {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      runs: RunRepository;
      shares: ShareRepository;
      access: AccessControl;
      supervisor: RunSupervisor;
      audit: AuditLog;
      notify?: ActivityNotifier;
      logger?: Logger;
      runEnded?: RunEnded;
      /**
       * Tells the other replicas. A failure is logged: the request is already
       * stored, and the heartbeat of the replica that runs the loop finds it.
       */
      cancelSignal?: RunCancelSignal;
    },
  ) {}

  /**
   * Asks the run to stop and returns at once. Returns `false` when the run
   * has ended already.
   *
   * The request is stored, so the backend that runs the loop sees it at its
   * next heartbeat. On PostgreSQL the signal tells that backend at once. A
   * loop in this process stops now. A run that waits for an approval has no
   * loop: it is cancelled here. A loop that finds the request only after it
   * wrote `waiting_approval` cancels the run itself (`RunSupervisor`).
   *
   * Throws `NotSessionOwner` when the principal may not read the session,
   * or may read it but not stop its run, the same as for a session that
   * does not exist.
   *
   * Both ways are one `run-cancel` event. A run that has ended already fails
   * the event: nothing was stopped.
   */
  async execute(input: {
    principal: Principal;
    sessionId: string;
    runId: string;
  }): Promise<boolean> {
    const { runs, access, supervisor, audit } = this.deps;
    const { session, shares } = await authorizeRead(
      this.deps,
      input.sessionId,
      input.principal,
    );
    if (
      !(await access.canCancelRun({
        session,
        principal: input.principal,
        shares,
      }))
    ) {
      throw new NotSessionOwner(session.id);
    }
    const run = await runs.get(input.runId);
    if (run.sessionId !== session.id) throw new RunNotFound(input.runId);

    const span = await audit.begin({
      eventId: 'run-cancel',
      actorRef: input.principal.userRef,
      sessionId: session.id,
      runId: run.id,
    });
    try {
      if (!(await runs.requestCancel(run.id))) {
        await span.fail('The run has ended');
        return false;
      }
      supervisor.cancel(run.id);
      // The row is stored. Announcing it must not fail the cancel: the
      // heartbeat still finds the request when this throws or rejects.
      await this.announce(run.id);
      // A loop that stopped now may still be writing `waiting_approval`: look
      // at the status after the request, whoever runs the loop.
      if ((await runs.get(run.id)).status === 'waiting_approval') {
        // A decision that resumed the run since it was read leaves it to its
        // loop, which has the cancel request and stops itself.
        await cancelWaitingRun(this.deps, session, run.id, 'user');
      }
    } catch (error) {
      await span.fail(auditFailureReason(error));
      throw error;
    }
    await span.success();
    return true;
  }

  /** Tells other replicas. Swallows a failure: the request is already stored. */
  private async announce(runId: string): Promise<void> {
    const signal = this.deps.cancelSignal;
    if (!signal) return;
    try {
      await signal.notify(runId);
    } catch (error) {
      this.deps.logger?.warn('Could not announce the cancel of a run', {
        runId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
