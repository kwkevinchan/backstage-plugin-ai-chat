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

import { FakeClock } from '@kwkevinchan/ai-chat-harness/testing';
import { sessionRetentionCutoff } from '../../domain';
import type {
  AuditEvent,
  ExpiredSession,
  ExpiredSessionStore,
  SessionRepository,
} from '../ports';
import {
  EXPIRED_SESSION_WRITE_TIMEOUT_MS,
  PurgeExpiredSessions,
} from './PurgeExpiredSessions';

describe('PurgeExpiredSessions (SE-05)', () => {
  const clock = new FakeClock();

  function useCase(
    sessions: Pick<SessionRepository, 'purgeExpired'>,
    retentionDays: number,
  ) {
    return new PurgeExpiredSessions({
      sessions: sessions as SessionRepository,
      clock,
      retentionDays,
    });
  }

  it('asks for sessions last changed before the cutoff of the domain rule', async () => {
    clock.advance(100 * 24 * 3600);
    let cutoff: Date | undefined;
    const deleted = await useCase(
      {
        purgeExpired: async olderThan => {
          cutoff = olderThan;
          return 2;
        },
      },
      90,
    ).execute();
    expect(deleted).toBe(2);
    expect(cutoff?.toISOString()).toBe(
      sessionRetentionCutoff(clock.now(), 90)?.toISOString(),
    );
  });

  it('deletes nothing when the retention is 0 days', async () => {
    const purgeExpired = jest.fn();
    const deleted = await useCase({ purgeExpired }, 0).execute();
    expect(deleted).toBe(0);
    expect(purgeExpired).not.toHaveBeenCalled();
  });

  describe('with an expired session store (SE-07)', () => {
    const expired = {
      session: { id: 's1', ownerRef: 'user:default/jane' },
      runs: [{}],
      items: [{}, {}],
      queue: [],
    } as unknown as ExpiredSession;

    function recordingAudit() {
      const events: (AuditEvent & { outcome?: string; message?: string })[] =
        [];
      return {
        events,
        audit: {
          begin: async (event: AuditEvent) => {
            const record: (typeof events)[number] = { ...event };
            events.push(record);
            return {
              success: async () => {
                record.outcome = 'success';
              },
              fail: async (message: string) => {
                record.outcome = 'fail';
                record.message = message;
              },
            };
          },
        },
      };
    }

    function withStore(
      store: ExpiredSessionStore,
      audit: ReturnType<typeof recordingAudit>['audit'],
    ) {
      let keptKey: string | undefined;
      const purgeExpired = jest.fn(
        async (
          _olderThan: Date,
          keep?: (e: ExpiredSession) => Promise<string>,
        ) => {
          keptKey = await keep!(expired);
          return 1;
        },
      );
      const purge = new PurgeExpiredSessions({
        sessions: { purgeExpired } as unknown as SessionRepository,
        clock,
        retentionDays: 90,
        expired: { store, audit },
      });
      return { purge, purgeExpired, keptKey: () => keptKey };
    }

    it('writes each session to the store before it is deleted, and records one session-expire event', async () => {
      const { events, audit } = recordingAudit();
      const write = jest.fn(async () => 'expired/s1.json');
      const { purge, purgeExpired, keptKey } = withStore(
        { write, read: jest.fn() },
        audit,
      );
      expect(await purge.execute()).toBe(1);
      expect(purgeExpired.mock.calls[0][1]).toEqual(expect.any(Function));
      expect(write).toHaveBeenCalledWith(expired, {
        signal: expect.any(AbortSignal),
      });
      expect(keptKey()).toBe('expired/s1.json');
      expect(events).toEqual([
        {
          eventId: 'session-expire',
          actorRef: 'user:default/jane',
          sessionId: 's1',
          runs: 1,
          items: 2,
          queuedMessages: 0,
          outcome: 'success',
        },
      ]);
    });

    it('passes a failed write on, so the session is not deleted, and records the failure', async () => {
      const { events, audit } = recordingAudit();
      const { purge } = withStore(
        {
          write: async () => {
            throw new Error('bucket unreachable');
          },
          read: jest.fn(),
        },
        audit,
      );
      await expect(purge.execute()).rejects.toThrow('bucket unreachable');
      expect(events).toMatchObject([
        {
          eventId: 'session-expire',
          outcome: 'fail',
          message: 'bucket unreachable',
        },
      ]);
    });

    it('gives up on a store that does not answer, so the rows are not held for the whole task', async () => {
      jest.useFakeTimers();
      try {
        const { events, audit } = recordingAudit();
        // The signal the store was given: it must be aborted once the wait
        // is over, so an object does not land after the transaction rolled
        // back.
        let signal: AbortSignal | undefined;
        const { purge } = withStore(
          {
            write: (_expired, options) => {
              signal = options?.signal;
              return new Promise<string>(() => {});
            },
            read: jest.fn(),
          },
          audit,
        );
        const failure = purge.execute().catch((error: Error) => error);
        await jest.advanceTimersByTimeAsync(
          EXPIRED_SESSION_WRITE_TIMEOUT_MS - 1,
        );
        expect(signal?.aborted).toBe(false);
        await jest.advanceTimersByTimeAsync(1);
        expect((await failure) as Error).toEqual(
          new Error(`no answer within ${EXPIRED_SESSION_WRITE_TIMEOUT_MS} ms`),
        );
        expect(signal?.aborted).toBe(true);
        expect(events).toMatchObject([{ outcome: 'fail' }]);
      } finally {
        jest.useRealTimers();
      }
    });

    it('gives no keep and records nothing without a store', async () => {
      const purgeExpired = jest.fn(async () => 0);
      await new PurgeExpiredSessions({
        sessions: { purgeExpired } as unknown as SessionRepository,
        clock,
        retentionDays: 90,
      }).execute();
      expect(purgeExpired).toHaveBeenCalledWith(expect.any(Date));
      expect(purgeExpired.mock.calls[0]).toHaveLength(1);
    });

    it('records ai_chat.session.expired with kept true or false for ok and failed sessions', async () => {
      const sessionExpired = jest.fn();
      const purgeExpired = jest.fn(
        async (
          _olderThan: Date,
          _keep?: (e: ExpiredSession) => Promise<string>,
          onResult?: (result: 'ok' | 'failed') => void,
        ) => {
          onResult?.('ok');
          onResult?.('failed');
          return 1;
        },
      );

      await new PurgeExpiredSessions({
        sessions: { purgeExpired } as unknown as SessionRepository,
        clock,
        retentionDays: 90,
        telemetry: { sessionExpired },
      }).execute();

      const { audit } = recordingAudit();
      await new PurgeExpiredSessions({
        sessions: { purgeExpired } as unknown as SessionRepository,
        clock,
        retentionDays: 90,
        expired: {
          store: { write: jest.fn(), read: jest.fn() },
          audit,
        },
        telemetry: { sessionExpired },
      }).execute();

      expect(sessionExpired.mock.calls).toEqual([
        [false, 'ok'],
        [false, 'failed'],
        [true, 'ok'],
        [true, 'failed'],
      ]);
    });
  });
});
