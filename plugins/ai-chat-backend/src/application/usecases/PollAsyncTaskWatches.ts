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
  isTerminalAsyncTaskStatus,
  type AsyncTaskStatus,
  type AsyncTaskTerminalStatus,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { Clock, ItemLog } from '@kwkevinchan/ai-chat-harness';
import { latestAsyncTask } from '../asyncTaskNotes';
import { DEFAULT_NOTIFICATION_LINK_PATH } from '../notifyExpired';
import type {
  AsyncTaskNotifier,
  AsyncTaskWatch,
  AsyncTaskWatchRepository,
  AuditLog,
  Logger,
  Notifier,
  SessionRepository,
} from '../ports';

export const DEFAULT_WATCHDOG_ENABLED = true;
export const DEFAULT_WATCHDOG_INTERVAL_SECONDS = 30;
export const DEFAULT_WATCHDOG_BATCH_SIZE = 20;
export const DEFAULT_WATCHDOG_MAX_BACKOFF_SECONDS = 300;
export const DEFAULT_WATCHDOG_ORPHAN_GRACE_SECONDS = 600;
export const DEFAULT_WATCHDOG_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const SERVICE_ACTOR_REF = 'service:ai-chat';

export type AsyncTaskWatchdogSettings = {
  enabled: boolean;
  intervalSeconds: number;
  batchSize: number;
  maxBackoffSeconds: number;
  orphanGraceSeconds: number;
  maxAgeSeconds: number;
};

/**
 * Minimal status result returned by the watchdog checker. Carries only status
 * and optional updated plain-string identifiers (e.g. a new `runId` after
 * Temporal continue-as-new) — never task payload content.
 */
export type AsyncTaskStatusCheckResult = {
  status: AsyncTaskStatus;
  ids?: Record<string, string>;
};

