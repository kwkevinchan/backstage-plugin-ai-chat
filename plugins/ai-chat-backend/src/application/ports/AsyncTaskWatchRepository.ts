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

import type { AsyncTaskTerminalStatus } from '@kwkevinchan/backstage-plugin-ai-chat-common';

/**
 * One dispatched async task tracked by the background watchdog. Contains only
 * identifiers, routing metadata, timestamps, and terminal status — never task
 * content such as summaries, errors, awaited payloads, or artifacts.
 */
export type AsyncTaskWatch = {
  sessionId: string;
  taskId: string;
  sourceId: string;
  ownerRef: string;
  ids: Record<string, string>;
  /** ISO 8601. */
  dispatchedAt: string;
  /** ISO 8601. */
  lastCheckedAt?: string;
  /** ISO 8601. */
  nextCheckAt: string;
  /** Number of consecutive status-check failures for exponential backoff. */
  consecutiveFailures?: number;
  terminalStatus?: AsyncTaskTerminalStatus;
  /** ISO 8601. */
  notifiedAt?: string;
  /** ISO 8601. Reserved for downstream summary progress tracking. */
  summarizedAt?: string;
};

/** Persistence port for the background async-task watchdog. */
export interface AsyncTaskWatchRepository {
  /**
   * Records a dispatched task, replacing any existing watch row for the same
   * `(sessionId, taskId)` so a re-dispatched task gets a fresh `dispatchedAt`
   * and cleared notification state.
   */
  recordDispatch(input: {
    sessionId: string;
    taskId: string;
    sourceId: string;
    ownerRef: string;
    ids: Record<string, string>;
    dispatchedAt: string;
    nextCheckAt: string;
  }): Promise<void>;

  /** Returns unnotified watches whose `nextCheckAt <= now`, oldest first. */
  listDue(input: { now: string; limit: number }): Promise<AsyncTaskWatch[]>;

  /**
   * Advances `lastCheckedAt` and `nextCheckAt` (and optionally updates `ids`,
   * e.g. after a workflow continue-as-new, and `consecutiveFailures`) for a
   * specific dispatch when it has not yet been notified.
   */
  scheduleNextCheck(input: {
    sessionId: string;
    taskId: string;
    dispatchedAt: string;
    checkedAt: string;
    nextCheckAt: string;
    ids?: Record<string, string>;
    consecutiveFailures?: number;
  }): Promise<void>;

  /**
   * Conditionally marks a specific dispatch as notified
   * (`WHERE dispatched_at = ? AND notified_at IS NULL`). Returns `true` only to
   * the caller that won the transition so concurrent backend replicas emit at
   * most one notification and a stale poll cannot claim a newer re-dispatch.
   */
  claimNotification(input: {
    sessionId: string;
    taskId: string;
    dispatchedAt: string;
    status: AsyncTaskTerminalStatus;
    notifiedAt: string;
  }): Promise<boolean>;

  /**
   * Removes a watch row matching `(sessionId, taskId, dispatchedAt)` (for
   * example, an orphan past its grace period).
   */
  delete(
    sessionId: string,
    taskId: string,
    dispatchedAt: string,
  ): Promise<void>;

  /** Removes unnotified watches dispatched strictly before `cutoffIso`. */
  deleteExpired(cutoffIso: string): Promise<number>;

  /** Removes all watch rows (used when the watchdog is disabled). */
  deleteAll(): Promise<number>;
}
