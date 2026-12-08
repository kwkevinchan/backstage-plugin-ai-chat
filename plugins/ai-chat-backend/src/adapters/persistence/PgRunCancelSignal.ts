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

import type { Knex } from 'knex';
import type {
  Logger,
  RunCancelNotice,
  RunCancelSignal,
} from '../../application/ports';

/**
 * The channel a cancel is announced on. Fixed, so every replica listens to
 * the same name. The payload is the run id and nothing else.
 */
export const RUN_CANCEL_CHANNEL = 'ai_chat_run_cancel';

/** Shown in `pg_stat_activity` for the dedicated listener connection. */
const APPLICATION_NAME = 'ai_chat_run_cancel';

/**
 * A run id is a UUID in production and a short token in tests. Anything else
 * on the channel is ignored: the announcement carries no other text.
 */
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/** First wait after a drop, then doubled, never past the max. */
const RECONNECT_MIN_MS = 100;
const RECONNECT_MAX_MS = 5_000;

/** How long `close` waits for `UNLISTEN` and for the end of the connection. */
const END_TIMEOUT_MS = 3000;

/**
 * The connection `LISTEN` holds. It is a raw `pg` client from Knex, not a
 * connection of the pool: a pooled connection kept for the life of the
 * process would shrink the pool and stop `destroy` from finishing.
 */
interface ListenClient {
  query(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ rows: Array<Record<string, unknown>> }>;
  on(event: 'error', listener: (error: unknown) => void): void;
  on(event: 'end', listener: () => void): void;
  on(
    event: 'notification',
    listener: (message: NotificationMessage) => void,
  ): void;
}

interface OpenListen {
  generation: number;
  client: ListenClient;
}

/**
 * `RunCancelSignal` on PostgreSQL. `notify` is one statement on the pool.
 * `subscribe` holds a connection of its own for `LISTEN`. A drop reconnects
 * with a bounded backoff, and the next successful `LISTEN` tells subscribers
 * `ready` so they can catch up. A failure is logged. It does not throw to
 * the caller of `subscribe` or `notify` after `close`, and it does not stop
 * the process.
 */
export class PgRunCancelSignal implements RunCancelSignal {
  private readonly handlers = new Set<(notice: RunCancelNotice) => void>();
  private readonly ending = new WeakSet<ListenClient>();
  private conn: OpenListen | undefined;
  private pid: number | undefined;
  private closed = false;
  private connecting = false;
  private listened = false;
  private attempt = 0;
  private generation = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inflight: Promise<void> = Promise.resolve();
  private releases: Promise<void> = Promise.resolve();
  private resolveListening: () => void = () => {};
  private readonly listening: Promise<void>;

  constructor(
    private readonly knex: Knex,
    private readonly logger: Logger,
    private readonly opts: { endTimeoutMs?: number } = {},
  ) {
    this.listening = new Promise(resolve => {
      this.resolveListening = resolve;
    });
  }

  /** Resolves once `LISTEN` has succeeded. Later reconnects do not reset it. */
  whenListening(): Promise<void> {
    return this.listening;
  }

  /** The backend pid of the listener, once `LISTEN` has succeeded. */
  listenerPid(): number | undefined {
    return this.pid;
  }

  async notify(runId: string): Promise<void> {
    if (this.closed) return;
    await this.knex.raw('select pg_notify(?, ?)', [RUN_CANCEL_CHANNEL, runId]);
  }

