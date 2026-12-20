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

import { act, renderHook } from '@testing-library/react';
import type { ChatDelegationStatus } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  DELEGATION_LIVE_REFRESH_MS,
  useDelegationLiveRefresh,
} from './useDelegationLiveRefresh';

/**
 * jsdom reports `document.hidden` as true. Polling must see a visible page
 * unless a test hides it on purpose.
 */
function mockDocumentHidden() {
  let hidden = false;
  let previous: PropertyDescriptor | undefined;
  let installed = false;
  return {
    install() {
      if (installed) return;
      previous = Object.getOwnPropertyDescriptor(document, 'hidden');
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => hidden,
      });
      installed = true;
    },
    set(next: boolean) {
      hidden = next;
    },
    restore() {
      if (!installed) return;
      if (previous) {
        Object.defineProperty(document, 'hidden', previous);
      } else {
        delete (document as { hidden?: boolean }).hidden;
      }
      installed = false;
    },
  };
}

describe('useDelegationLiveRefresh', () => {
  const visibility = mockDocumentHidden();

  beforeAll(() => {
    visibility.install();
  });

  beforeEach(() => {
    jest.useFakeTimers();
    visibility.set(false);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  afterAll(() => {
    visibility.restore();
  });

  function mount(options: {
    enabled?: boolean;
    sessionId?: string;
    chains: { status: ChatDelegationStatus }[];
    refresh: () => Promise<void> | void;
    intervalMs?: number;
  }) {
    const intervalMs = options.intervalMs ?? 1000;
    return renderHook(
      (props: {
        enabled: boolean;
        sessionId: string;
        chains: { status: ChatDelegationStatus }[];
        refresh: () => Promise<void> | void;
      }) =>
        useDelegationLiveRefresh({
          enabled: props.enabled,
          sessionId: props.sessionId,
          chains: props.chains,
          refresh: props.refresh,
          intervalMs,
        }),
      {
        initialProps: {
          enabled: options.enabled ?? true,
          sessionId: options.sessionId ?? 's-1',
          chains: options.chains,
          refresh: options.refresh,
        },
      },
    );
  }

  it('polls only while a chain is queued, active, or reporting', async () => {
    const refresh = jest.fn(async () => {});
    const live: ChatDelegationStatus[] = ['queued', 'active', 'reporting'];
    for (const status of live) {
      refresh.mockClear();
      const hook = mount({ chains: [{ status }], refresh });
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      expect(refresh).toHaveBeenCalledTimes(1);
      hook.unmount();
    }

    const terminal: ChatDelegationStatus[] = [
      'completed',
      'failed',
      'cancelled',
      'expired',
      'tripped',
    ];
    for (const status of terminal) {
      refresh.mockClear();
      const hook = mount({
        chains: [{ status }, { status: 'completed' }],
        refresh,
      });
      await act(async () => {
        jest.advanceTimersByTime(DELEGATION_LIVE_REFRESH_MS * 4);
      });
      expect(refresh).not.toHaveBeenCalled();
      hook.unmount();
    }
  });

  it('does not poll when delegation is disabled or there are no chains', async () => {
    const refresh = jest.fn(async () => {});
    const disabled = mount({
      enabled: false,
      chains: [{ status: 'active' }],
      refresh,
    });
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(refresh).not.toHaveBeenCalled();
    disabled.unmount();

    const empty = mount({ chains: [], refresh });
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(refresh).not.toHaveBeenCalled();
    empty.unmount();
  });

  it('waits for the interval and skips a tick while a refresh is in flight', async () => {
    let release: () => void = () => {};
    const refresh = jest.fn(
      () =>
        new Promise<void>(resolve => {
          release = resolve;
        }),
    );
    mount({ chains: [{ status: 'active' }], refresh, intervalMs: 5000 });

    await act(async () => {
      jest.advanceTimersByTime(4999);
    });
    expect(refresh).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    release();
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('pauses while the document is hidden, then refreshes and resumes', async () => {
    const refresh = jest.fn(async () => {});
    mount({ chains: [{ status: 'reporting' }], refresh, intervalMs: 1000 });

    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    visibility.set(true);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(refresh).toHaveBeenCalledTimes(1);

    visibility.set(false);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(refresh).toHaveBeenCalledTimes(2);

    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('removes the timer and the visibility listener on unmount and when polling stops', async () => {
    const refresh = jest.fn(async () => {});
    const removeSpy = jest.spyOn(document, 'removeEventListener');
    const before = jest.getTimerCount();
    const hook = mount({
      chains: [{ status: 'active' }],
      refresh,
      intervalMs: 1000,
    });
    expect(jest.getTimerCount()).toBe(before + 1);

    hook.rerender({
      enabled: true,
      sessionId: 's-1',
      chains: [{ status: 'completed' }],
      refresh,
    });
    expect(jest.getTimerCount()).toBe(before);
    expect(removeSpy).toHaveBeenCalledWith(
      'visibilitychange',
      expect.any(Function),
    );

    removeSpy.mockClear();
    hook.rerender({
      enabled: true,
      sessionId: 's-1',
      chains: [{ status: 'queued' }],
      refresh,
    });
    expect(jest.getTimerCount()).toBe(before + 1);
    hook.unmount();
    expect(jest.getTimerCount()).toBe(before);
    expect(removeSpy).toHaveBeenCalledWith(
      'visibilitychange',
      expect.any(Function),
    );
    removeSpy.mockRestore();

    await act(async () => {
      jest.advanceTimersByTime(10_000);
    });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('drops the previous session timer and calls only the latest refresh', async () => {
    const refreshA = jest.fn(async () => {});
    const refreshB = jest.fn(async () => {});
    const removeSpy = jest.spyOn(document, 'removeEventListener');
    const hook = mount({
      sessionId: 's-1',
      chains: [{ status: 'active' }],
      refresh: refreshA,
      intervalMs: 1000,
    });
    const timersWhileLive = jest.getTimerCount();

    hook.rerender({
      enabled: true,
      sessionId: 's-2',
      chains: [{ status: 'active' }],
      refresh: refreshB,
    });
    expect(removeSpy).toHaveBeenCalledWith(
      'visibilitychange',
      expect.any(Function),
    );
    expect(jest.getTimerCount()).toBe(timersWhileLive);

    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(refreshA).not.toHaveBeenCalled();
    expect(refreshB).toHaveBeenCalledTimes(1);

    hook.rerender({
      enabled: true,
      sessionId: 's-2',
      chains: [{ status: 'completed' }],
      refresh: refreshB,
    });
    const calls = refreshB.mock.calls.length;
    await act(async () => {
      jest.advanceTimersByTime(10_000);
    });
    expect(refreshB).toHaveBeenCalledTimes(calls);
    expect(refreshA).not.toHaveBeenCalled();
    removeSpy.mockRestore();
    hook.unmount();
  });
});