function sameStringRecord(
  a: Record<string, string>,
  b: Record<string, string>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

/**
 * Checks due async-task watches using the backend's own service identity and
 * emits at-most-once completion signals and notifications when a task reaches
 * a terminal status (`completed`, `failed`, or `canceled`).
 *
 * Never writes to `ItemLog` and never stores, emits, or logs task content
 * (summaries, errors, awaited payloads, or artifacts).
 */
export class PollAsyncTaskWatches {
  private readonly linkPath: string;
  private readonly settings: AsyncTaskWatchdogSettings;

  constructor(
    private readonly deps: {
      watches: AsyncTaskWatchRepository;
      items: Pick<ItemLog, 'read'>;
      sessions: Pick<SessionRepository, 'get'>;
      checkStatus: (
        watch: AsyncTaskWatch,
        signal: AbortSignal,
      ) => Promise<AsyncTaskStatus | AsyncTaskStatusCheckResult | undefined>;
      notifier: Pick<Notifier, 'notifyAsyncTask'>;
      asyncTaskNotifier: AsyncTaskNotifier;
      audit: AuditLog;
      clock: Clock;
      logger: Logger;
      linkPath?: string;
      statusTimeoutMs?: (sourceId: string) => number | undefined;
      settings?: Partial<AsyncTaskWatchdogSettings>;
      /** Optional hook invoked at the start of a tick (e.g. to clear per-tick caches). */
      beginTick?: () => void;
      /**
       * Called once when a task ends and this tick claimed its notification.
       * A failure is logged and does not stop the notification.
       */
      onTerminal?: (watch: AsyncTaskWatch) => Promise<void>;
      /**
       * Called when a watch is dropped without a notification: the user
       * already saw the end of the task, or the task is no longer found.
       */
      onUnreported?: (watch: AsyncTaskWatch) => Promise<void>;
    },
  ) {
    this.linkPath = deps.linkPath ?? DEFAULT_NOTIFICATION_LINK_PATH;
    this.settings = {
      enabled: deps.settings?.enabled ?? DEFAULT_WATCHDOG_ENABLED,
      intervalSeconds:
        deps.settings?.intervalSeconds ?? DEFAULT_WATCHDOG_INTERVAL_SECONDS,
      batchSize: deps.settings?.batchSize ?? DEFAULT_WATCHDOG_BATCH_SIZE,
      maxBackoffSeconds:
        deps.settings?.maxBackoffSeconds ??
        DEFAULT_WATCHDOG_MAX_BACKOFF_SECONDS,
      orphanGraceSeconds:
        deps.settings?.orphanGraceSeconds ??
        DEFAULT_WATCHDOG_ORPHAN_GRACE_SECONDS,
      maxAgeSeconds:
        deps.settings?.maxAgeSeconds ?? DEFAULT_WATCHDOG_MAX_AGE_SECONDS,
    };
  }

  async execute(): Promise<{ checked: number; notified: number }> {
    this.deps.beginTick?.();
    const now = this.deps.clock.now();
    const nowIso = now.toISOString();

    const cutoff = new Date(
      now.getTime() - this.settings.maxAgeSeconds * 1000,
    ).toISOString();
    await this.deps.watches.deleteExpired(cutoff);

    const due = await this.deps.watches.listDue({
      now: nowIso,
      limit: this.settings.batchSize,
    });
    if (due.length === 0) {
      return { checked: 0, notified: 0 };
    }

    let checked = 0;
    let notified = 0;
    for (const watch of due) {
      try {
        checked += 1;
        const sent = await this.processOne(watch, now, nowIso);
        if (sent) notified += 1;
      } catch (error) {
        this.deps.logger.warn('async task watchdog item failed', {
          sessionId: watch.sessionId,
          taskId: watch.taskId,
          sourceId: watch.sourceId,
          reason: error instanceof Error ? error.name : 'failed',
        });
        const nextFailures = (watch.consecutiveFailures ?? 0) + 1;
        try {
          await this.deps.watches.scheduleNextCheck({
            sessionId: watch.sessionId,
            taskId: watch.taskId,
            dispatchedAt: watch.dispatchedAt,
            checkedAt: nowIso,
            nextCheckAt: this.failureBackoffIso(nextFailures, now),
            consecutiveFailures: nextFailures,
          });
        } catch (rescheduleError) {
          this.deps.logger.warn('async task watchdog reschedule failed', {
            sessionId: watch.sessionId,
            taskId: watch.taskId,
            sourceId: watch.sourceId,
            reason:
              rescheduleError instanceof Error
                ? rescheduleError.name
                : 'failed',
          });
        }
      }
    }
    return { checked, notified };
  }

  private async processOne(
    watch: AsyncTaskWatch,
    now: Date,
    nowIso: string,
  ): Promise<boolean> {
    const timeoutMs = this.deps.statusTimeoutMs?.(watch.sourceId) ?? 1500;
    const signal = AbortSignal.timeout(Math.max(100, timeoutMs));
    const checked = await this.deps.checkStatus(watch, signal);
    const status = typeof checked === 'string' ? checked : checked?.status;
    const refreshedIds =
      typeof checked === 'object' && checked !== null ? checked.ids : undefined;
    const updatedIds =
      refreshedIds &&
      Object.keys(refreshedIds).length > 0 &&
      !sameStringRecord(watch.ids, refreshedIds)
        ? refreshedIds
        : undefined;

    this.deps.logger.debug?.('async task watchdog checked', {
      sessionId: watch.sessionId,
      taskId: watch.taskId,
      sourceId: watch.sourceId,
      status: status ?? 'unavailable',
    });

    if (!status) {
      const nextFailures = (watch.consecutiveFailures ?? 0) + 1;
      await this.deps.watches.scheduleNextCheck({
        sessionId: watch.sessionId,
        taskId: watch.taskId,
        dispatchedAt: watch.dispatchedAt,
        checkedAt: nowIso,
        nextCheckAt: this.failureBackoffIso(nextFailures, now),
        consecutiveFailures: nextFailures,
      });
      return false;
    }

    if (!isTerminalAsyncTaskStatus(status)) {
      await this.deps.watches.scheduleNextCheck({
        sessionId: watch.sessionId,
        taskId: watch.taskId,
        dispatchedAt: watch.dispatchedAt,
        checkedAt: nowIso,
        nextCheckAt: this.nextCheckIso(watch, now),
        consecutiveFailures: 0,
        ...(updatedIds !== undefined && { ids: updatedIds }),
      });
      return false;
    }

    const terminalStatus = status as AsyncTaskTerminalStatus;
    const sessionItems = await this.deps.items.read(watch.sessionId);
    const latest = latestAsyncTask(sessionItems, watch.taskId);

    if (!latest) {
      const dispatchedMs = Date.parse(watch.dispatchedAt);
      const ageMs = Number.isFinite(dispatchedMs)
        ? now.getTime() - dispatchedMs
        : this.settings.orphanGraceSeconds * 1000;
      if (ageMs >= this.settings.orphanGraceSeconds * 1000) {
        await this.deps.watches.delete(
          watch.sessionId,
          watch.taskId,
          watch.dispatchedAt,
        );
        await this.runHook('unreported', this.deps.onUnreported, watch);
      } else {
        await this.deps.watches.scheduleNextCheck({
          sessionId: watch.sessionId,
          taskId: watch.taskId,
          dispatchedAt: watch.dispatchedAt,
          checkedAt: nowIso,
          nextCheckAt: this.nextCheckIso(watch, now),
          consecutiveFailures: 0,
          ...(updatedIds !== undefined && { ids: updatedIds }),
        });
      }
      return false;
    }

    // If a run already recorded a terminal note in ItemLog, mark handled silently.
    if (isTerminalAsyncTaskStatus(latest.status)) {
      await this.deps.watches.claimNotification({
        sessionId: watch.sessionId,
        taskId: watch.taskId,
        dispatchedAt: watch.dispatchedAt,
        status: latest.status as AsyncTaskTerminalStatus,
        notifiedAt: nowIso,
      });
      await this.runHook('unreported', this.deps.onUnreported, watch);
      return false;
    }

    const claimed = await this.deps.watches.claimNotification({
      sessionId: watch.sessionId,
      taskId: watch.taskId,
      dispatchedAt: watch.dispatchedAt,
      status: terminalStatus,
      notifiedAt: nowIso,
    });
    if (!claimed) {
      return false;
    }
    await this.runHook(
      'terminal',
      this.deps.onTerminal,
      updatedIds ? { ...watch, ids: updatedIds } : watch,
    );

    const span = await this.deps.audit.begin({
      eventId: 'async-task-terminal',
      actorRef: SERVICE_ACTOR_REF,
      onBehalfOf: watch.ownerRef,
      sessionId: watch.sessionId,
      taskId: watch.taskId,
      sourceId: watch.sourceId,
      status: terminalStatus,
    });

    try {
      await this.deps.notifier.notifyAsyncTask?.({
        ownerRef: watch.ownerRef,
        sessionId: watch.sessionId,
        taskId: watch.taskId,
        status: terminalStatus,
      });

      const session = await this.deps.sessions
        .get(watch.sessionId)
        .catch(() => undefined);
      if (session) {
        await this.deps.asyncTaskNotifier.notifyAsyncTask({
          ownerRef: watch.ownerRef,
          sessionId: watch.sessionId,
          ...(session.title !== undefined && { sessionTitle: session.title }),
          status: terminalStatus,
          link: `${this.linkPath}/${encodeURIComponent(watch.sessionId)}`,
        });
      }
      await span.success();
    } catch (error) {
      await span.fail(error instanceof Error ? error.name : 'failed');
      throw error;
    }

    return true;
  }

  private async runHook(
    name: 'terminal' | 'unreported',
    hook: ((watch: AsyncTaskWatch) => Promise<void>) | undefined,
    watch: AsyncTaskWatch,
  ): Promise<void> {
    if (!hook) return;
    try {
      await hook(watch);
    } catch (error) {
      this.deps.logger.warn(`async task watchdog ${name} hook failed`, {
        sessionId: watch.sessionId,
        taskId: watch.taskId,
        sourceId: watch.sourceId,
        reason: error instanceof Error ? error.name : 'failed',
      });
    }
  }

  private failureBackoffIso(consecutiveFailures: number, now: Date): string {
    const base = Math.max(1, this.settings.intervalSeconds);
    const max = Math.max(base, this.settings.maxBackoffSeconds);
    const exponent = Math.max(1, Math.min(30, consecutiveFailures));
    const step = Math.min(max, base * 2 ** exponent);
    return new Date(now.getTime() + step * 1000).toISOString();
  }

  private nextCheckIso(watch: AsyncTaskWatch, now: Date): string {
    const base = Math.max(1, this.settings.intervalSeconds);
    const max = Math.max(base, this.settings.maxBackoffSeconds);
    const dispatchedMs = Date.parse(watch.dispatchedAt);
    const elapsedSeconds = Number.isFinite(dispatchedMs)
      ? Math.max(0, (now.getTime() - dispatchedMs) / 1000)
      : 0;
    const step = Math.min(max, Math.max(base, Math.floor(elapsedSeconds / 2)));
    return new Date(now.getTime() + step * 1000).toISOString();
  }
}
