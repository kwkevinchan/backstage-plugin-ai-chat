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
  AI_CHAT_SIGNAL_CHANNEL,
  createAsyncTaskSignalSource,
  getOptionalSignalApi,
  parseAsyncTaskSignal,
  parseSessionActivitySignal,
  signalApiRef,
  subscribeOptionalAsyncTaskSignal,
  subscribeOptionalSignal,
  type SignalApi,
} from './signals';

describe('signals adapter', () => {
  it('exposes the expected channel and Backstage signalApiRef id', () => {
    expect(AI_CHAT_SIGNAL_CHANNEL).toBe('ai-chat');
    expect(signalApiRef.id).toBe('plugin.signal.service');
  });

  it('parses valid session activity payloads and rejects malformed ones', () => {
    expect(
      parseSessionActivitySignal({ sessionId: 's-1', activity: 'running' }),
    ).toEqual({ sessionId: 's-1', activity: 'running' });
    expect(
      parseSessionActivitySignal({
        sessionId: 's-1',
        activity: 'waiting_approval',
      }),
    ).toEqual({ sessionId: 's-1', activity: 'waiting_approval' });
    expect(
      parseSessionActivitySignal({ sessionId: 's-1', activity: 'replied' }),
    ).toEqual({ sessionId: 's-1', activity: 'replied' });
    expect(
      parseSessionActivitySignal({ sessionId: 's-1', activity: 'idle' }),
    ).toEqual({ sessionId: 's-1', activity: 'idle' });

    expect(parseSessionActivitySignal(null)).toBeUndefined();
    expect(parseSessionActivitySignal({})).toBeUndefined();
    expect(
      parseSessionActivitySignal({ sessionId: '', activity: 'running' }),
    ).toBeUndefined();
    expect(
      parseSessionActivitySignal({ sessionId: 's-1', activity: 'unknown' }),
    ).toBeUndefined();
    expect(
      parseSessionActivitySignal({
        sessionId: 's-1',
        taskId: 'wf-1',
        status: 'completed',
      }),
    ).toBeUndefined();
  });

  it('returns undefined from getOptionalSignalApi when Signals is absent or throws', () => {
    expect(getOptionalSignalApi({ get: () => undefined })).toBeUndefined();
    expect(
      getOptionalSignalApi({
        get: () => {
          throw new Error(
            'No API factory available for dependency apiRef{plugin.signal.service}',
          );
        },
      }),
    ).toBeUndefined();

    const api: SignalApi = {
      subscribe: jest.fn(() => ({ unsubscribe: jest.fn() })),
    };
    expect(
      getOptionalSignalApi({
        get: ref => (ref === signalApiRef ? (api as never) : undefined),
      }),
    ).toBe(api);
  });

  it('subscribes safely and falls back cleanly when subscribe or unsubscribe throws', () => {
    const onEvent = jest.fn();
    expect(subscribeOptionalSignal(undefined, onEvent)).toBeUndefined();

    const throwingApi: SignalApi = {
      subscribe: () => {
        throw new Error('signals transport unavailable');
      },
    };
    expect(subscribeOptionalSignal(throwingApi, onEvent)).toBeUndefined();

    let handler: ((message: unknown) => void) | undefined;
    const unsubscribeMock = jest.fn(() => {
      throw new Error('already closed');
    });
    const liveApi: SignalApi = {
      subscribe: (channel, cb) => {
        expect(channel).toBe(AI_CHAT_SIGNAL_CHANNEL);
        handler = cb as (message: unknown) => void;
        return { unsubscribe: unsubscribeMock };
      },
    };
    const cleanup = subscribeOptionalSignal(liveApi, onEvent);
    expect(cleanup).toBeDefined();
    handler?.({ sessionId: 's-1', activity: 'running' });
    handler?.({ sessionId: '', activity: 'running' });
    handler?.({ sessionId: 's-1', taskId: 'wf-1', status: 'completed' });
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledWith({
      sessionId: 's-1',
      activity: 'running',
    });
    expect(() => cleanup?.()).not.toThrow();
    expect(unsubscribeMock).toHaveBeenCalledTimes(1);
  });

  it('parses and delivers terminal async-task signals while ignoring session activity events', () => {
    expect(
      parseAsyncTaskSignal({
        sessionId: 's-1',
        taskId: 'wf-1',
        status: 'completed',
      }),
    ).toEqual({ sessionId: 's-1', taskId: 'wf-1', status: 'completed' });
    expect(
      parseAsyncTaskSignal({ sessionId: 's-1', activity: 'replied' }),
    ).toBeUndefined();

    expect(createAsyncTaskSignalSource(undefined)).toBeUndefined();
    expect(
      subscribeOptionalAsyncTaskSignal(undefined, jest.fn()),
    ).toBeUndefined();

    let handler: ((message: unknown) => void) | undefined;
    const unsubscribeMock = jest.fn();
    const liveApi: SignalApi = {
      subscribe: (channel, cb) => {
        expect(channel).toBe(AI_CHAT_SIGNAL_CHANNEL);
        handler = cb as (message: unknown) => void;
        return { unsubscribe: unsubscribeMock };
      },
    };
    const source = createAsyncTaskSignalSource(liveApi);
    expect(source).toBeDefined();
    const listener = jest.fn();
    const stop = source!.subscribe(listener);

    handler?.({ sessionId: 's-1', activity: 'replied' });
    handler?.({ sessionId: 's-1', taskId: 'wf-1', status: 'working' });
    handler?.({ sessionId: 's-1', taskId: 'wf-1', status: 'failed' });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({
      sessionId: 's-1',
      taskId: 'wf-1',
      status: 'failed',
    });
    stop();
    expect(unsubscribeMock).toHaveBeenCalledTimes(1);
  });
});
