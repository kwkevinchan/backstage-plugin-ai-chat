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

import type { ModelCatalog } from '../models/ModelCatalog';
import type { Clock, ItemLog } from '@kwkevinchan/ai-chat-harness';
import {
  callsAwaitingDecision,
  ShuttingDown,
  type Principal,
  type Run,
  type Session,
} from '../../domain';
import { buildRunRequest, type RunSettings } from './buildRunRequest';
import { notifyActivity, type ActivityNotifier } from './notifyActivity';
import type { RunEnded } from './runEnded';
import type { RunSlot } from './runSlots';
import type { RunHandle, RunSupervisor } from './RunSupervisor';
import type { AgentCatalog, Logger, RunRepository } from '../ports';

/**
 * Carries a run on when it waits for an approval and every call that needs one
 * has a decision. Of any number of callers at the same time (any backend), the
 * one that gets the lease starts the loop; the others get `undefined`, as does
 * a caller whose run still has calls to decide.
 *
 * Throws `ShuttingDown` when this backend takes no new loop, and
 * `BackendBusy` when it runs as many runs as it may: the decisions are stored
 * and the run stays `waiting_approval`, so another request (on any backend)
 * can carry it on. The loop uses the credentials of `principal`.
 */
export async function resumeIfDecided(
  deps: {
    runs: RunRepository;
    items: ItemLog;
    supervisor: RunSupervisor;
    agents: AgentCatalog;
    models: ModelCatalog;
    clock: Clock;
    settings: RunSettings;
    notify?: ActivityNotifier;
    logger?: Logger;
    runEnded?: RunEnded;
  },
  input: {
    session: Session;
    run: Run;
    principal: Principal;
    page?: { path: string; entityRef?: string };
  },
): Promise<RunHandle | undefined> {
  const { items, supervisor } = deps;
  const { session, run } = input;
  if (run.status !== 'waiting_approval') return undefined;
  const log = await items.read(session.id);
  if (callsAwaitingDecision(log, run.id).length > 0) return undefined;
  const slot = supervisor.reserve();
  try {
    return await carryOn(deps, input, log, slot);
  } finally {
    // Nothing once the loop took the place over.
    slot.release();
  }
}

async function carryOn(
  deps: Parameters<typeof resumeIfDecided>[0],
  input: Parameters<typeof resumeIfDecided>[1],
  log: Awaited<ReturnType<ItemLog['read']>>,
  slot: RunSlot,
): Promise<RunHandle | undefined> {
  const { runs, agents, models, clock, settings } = deps;
  const { session, run, principal, page } = input;
  const leased = await runs.acquireLease(run.id);
  if (!leased) return undefined;
  try {
    const request = await buildRunRequest(
      { agents, models, clock, settings },
      { session, run: leased, principal, page },
    );
    const initialSeq = log
      .filter(item => item.runId === run.id)
      .reduce((max, item) => Math.max(max, item.seq), 0);
    return deps.supervisor.launch(leased, request, { initialSeq, slot });
  } catch (error) {
    try {
      if (error instanceof ShuttingDown) {
        // Not a failure of the run: put it back, every decision stays.
        await runs.transition(leased.id, 'waiting_approval', {
          leaseOwner: leased.fence.leaseOwner,
        });
      } else {
        const failed = await runs.transition(leased.id, 'failed', {
          leaseOwner: leased.fence.leaseOwner,
          endReason: 'not_started',
        });
        notifyActivity(deps.notify, deps.logger, session.id, 'idle');
        // The run had steps before it waited for the approval: it ends here.
        deps.runEnded?.({
          run: failed,
          agentId: session.agentId,
          userRef: session.ownerRef,
        });
      }
    } catch {
      // The lease expiry (ExpireStaleRuns) ends it.
    }
    throw error;
  }
}
