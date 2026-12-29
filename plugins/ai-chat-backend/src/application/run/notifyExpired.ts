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

import type { Session } from '../../domain';
import {
  DelegatingExpiredRunNotifier,
  NoopExpiredRunNotifier,
  type ExpiredRunNotifier,
  type Logger,
} from '../ports';
import type { RunTelemetry } from '../RunTelemetry';

/** Where the chat page is when `aiChat.notifications.linkPath` is not set. */
export const DEFAULT_NOTIFICATION_LINK_PATH = '/ai-chat';

/** Why the run ended as `expired` when its owner is notified (H-04a). */
export type ExpiredNotificationReason =
  | 'lease_expired'
  | 'approval_timeout'
  | 'shutdown';

/**
 * Tells the owner of a session that a run of it ended as `expired` (H-04a).
 * The caller calls it once per session, after it changed the status itself,
 * so that one change gives one notice. It never throws: a failure is logged
 * as a warning, and the run stays as it was written.
 */
export type NotifyExpired = ((
  session: Pick<Session, 'id' | 'ownerRef' | 'title' | 'language'>,
  reason?: ExpiredNotificationReason,
  /** When `true`, the caller already timed out and recorded the metric. */
  isTimedOut?: () => boolean,
) => Promise<void>) & {
  /** Whether a real notifier is installed; when `false`, callers can skip lookup and metrics. */
  isActive?: () => boolean;
};

function isNotifierActive(notifier: ExpiredRunNotifier): boolean {
  if (notifier instanceof NoopExpiredRunNotifier) return false;
  if (notifier instanceof DelegatingExpiredRunNotifier) {
    return notifier.isInstalled();
  }
  return true;
}

export function createNotifyExpired(deps: {
  notifier: ExpiredRunNotifier;
  logger: Logger;
  /** The path of the chat page in the app; the session id is added to it. */
  linkPath?: string;
  telemetry?: Pick<RunTelemetry, 'notificationSent'>;
}): NotifyExpired {
  const { notifier, logger, telemetry } = deps;
  const linkPath = deps.linkPath ?? DEFAULT_NOTIFICATION_LINK_PATH;
  const record = (
    reason: ExpiredNotificationReason,
    result: 'ok' | 'failed',
    isTimedOut?: () => boolean,
  ) => {
    if (isTimedOut?.()) return;
    try {
      telemetry?.notificationSent(reason, result);
    } catch {
      // Metrics must never affect notification delivery.
    }
  };
  const notify = async (
    session: Pick<Session, 'id' | 'ownerRef' | 'title' | 'language'>,
    reason: ExpiredNotificationReason = 'lease_expired',
    isTimedOut?: () => boolean,
  ) => {
    if (!isNotifierActive(notifier)) return;
    let result: 'ok' | 'failed';
    try {
      const sent = await notifier.notifyExpired({
        ownerRef: session.ownerRef,
        sessionId: session.id,
        ...(session.title !== undefined && { sessionTitle: session.title }),
        ...(session.language !== undefined && { language: session.language }),
        link: `${linkPath}/${encodeURIComponent(session.id)}`,
      });
      result = sent === false ? 'failed' : 'ok';
    } catch (error) {
      logger.warn('Could not send an expired-run notification', {
        sessionId: session.id,
        error: error instanceof Error ? error.message : String(error),
      });
      result = 'failed';
    }
    record(reason, result, isTimedOut);
  };
  return Object.assign(notify, {
    isActive: () => isNotifierActive(notifier),
  });
}
