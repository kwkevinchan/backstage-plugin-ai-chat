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
import { busyRefusal, refusal } from '../testData';
import {
  BackendBusyError,
  BUSY_TEXT,
  busyWaitSeconds,
  retryWhenBusy,
} from './busyRetry';

/** The 503 of a backend that shuts down: it asks to send the request again. */
function shuttingDown(retryAfter: string | null = '1') {
  return ResponseError.fromResponse(
    new Response(
      JSON.stringify({
        error: {
          name: 'ServiceUnavailableError',
          message: 'The backend is shutting down',
        },
        request: { method: 'POST', url: '/x' },
        response: { statusCode: 503 },
      }),
      {
        status: 503,
        headers: {
          'content-type': 'application/json',
          ...(retryAfter !== null && { 'Retry-After': retryAfter }),
        },
      },
    ),
  );
}

describe('busyWaitSeconds', () => {
  it('reads Retry-After of the 503 of a backend that shuts down', async () => {
    expect(busyWaitSeconds(await shuttingDown('1'))).toBe(1);
  });

  it('reads Retry-After of a refusal of a full backend', async () => {
    expect(busyWaitSeconds(await busyRefusal('5'))).toBe(5);
  });

  it('waits 3 seconds when the header is not readable, and at most 30', async () => {
    expect(busyWaitSeconds(await busyRefusal(null))).toBe(3);
    expect(busyWaitSeconds(await busyRefusal('soon'))).toBe(3);
    expect(busyWaitSeconds(await busyRefusal('600'))).toBe(30);
  });

  it('does not retry another error: a 503 without Retry-After, a 429, or no response', async () => {
    expect(busyWaitSeconds(await refusal(503, 'ServiceUnavailableError'))).toBe(
      undefined,
    );
    expect(busyWaitSeconds(await refusal(429, 'TooManyActiveRuns'))).toBe(
      undefined,
    );
    expect(busyWaitSeconds(new TypeError('Failed to fetch'))).toBe(undefined);
  });
});

describe('retryWhenBusy', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('sends again after the wait and a random part of up to half of it, and tells when it waits', async () => {
    const refused = await busyRefusal('2');
    const send = jest
      .fn()
      .mockRejectedValueOnce(refused)
      .mockResolvedValueOnce('started');
    const onWait = jest.fn();

    const result = retryWhenBusy(send, { onWait, random: () => 1 });
    await jest.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);
    expect(onWait.mock.calls).toEqual([[true]]);
    await jest.advanceTimersByTimeAsync(2999);
    expect(send).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);

    await expect(result).resolves.toBe('started');
    expect(send).toHaveBeenCalledTimes(2);
    expect(onWait.mock.calls).toEqual([[true], [false]]);
  });

  it('sends again to another backend after the 503 of one that shuts down', async () => {
    const send = jest
      .fn()
      .mockRejectedValueOnce(await shuttingDown('1'))
      .mockResolvedValueOnce('started');

    const result = retryWhenBusy(send, { random: () => 0 });
    await jest.advanceTimersByTimeAsync(999);
    expect(send).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);

    await expect(result).resolves.toBe('started');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('gives up after three retries with the busy text', async () => {
    const refused = await busyRefusal('1');
    const send = jest.fn().mockRejectedValue(refused);
    const onWait = jest.fn();

    const result = retryWhenBusy(send, { onWait, random: () => 0 });
    const settled = result.catch((error: Error) => error);
    await jest.advanceTimersByTimeAsync(3000);

    const error = (await settled) as Error;
    expect(error).toBeInstanceOf(BackendBusyError);
    expect(error.message).toBe(BUSY_TEXT);
    expect(send).toHaveBeenCalledTimes(4);
    expect(onWait.mock.calls.at(-1)).toEqual([false]);
  });

  it('throws any other error at once, without waiting', async () => {
    const other = await refusal(409, 'RunAlreadyActive');
    const send = jest.fn().mockRejectedValue(other);
    const onWait = jest.fn();

    await expect(retryWhenBusy(send, { onWait })).rejects.toBe(other);
    expect(send).toHaveBeenCalledTimes(1);
    expect(onWait).not.toHaveBeenCalled();
  });

  it('stops waiting when the request is stopped', async () => {
    const refused = await busyRefusal('3');
    const send = jest.fn().mockRejectedValue(refused);
    const controller = new AbortController();

    const result = retryWhenBusy(send, { signal: controller.signal });
    const settled = result.catch((error: Error) => error);
    await jest.advanceTimersByTimeAsync(0);
    controller.abort();

    expect(((await settled) as Error).name).toBe('AbortError');
    expect(send).toHaveBeenCalledTimes(1);
  });
});
