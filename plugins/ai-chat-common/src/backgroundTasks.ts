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

import type { AsyncTaskSnapshot } from './asyncTask';
import type { ChatDelegationSummary, DelegationDraft } from './delegation';

/** The states of a background task, over all its kinds. @public */
export const BACKGROUND_TASK_STATUSES = [
  'pending_confirm',
  'running',
  'waiting_approval',
  'completed',
  'failed',
  'stopped',
] as const;

/** @public */
export type BackgroundTaskStatus = (typeof BACKGROUND_TASK_STATUSES)[number];

/** What every background task has. @public */
export interface BackgroundTaskBase {
  /** The draft id, the delegation id or the task id. */
  id: string;
  /** The conversation that the task belongs to. */
  sessionId: string;
  /** Its title, or the start of its first message. */
  sessionTitle?: string;
  /** The goal of a delegation, or the name of the source of an async task. */
  title: string;
  status: BackgroundTaskStatus;
  createdAt: string;
  updatedAt: string;
  /** From `createdAt` to now, or to the last change once the task ended. */
  elapsedMs: number;
}

/**
 * One entry of `GET /background-tasks`: a plan that waits for confirmation, a
 * delegation or an async task.
 *
 * @public
 */
export type BackgroundTaskItem = BackgroundTaskBase &
  (
    | { kind: 'delegation_draft'; draft: DelegationDraft }
    | { kind: 'delegation'; delegation: ChatDelegationSummary }
    | { kind: 'async_task'; asyncTask: AsyncTaskSnapshot }
  );

/**
 * How many background tasks wait or run, whatever the status filter of the
 * request.
 *
 * @public
 */
export interface BackgroundTaskCounts {
  pendingConfirm: number;
  running: number;
  waitingApproval: number;
  /** `pendingConfirm + running + waitingApproval`. */
  totalAttention: number;
}

/** Response of `GET /background-tasks`. @public */
export interface BackgroundTaskList {
  counts: BackgroundTaskCounts;
  items: BackgroundTaskItem[];
}
