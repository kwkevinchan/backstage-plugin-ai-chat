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

import type { HarnessEvent, RunOutcome } from '@kwkevinchan/ai-chat-harness';
import type { RunTransitionTarget, SessionActivity } from '../ports';

/**
 * What the subscribers get: the original error of a failure or of a failed
 * summary stays out (it can hold text of the provider); the log has it.
 */
export function forSubscribers(event: HarnessEvent): HarnessEvent {
  if (event.type === 'summary.failed') return { type: 'summary.failed' };
  if (event.type === 'run.ended' && event.outcome.status === 'failed') {
    const { message, reason } = event.outcome;
    return {
      type: 'run.ended',
      outcome: {
        status: 'failed',
        message,
        ...(reason !== undefined && { reason }),
      },
    };
  }
  return event;
}

/** What the owner is told about a run that ended with `outcome`. */
export function activityOf(outcome: RunOutcome): SessionActivity {
  switch (outcome.status) {
    case 'completed':
      return 'replied';
    case 'waiting_approval':
      return 'waiting_approval';
    case 'cancelled':
    case 'failed':
      return 'idle';
    default:
      return outcome satisfies never;
  }
}

/** The status and the end reason that `outcome` gives the run. */
export function statusOf(outcome: RunOutcome): [RunTransitionTarget, string?] {
  switch (outcome.status) {
    case 'completed':
      return ['completed', outcome.endReason];
    case 'waiting_approval':
      return ['waiting_approval'];
    case 'cancelled':
      return ['cancelled', 'user'];
    case 'failed':
      return [
        'failed',
        outcome.reason !== undefined ? `model_${outcome.reason}` : 'error',
      ];
    default:
      return outcome satisfies never;
  }
}
