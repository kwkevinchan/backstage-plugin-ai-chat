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

import type { Logger, SessionRepository } from '../ports';
import type { RunTelemetry } from '../RunTelemetry';
import { withTimeout } from '../abort';
import type { NotifyExpired } from './notifyExpired';

type ShutdownNoticeDeps = {
  notifyExpired?: NotifyExpired;
  sessions?: Pick<SessionRepository, 'get'>;
  logger: Logger;
  telemetry?: Partial<Pick<RunTelemetry, 'notificationSent'>>;
};

/**
 * Starts one notice per session whose run the shutdown marked `expired`
 * (H-04a), all at the same time. `finish` waits up to `ms` for them, and
 * records and logs the ones that take longer. Neither rejects.
 */
export function startShutdownNotices(
  deps: ShutdownNoticeDeps,
  sessionIds: ReadonlySet<string>,
): { finish(ms: number): Promise<void> } {
  const pending = new Set<string>();
  let timedOut = false;
  const notices = sendNotices(deps, sessionIds, pending, () => timedOut);
  return {
    finish: ms =>
      withTimeout(notices, ms).catch(() => {
        timedOut = true;
        for (const _sessionId of pending) {
          recordNotification(deps, 'timeout');
        }
        deps.logger.warn(
          `The expired-run notifications did not finish in ${ms} ms at shutdown`,
        );
      }),
  };
}

async function sendNotices(
  deps: ShutdownNoticeDeps,
  sessionIds: ReadonlySet<string>,
  pending: Set<string>,
  isTimedOut: () => boolean,
): Promise<void> {
  const { notifyExpired, sessions, logger } = deps;
  if (!notifyExpired || !sessions || notifyExpired.isActive?.() === false) {
    return;
  }
  await Promise.all(
    [...sessionIds].map(async sessionId => {
      pending.add(sessionId);
      try {
        await notifyExpired(
          await sessions.get(sessionId),
          'shutdown',
          isTimedOut,
        );
      } catch (error) {
        logger.warn('Could not read the session of an expired run', {
          sessionId,
          error: error instanceof Error ? error.message : String(error),
        });
        if (!isTimedOut()) recordNotification(deps, 'failed');
      } finally {
        pending.delete(sessionId);
      }
    }),
  );
}

function recordNotification(
  deps: ShutdownNoticeDeps,
  result: 'failed' | 'timeout',
): void {
  try {
    deps.telemetry?.notificationSent?.('shutdown', result);
  } catch {
    // Metrics must never affect shutdown.
  }
}
