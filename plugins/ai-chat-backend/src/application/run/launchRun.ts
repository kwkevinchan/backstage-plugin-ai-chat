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

import type { LeasedRun } from '../../domain';
import { auditFailureReason } from '../auditFailure';
import type { AuditLog, AuditSpan, Logger, RunRepository } from '../ports';
import { abandonRun } from './abandonRun';
import type { ActivityNotifier } from './notifyActivity';
import type { RunSlot } from './runSlots';
import type { LaunchRequest, RunHandle, RunSupervisor } from './RunSupervisor';

type RecordStart = (event: Parameters<AuditLog['begin']>[0]) => Promise<void>;

/**
 * Prepares and starts the loop of `run`, which the session already has. When
 * that fails, the run is ended as `not_started` and the error is passed on.
 *
 * `prepare` does what is left before the loop, in the order its caller needs,
 * and records the start with `recordStart`. A failed record stops the run: no
 * run starts that the audit log does not know. A failure before `recordStart`
 * leaves nothing in the audit log.
 */
export async function launchRun(
  deps: {
    runs: RunRepository;
    supervisor: RunSupervisor;
    audit: AuditLog;
    notify?: ActivityNotifier;
    logger?: Logger;
  },
  run: LeasedRun,
  slot: RunSlot,
  prepare: (recordStart: RecordStart) => Promise<LaunchRequest>,
  opts: {
    /** Ends the run also when the audit log does not take the failure. */
    endWithoutAudit?: boolean;
  } = {},
): Promise<RunHandle> {
  const { runs, supervisor, audit, notify, logger } = deps;
  const abandon = () => abandonRun(runs, run, { notify, logger });
  let span: AuditSpan | undefined;
  try {
    const request = await prepare(async event => {
      span = await audit.begin(event);
    });
    const handle = supervisor.launch(run, request, { slot });
    // The run is going on now: a failed record is only a log line, as ending
    // the run for it would kill work that has started.
    try {
      await span?.success();
    } catch (error) {
      logger?.warn('Could not record the start of a run', {
        runId: run.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return handle;
  } catch (error) {
    try {
      await span?.fail(auditFailureReason(error));
    } catch (auditError) {
      if (opts.endWithoutAudit) await abandon();
      throw auditError;
    }
    await abandon();
    throw error;
  }
}