  subscribe(handler: (notice: RunCancelNotice) => void): () => void {
    if (this.closed) return () => {};
    this.handlers.add(handler);
    this.kick();
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.handlers.delete(handler);
      if (this.handlers.size === 0) void this.close();
    };
  }

  async close(): Promise<void> {
    if (this.closed) {
      await this.inflight;
      await this.releases;
      return;
    }
    this.closed = true;
    this.clearTimer();
    const current = this.conn;
    this.conn = undefined;
    this.pid = undefined;
    this.handlers.clear();
    if (current) await this.release(current.client);
    await this.inflight;
    await this.releases;
    // A waiter for the first listen must not stay pending after shutdown.
    this.resolveListening();
  }

  private kick(): void {
    if (this.closed || this.conn || this.connecting) return;
    this.connecting = true;
    this.inflight = this.connect().finally(() => {
      this.connecting = false;
    });
  }

  private async connect(): Promise<void> {
    const generation = ++this.generation;
    let client: ListenClient | undefined;
    let failed = false;
    const failFromSocket = (error?: unknown): void => {
      if (failed || this.closed) return;
      if (this.generation !== generation) return;
      failed = true;
      const open =
        this.conn?.generation === generation ? this.conn.client : client;
      if (this.conn?.generation === generation) {
        this.conn = undefined;
        this.pid = undefined;
      }
      this.logger.warn('The listener for cancellations of runs dropped', {
        ...(error !== undefined && { error: describe(error) }),
      });
      if (open) void this.release(open);
      this.scheduleReconnect();
    };
    try {
      client = (await this.knex.client.acquireRawConnection()) as ListenClient;
      if (this.closed) {
        await this.release(client);
        return;
      }
      // Before any further wait: an error with no listener crashes the process.
      client.on('error', (error: unknown) => failFromSocket(error));
      client.on('end', () => failFromSocket());
      client.on('notification', (message: NotificationMessage) => {
        this.onNotification(generation, message);
      });
      // A raw pg client, so the placeholder is `$1`, not knex's `?`.
      await client.query("select set_config('application_name', $1, false)", [
        APPLICATION_NAME,
      ]);
      await client.query(listenSql('LISTEN'));
      const pid = await client.query('select pg_backend_pid() as pid');
      if (failed) return;
      if (this.closed) {
        await this.release(client);
        return;
      }
      this.conn = { generation, client };
      const backendPid = Number(pid.rows[0]?.pid);
      this.pid = Number.isFinite(backendPid) ? backendPid : undefined;
      const again = this.listened;
      this.listened = true;
      this.attempt = 0;
      this.resolveListening();
      if (!again) {
        this.logger.info('Listening for cancellations of runs');
      }
      // A cancel sent while this connection was down is not delivered again.
      // Subscribers read the rows they hold.
      if (again) this.tell({ type: 'ready' });
    } catch (error) {
      if (failed) return;
      failed = true;
      if (this.conn?.generation === generation) {
        const open = this.conn.client;
        this.conn = undefined;
        this.pid = undefined;
        await this.release(open);
      } else if (client) {
        await this.release(client);
      }
      if (this.closed) return;
      this.logger.warn('Could not listen for cancellations of runs', {
        error: describe(error),
      });
      this.scheduleReconnect();
    }
  }

  private onNotification(
    generation: number,
    message: NotificationMessage,
  ): void {
    if (this.closed || this.conn?.generation !== generation) return;
    if (message.channel !== RUN_CANCEL_CHANNEL) return;
    const runId = message.payload ?? '';
    if (!RUN_ID.test(runId)) return;
    this.tell({ type: 'cancel', runId });
  }

  private tell(notice: RunCancelNotice): void {
    for (const handler of [...this.handlers]) {
      try {
        handler(notice);
      } catch (error) {
        this.logger.error('A listener for cancellations of runs failed', {
          error: describe(error),
        });
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.closed || this.timer) return;
    const delay = Math.min(
      RECONNECT_MAX_MS,
      RECONNECT_MIN_MS * 2 ** this.attempt,
    );
    this.attempt = Math.min(this.attempt + 1, 6);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.kick();
    }, delay);
    // The backend stays up for its own work. This wait must not be what
    // keeps the process alive, and shutdown clears it.
    this.timer.unref?.();
  }

  private clearTimer(): void {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private release(client: ListenClient): Promise<void> {
    if (this.ending.has(client)) return this.releases;
    this.ending.add(client);
    const work = this.endClient(client);
    this.releases = this.releases
      .then(() => work)
      .then(
        () => undefined,
        () => undefined,
      );
    return work;
  }

  private async endClient(client: ListenClient): Promise<void> {
    const limitMs = this.opts.endTimeoutMs ?? END_TIMEOUT_MS;
    try {
      // A half-open connection never answers: the shutdown must not wait for
      // it, and the connection is destroyed either way.
      await within(client.query(listenSql('UNLISTEN')), limitMs);
    } catch {
      // The connection is already gone, or it does not answer.
    }
    try {
      await within(this.knex.client.destroyRawConnection(client), limitMs);
    } catch (error) {
      this.logger.warn(
        'Could not close the listener for cancellations of runs',
        { error: describe(error) },
      );
    }
  }
}

interface NotificationMessage {
  channel?: string;
  payload?: string;
}

/**
 * `LISTEN` and `UNLISTEN` take an identifier, not a parameter. The channel
 * is a fixed name, checked here so it cannot be read as anything else.
 */
function listenSql(command: 'LISTEN' | 'UNLISTEN'): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(RUN_CANCEL_CHANNEL)) {
    throw new Error('The run-cancel channel is not a PostgreSQL identifier');
  }
  return `${command} ${RUN_CANCEL_CHANNEL}`;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** `work`, or a rejection once `ms` passed first. The timer does not keep the process alive. */
async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`no answer within ${ms} ms`)),
          ms,
        );
        timer.unref?.();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
