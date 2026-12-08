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

import { EventEmitter } from 'node:events';
import type { Knex } from 'knex';
import type { Logger, RunCancelNotice } from '../../application/ports';
import { createMigratedDb } from '../../__testUtils__';
import { PgRunCancelSignal, RUN_CANCEL_CHANNEL } from './PgRunCancelSignal';

/**
 * The listener on PostgreSQL 16. SQLite has no `LISTEN` / `NOTIFY`, so these
 * tests are skipped without `BACKSTAGE_TEST_DATABASE_POSTGRES16_CONNECTION_STRING`,
 * the same way as `postgresConcurrency.test.ts`.
 */
const onPostgres = Boolean(
  process.env.BACKSTAGE_TEST_DATABASE_POSTGRES16_CONNECTION_STRING,
);
const describePostgres = onPostgres ? describe : describe.skip;

function logger(): Logger & {
  info: jest.Mock;
  warn: jest.Mock;
  error: jest.Mock;
} {
  return { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
}

/** Rejects when `work` is still pending after `ms`, and clears that timer. */
function rejectAfter<T>(
  work: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

async function waitFor(predicate: () => boolean, ms = 5_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

async function activity(knex: Knex, pid: number): Promise<unknown[]> {
  const result = await knex.raw(
    'select pid from pg_stat_activity where pid = ?',
    [pid],
  );
  return result.rows ?? result;
}

describePostgres('PgRunCancelSignal', () => {
  let knex: Knex;
  let log: ReturnType<typeof logger>;

  beforeEach(async () => {
    knex = await createMigratedDb();
    log = logger();
  });

  afterEach(async () => {
    await knex.destroy().catch(() => undefined);
  });

  it('delivers a run id and ignores another channel and a payload that is not one', async () => {
    const signal = new PgRunCancelSignal(knex, log);
    const seen: string[] = [];
    try {
      signal.subscribe(notice => {
        if (notice.type === 'cancel') seen.push(notice.runId);
      });
      await signal.whenListening();
      expect(knex.client.pool.numUsed()).toBe(0);

      await knex.raw('select pg_notify(?, ?)', ['other_channel', 'run-1']);
      await knex.raw('select pg_notify(?, ?)', [RUN_CANCEL_CHANNEL, '']);
      await knex.raw('select pg_notify(?, ?)', [
        RUN_CANCEL_CHANNEL,
        'not a run',
      ]);
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(seen).toEqual([]);

      await signal.notify('run-1');
      await waitFor(() => seen.includes('run-1'));
      expect(seen).toEqual(['run-1']);
    } finally {
      await signal.close();
    }
  });

  it('reconnects after the listener connection is killed and delivers again', async () => {
    const signal = new PgRunCancelSignal(knex, log);
    const notices: RunCancelNotice[] = [];
    try {
      signal.subscribe(notice => notices.push(notice));
      await signal.whenListening();
      const first = signal.listenerPid();
      expect(first).toEqual(expect.any(Number));
      if (first === undefined)
        throw new Error('the listener has no backend pid');

      await knex.raw('select pg_terminate_backend(?)', [first]);
      await waitFor(() => notices.some(notice => notice.type === 'ready'));
      const second = signal.listenerPid();
      expect(second).toEqual(expect.any(Number));
      expect(second).not.toBe(first);
      expect(await activity(knex, first)).toEqual([]);

      await signal.notify('run-2');
      await waitFor(() =>
        notices.some(
          notice => notice.type === 'cancel' && notice.runId === 'run-2',
        ),
      );
    } finally {
      await signal.close();
    }
  });

  it('close releases the connection, is idempotent, and a later notify does not throw', async () => {
    const signal = new PgRunCancelSignal(knex, log);
    signal.subscribe(() => {});
    await signal.whenListening();
    const pid = signal.listenerPid();
    expect(pid).toEqual(expect.any(Number));
    if (pid === undefined) throw new Error('the listener has no backend pid');
    expect(knex.client.pool.numUsed()).toBe(0);

    await signal.close();
    await signal.close();
    expect(signal.listenerPid()).toBeUndefined();
    expect(await activity(knex, pid)).toEqual([]);
    await expect(signal.notify('run-1')).resolves.toBeUndefined();

    await rejectAfter(knex.destroy(), 3_000, 'pool destroy hung');
  });

  it('logs a listener that cannot start and does not throw, and close stops retrying', async () => {
    knex.client.acquireRawConnection = () =>
      Promise.reject(new Error('cannot connect'));
    const signal = new PgRunCancelSignal(knex, log);
    try {
      expect(() => signal.subscribe(() => {})).not.toThrow();
      await waitFor(() => log.warn.mock.calls.length >= 1);
      expect(log.warn).toHaveBeenCalledWith(
        'Could not listen for cancellations of runs',
        expect.objectContaining({ error: 'cannot connect' }),
      );
      await signal.close();
      const warns = log.warn.mock.calls.length;
      await new Promise(resolve => setTimeout(resolve, 250));
      expect(log.warn.mock.calls.length).toBe(warns);
      await expect(signal.notify('run-1')).resolves.toBeUndefined();
    } finally {
      await signal.close();
    }
  });
});

describe('PgRunCancelSignal handshake drop', () => {
  it('reconnects instead of keeping a dead client when end fires right after pg_backend_pid resolves', async () => {
    const clients: Array<
      EventEmitter & {
        query: jest.Mock;
      }
    > = [];
    const destroyed: unknown[] = [];

    const makeClient = (dropOnPid: boolean, pid: number) => {
      const emitter = new EventEmitter() as EventEmitter & { query: jest.Mock };
      emitter.query = jest.fn((sql: string) => {
        if (sql.includes('pg_backend_pid')) {
          const result = Promise.resolve({ rows: [{ pid }] });
          if (dropOnPid) {
            // Fires 'end' before connect() resumes after awaiting pg_backend_pid.
            emitter.emit('end');
          }
          return result;
        }
        return Promise.resolve({ rows: [] });
      });
      clients.push(emitter);
      return emitter;
    };

    const acquireRawConnection = jest
      .fn()
      .mockImplementationOnce(async () => makeClient(true, 101))
      .mockImplementationOnce(async () => makeClient(false, 202));
    const destroyRawConnection = jest.fn(async (c: unknown) => {
      destroyed.push(c);
    });
    const fakeKnex = {
      client: { acquireRawConnection, destroyRawConnection },
    } as unknown as Knex;
    const log = logger();
    const signal = new PgRunCancelSignal(fakeKnex, log);
    const seen: string[] = [];

    try {
      signal.subscribe(notice => {
        if (notice.type === 'cancel') seen.push(notice.runId);
      });
      await rejectAfter(
        signal.whenListening(),
        3_000,
        'did not reconnect after handshake drop',
      );
      expect(acquireRawConnection).toHaveBeenCalledTimes(2);
      expect(destroyed).toContain(clients[0]);
      expect(signal.listenerPid()).toBe(202);

      clients[1].emit('notification', {
        channel: RUN_CANCEL_CHANNEL,
        payload: 'run-after-drop',
      });
      expect(seen).toEqual(['run-after-drop']);
    } finally {
      await signal.close();
    }
  });
});

describe('PgRunCancelSignal close on a half-open connection', () => {
  function halfOpen(over: { destroyHangs?: boolean } = {}) {
    const emitter = new EventEmitter() as EventEmitter & { query: jest.Mock };
    // `UNLISTEN` never answers, as on a connection that is half open.
    emitter.query = jest.fn((sql: string) => {
      if (sql.includes('pg_backend_pid')) {
        return Promise.resolve({ rows: [{ pid: 101 }] });
      }
      if (sql.startsWith('UNLISTEN')) return new Promise(() => {});
      return Promise.resolve({ rows: [] });
    });
    const destroyRawConnection = jest.fn(() =>
      over.destroyHangs ? new Promise<void>(() => {}) : Promise.resolve(),
    );
    const fakeKnex = {
      client: {
        acquireRawConnection: jest.fn(async () => emitter),
        destroyRawConnection,
      },
    } as unknown as Knex;
    return { emitter, destroyRawConnection, fakeKnex };
  }

  it('does not wait for UNLISTEN for ever: the connection is destroyed after the time limit', async () => {
    const { fakeKnex, destroyRawConnection } = halfOpen();
    const log = logger();
    const signal = new PgRunCancelSignal(fakeKnex, log, { endTimeoutMs: 30 });
    signal.subscribe(() => {});
    await rejectAfter(signal.whenListening(), 3_000, 'never listened');

    const startedAt = Date.now();
    await rejectAfter(signal.close(), 3_000, 'close did not finish');

    expect(Date.now() - startedAt).toBeLessThan(1_500);
    expect(destroyRawConnection).toHaveBeenCalledTimes(1);
  });

  it('does not wait for the end of a connection that never ends either', async () => {
    const { fakeKnex } = halfOpen({ destroyHangs: true });
    const log = logger();
    const signal = new PgRunCancelSignal(fakeKnex, log, { endTimeoutMs: 30 });
    signal.subscribe(() => {});
    await rejectAfter(signal.whenListening(), 3_000, 'never listened');

    await rejectAfter(signal.close(), 3_000, 'close did not finish');

    expect(log.warn).toHaveBeenCalledWith(
      'Could not close the listener for cancellations of runs',
      expect.objectContaining({ error: expect.stringContaining('no answer') }),
    );
  });
});
