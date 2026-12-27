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

import type { Clock } from '@kwkevinchan/ai-chat-harness';
import { sessionRetentionCutoff } from '../../domain';
import type {
  AuditLog,
  ExpiredSession,
  ExpiredSessionStore,
  SessionRepository,
} from '../ports';
import type { RunTelemetry } from '../RunTelemetry';
import { withTimeout } from '../abort';
import { auditFailureReason } from '../auditFailure';

/**
 * How long the store may take to write one expired session. The rows of the
 * session stay locked while it writes, so a store that does not answer must
 * not hold them for the whole task.
 */
export const EXPIRED_SESSION_WRITE_TIMEOUT_MS = 30_000;

/**
 * Deletes sessions past `retentionDays` (SE-05). `wiring/schedules.ts` runs it
 * every hour. A retention of 0 deletes nothing. The audit log is not a session
 * and is not read or written here, except for the event of an expired session.
 *
 * With `expired`, each session is written to `expired.store` first and
 * deleted only once it is written (SE-07); one `session-expire` event is
 * recorded for each write. A session whose write fails is not deleted, and
 * the next purge tries it again. Without `expired`, nothing is kept.
 */
export class PurgeExpiredSessions {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      clock: Clock;
      retentionDays: number;
      expired?: { store: ExpiredSessionStore; audit: AuditLog };
      telemetry?: Pick<RunTelemetry, 'sessionExpired'>;
    },
  ) {}

  /** Returns how many sessions were deleted. */
  async execute(): Promise<number> {
    const cutoff = sessionRetentionCutoff(
      this.deps.clock.now(),
      this.deps.retentionDays,
    );
    if (!cutoff) return 0;
    const { expired, telemetry } = this.deps;
    const onResult = telemetry
      ? (result: 'ok' | 'failed') =>
          telemetry.sessionExpired(Boolean(expired), result)
      : undefined;
    if (!expired) {
      return onResult
        ? this.deps.sessions.purgeExpired(cutoff, undefined, onResult)
        : this.deps.sessions.purgeExpired(cutoff);
    }
    return onResult
      ? this.deps.sessions.purgeExpired(
          cutoff,
          session => keep(expired, session),
          onResult,
        )
      : this.deps.sessions.purgeExpired(cutoff, session =>
          keep(expired, session),
        );
  }
}

async function keep(
  deps: { store: ExpiredSessionStore; audit: AuditLog },
  expired: ExpiredSession,
): Promise<string> {
  const span = await deps.audit.begin({
    eventId: 'session-expire',
    actorRef: expired.session.ownerRef,
    sessionId: expired.session.id,
    runs: expired.runs.length,
    items: expired.items.length,
    queuedMessages: expired.queue.length,
  });
  // When the write takes too long the transaction rolls back and the object
  // of the session must not land after it: the write is aborted, not only
  // left to run. (An object that a store had already accepted stays; the
  // next purge writes the same key again.)
  const abort = new AbortController();
  try {
    const key = await withTimeout(
      deps.store.write(expired, { signal: abort.signal }),
      EXPIRED_SESSION_WRITE_TIMEOUT_MS,
    );
    await span.success();
    return key;
  } catch (error) {
    abort.abort();
    await span.fail(auditFailureReason(error));
    throw error;
  }
}
