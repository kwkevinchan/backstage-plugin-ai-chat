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

/** The largest delay `setTimeout` takes. */
export const MAX_TIMER_MS = 2 ** 31 - 1;

type Settled<T> =
  | { aborted: true }
  | { aborted: false; ok: true; value: T }
  | { aborted: false; ok: false; error: unknown };

/**
 * Makes a call out of the loop (a hook, another extension or the gateway) and
 * waits for it, or for the signal, whichever comes first. A call that never
 * answers must not keep the run (and its lease) going after
 * a stop or a timeout. The call itself may still finish; what it returns then
 * is ignored.
 */
export function settle<T>(
  call: () => T | Promise<T>,
  signal: AbortSignal,
): Promise<Settled<T>> {
  if (signal.aborted) return Promise.resolve({ aborted: true });
  return new Promise<Settled<T>>(resolve => {
    const onAbort = () => resolve({ aborted: true });
    signal.addEventListener('abort', onAbort, { once: true });
    new Promise<T>(inner => inner(call()))
      .then(
        value =>
          resolve(
            signal.aborted
              ? { aborted: true }
              : { aborted: false, ok: true, value },
          ),
        error =>
          resolve(
            signal.aborted
              ? { aborted: true }
              : { aborted: false, ok: false, error },
          ),
      )
      .finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/**
 * `settle` with a time limit: the call gets a signal that also aborts after
 * `timeoutMs`, and the result is `aborted` then too.
 */
export async function settleWithin<T>(
  call: (signal: AbortSignal) => T | Promise<T>,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<Settled<T>> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  // The timer alone must not keep the process alive.
  timer.unref?.();
  try {
    const limited = AbortSignal.any([signal, timeout.signal]);
    return await settle(() => call(limited), limited);
  } finally {
    clearTimeout(timer);
  }
}

/** A promise that resolves when the signal aborts, and its clean-up. */
export function abortOf(signal: AbortSignal): {
  promise: Promise<void>;
  dispose: () => void;
} {
  let onAbort = () => {};
  const promise = new Promise<void>(resolve => {
    onAbort = () => resolve();
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
  return {
    promise,
    dispose: () => signal.removeEventListener('abort', onAbort),
  };
}

/**
 * The chunks of `source`, ending when `signal` aborts even if the source does
 * not look at the signal. Each wait for the next chunk races the signal. On an
 * abort nothing more is passed on, the generator throws, and the source is
 * closed in the background (`return()` of an async generator waits for its
 * pending `next()`, so it is not awaited here). What the source gives or
 * throws after that is ignored.
 */
export async function* untilAborted<T>(
  source: AsyncIterable<T>,
  signal: AbortSignal,
): AsyncGenerator<T, void, undefined> {
  const iterator = source[Symbol.asyncIterator]();
  let finished = false;
  try {
    for (;;) {
      const next = await settle(() => iterator.next(), signal);
      if (next.aborted) {
        finished = true;
        closeInBackground(iterator);
        throw signal.reason ?? new Error('The call was aborted.');
      }
      if (!next.ok) {
        // The source threw: it is closed already.
        finished = true;
        throw next.error;
      }
      if (next.value.done) {
        finished = true;
        return;
      }
      yield next.value.value;
    }
  } finally {
    // The consumer stopped early (a `break` or a throw in its loop body).
    if (!finished) closeInBackground(iterator);
  }
}

function closeInBackground(iterator: AsyncIterator<unknown>): void {
  try {
    Promise.resolve(iterator.return?.()).catch(() => {});
  } catch {
    // A source that throws at once from `return()` has nothing more to close.
  }
}
