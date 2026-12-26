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

import type { ChatDelegationStatus } from '@kwkevinchan/backstage-plugin-ai-chat-common';

/** The delegation still runs, or waits for something. */
export const ACTIVE_DELEGATION_STATUSES = [
  'queued',
  'running',
  'waiting_approval',
] as const satisfies readonly ChatDelegationStatus[];

/** The delegation ended. */
export const ENDED_DELEGATION_STATUSES = [
  'completed',
  'failed',
  'stopped',
  'cancelled',
  'timed_out',
  'expired',
] as const satisfies readonly ChatDelegationStatus[];

/** Whether a delegation with this status ended. */
export function hasDelegationEnded(status: ChatDelegationStatus): boolean {
  return ENDED_DELEGATION_STATUSES.some(ended => ended === status);
}
