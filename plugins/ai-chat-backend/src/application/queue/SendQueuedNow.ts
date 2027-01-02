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
  QueuedMessageNotFound,
  RunStillStopping,
  type Principal,
} from '../../domain';
import { assertNotDelegated } from '../delegation/checks';
import type {
  AccessControl,
  QueuedMessageRepository,
  RunRepository,
  SessionRepository,
} from '../ports';
import type { CancelRun } from '../run/CancelRun';
import type { RunHandle, RunSupervisor } from '../run/RunSupervisor';
import type { StartNextQueued } from '../run/StartNextQueued';
import { assertOwnerCanRead } from '../session/sessionRead';

const DEFAULT_STOP_TIMEOUT_MS = 5_000;
const POLL_MS = 100;

/**
 * "Send now" of a queued message: stops the run that goes on, the same way the
 * stop button does, and starts a run with that message.
 */
export class SendQueuedNow {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      access: Pick<AccessControl, 'canReadSession'>;
      queue: Pick<QueuedMessageRepository, 'list'>;
      runs: Pick<RunRepository, 'findActive'>;
      supervisor: Pick<RunSupervisor, 'waitForEnd'>;
      cancelRun: Pick<CancelRun, 'execute'>;
      startNext: Pick<StartNextQueued, 'assertCanSend' | 'execute'>;
      /** How long the run may take to stop. */
      stopTimeoutMs?: number;
    },
  ) {}

  /**
   * Throws `NotSessionOwner` (also when the principal may not stop the run),
   * `QueuedMessageNotFound` or `ImagesNotSupported` before anything is
   * stopped, and `RunStillStopping` when the run did not end in time. The
   * message stays in the queue when no run starts with it.
   */
  async execute(input: {
    principal: Principal;
    sessionId: string;
    queuedId: string;
  }): Promise<RunHandle> {
    const { principal, queuedId } = input;
    assertNotDelegated(principal);
    const { sessions, queue, runs, supervisor, cancelRun, startNext } =
      this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, principal);
    const message = (await queue.list(session.id)).find(m => m.id === queuedId);
    if (!message) throw new QueuedMessageNotFound(queuedId);
    await startNext.assertCanSend(session, message);

    const deadline =
      Date.now() + (this.deps.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS);
    const stopped = new Set<string>();
    for (;;) {
      // Another run may have begun meanwhile (the one before ended by itself
      // and the queue went on): "send now" stops that one too.
      const active = await runs.findActive(session.id);
      if (active) {
        if (!stopped.has(active.id)) {
          // The run that goes on may be the one the queue just started with
          // this very message: that one is not stopped.
          const waiting = await queue.list(session.id);
          if (!waiting.some(m => m.id === queuedId)) {
            throw new QueuedMessageNotFound(queuedId);
          }
          stopped.add(active.id);
          await cancelRun.execute({
            principal,
            sessionId: session.id,
            runId: active.id,
          });
        }
        await supervisor.waitForEnd(
          active.id,
          Math.max(0, deadline - Date.now()),
        );
      }
      if (!(await runs.findActive(session.id))) {
        const started = await startNext.execute({
          principal,
          sessionId: session.id,
          queuedId,
        });
        if (started) return started.run;
      }
      if (Date.now() >= deadline) throw new RunStillStopping(session.id);
      await new Promise(resolve => setTimeout(resolve, POLL_MS));
    }
  }
}
