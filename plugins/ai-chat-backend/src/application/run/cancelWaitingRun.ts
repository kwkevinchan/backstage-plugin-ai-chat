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

import { InvalidRunTransition } from '@kwkevinchan/ai-chat-harness';
import type { Session } from '../../domain';
import { notifyActivity, type ActivityNotifier } from './notifyActivity';
import type { RunEnded } from './runEnded';
import type { Logger, RunRepository } from '../ports';

/**
 * Cancels a run that waits for an approval: it has no loop, so the host ends
 * it. Tells the owner that the session is idle and calls the `onRunEnd`
 * hooks. Returns `false`, and changes nothing, when the run no longer waits:
 * it ended, or a decision resumed it since it was read.
 */
export async function cancelWaitingRun(
  deps: {
    runs: RunRepository;
    notify?: ActivityNotifier;
    logger?: Logger;
    runEnded?: RunEnded;
  },
  session: Pick<Session, 'id' | 'agentId' | 'ownerRef'>,
  runId: string,
  endReason: string,
): Promise<boolean> {
  try {
    const cancelled = await deps.runs.transition(runId, 'cancelled', {
      from: 'waiting_approval',
      endReason,
    });
    notifyActivity(deps.notify, deps.logger, session.id, 'idle');
    deps.runEnded?.({
      run: cancelled,
      agentId: session.agentId,
      userRef: session.ownerRef,
    });
    return true;
  } catch (error) {
    if (!(error instanceof InvalidRunTransition)) throw error;
    return false;
  }
}
