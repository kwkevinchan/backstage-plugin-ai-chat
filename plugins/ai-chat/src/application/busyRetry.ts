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

import { ResponseError } from '@backstage/errors';

/**
 * How often a request that a full backend, or one that shuts down, refused is
 * sent again.
 */
export const BUSY_RETRIES = 3;

/** The text of the error once every try was refused. */
export const BUSY_TEXT = 'The server is busy. Try again in a moment.';

/** The wait when the response does not expose `Retry-After`. */
const DEFAULT_WAIT_SECONDS = 3;
/** A longer `Retry-After` is not waited for: the user is looking at the screen. */
const MAX_WAIT_SECONDS = 30;

/** Every try of a request was refused by a full backend (`BackendBusy`). */
export class BackendBusyError extends Error {
  constructor() {
    super(BUSY_TEXT);
    this.name = 'BackendBusyError';
  }
}

/**
 * The seconds to wait before a request is sent again, when `error` is the
 * refusal of a backend that cannot take it now: a 503 with `BackendBusy` (it
 * runs as many runs as it may) or with `Retry-After` (also the 503 of a
 * backend that shuts down, in a rolling deployment: the load balancer gives
 * the next try to a backend that is up). `undefined` for any other error,
 * also for a 503 without `Retry-After` that is not `BackendBusy`.
 */
export function busyWaitSeconds(error: unknown): number | undefined {
  if (!(error instanceof ResponseError) || error.response.status !== 503) {
    return undefined;
  }
  // A frontend on another origin reads the header only when it is exposed.
  const header = error.response.headers.get('Retry-After');
  const busy = error.body?.error?.name === 'BackendBusy';
  if (header === null && !busy) return undefined;
  const seconds = header === null ? NaN : Number(header);
  if (!Number.isFinite(seconds) || seconds < 0) return DEFAULT_WAIT_SECONDS;
  return Math.min(seconds, MAX_WAIT_SECONDS);
}

function abortError(): Error {
  return new DOMException('The request was stopped', 'AbortError');
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(resolve, ms);
    // After the wait the listener does nothing: the promise is settled.
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(abortError());
      },
      { once: true },
    );
  });
}

/**
 * Sends a request that starts or carries on a run, and sends it again, up to
 * `BUSY_RETRIES` times, while a full backend or one that shuts down refuses it. Each wait is the
 * `Retry-After` of the refusal and up to half of it more, at random, so that
 * the screens that were refused together do not come back together; the load
 * balancer may give the next try to another backend. `onWait` is told when a
 * wait begins (`true`) and when the request is no longer waiting (`false`).
 * Once every try was refused it throws `BackendBusyError`. Any other error is
 * thrown as it is.
 */
export async function retryWhenBusy<T>(
  send: () => Promise<T>,
  options: {
    signal?: AbortSignal;
    onWait?(waiting: boolean): void;
    random?: () => number;
  } = {},
): Promise<T> {
  const random = options.random ?? Math.random;
  let waited = false;
  try {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await send();
      } catch (error) {
        const seconds = busyWaitSeconds(error);
        if (seconds === undefined) throw error;
        if (attempt >= BUSY_RETRIES) throw new BackendBusyError();
        waited = true;
        options.onWait?.(true);
        await wait(seconds * 1000 * (1 + random() / 2), options.signal);
      }
    }
  } finally {
    if (waited) options.onWait?.(false);
  }
}
