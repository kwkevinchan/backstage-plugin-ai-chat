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

import { TestApiProvider } from '@backstage/test-utils';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { refusal } from '../../testData';
import { useThreadListLiveUpdates } from './useThreadListLiveUpdates';

// The store of assistant-ui is replaced by a state that the test sets.
const reload = jest.fn(async () => {});
const store = {
  threads: {
    threadItems: [] as unknown[],
    loadError: undefined as unknown,
    isLoading: false,
  },
};
jest.mock('@assistant-ui/react', () => ({
  useAui: () => ({ threads: { reload } }),
  useAuiState: (select: (state: typeof store) => unknown) => select(store),
}));

const wrapper = ({ children }: { children: ReactNode }) => (
  <TestApiProvider apis={[]}>{children}</TestApiProvider>
);

const FALLBACK_MS = 15_000;

describe('useThreadListLiveUpdates polling', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    reload.mockClear();
    store.threads.loadError = undefined;
    store.threads.isLoading = false;
  });
  afterEach(() => jest.useRealTimers());

  async function tick(ms: number) {
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
  }

  it('reads the list on every poll while nothing is wrong', async () => {
    renderHook(() => useThreadListLiveUpdates(''), { wrapper });
    await tick(FALLBACK_MS);
    expect(reload).toHaveBeenCalledTimes(1);
    await tick(FALLBACK_MS);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('does not poll while paused, and reads once when it is not paused any more', async () => {
    const { rerender } = renderHook(
      ({ paused }) => useThreadListLiveUpdates('', { paused }),
      { wrapper, initialProps: { paused: true } },
    );
    await tick(FALLBACK_MS * 4);
    expect(reload).not.toHaveBeenCalled();
    await act(async () => {
      rerender({ paused: false });
    });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('backs off after the list was refused with a 403', async () => {
    const { rerender } = renderHook(() => useThreadListLiveUpdates(''), {
      wrapper,
    });
    store.threads.loadError = await refusal(403, 'NotAllowedError');
    rerender();
    // The first failure leaves the list alone for two intervals: the poll
    // after one interval does not read it.
    await tick(FALLBACK_MS + 1000);
    expect(reload).not.toHaveBeenCalled();
    await tick(FALLBACK_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('polls as before once the list can be read again', async () => {
    const { rerender } = renderHook(() => useThreadListLiveUpdates(''), {
      wrapper,
    });
    store.threads.loadError = await refusal(429, 'TooMany');
    rerender();
    store.threads.loadError = undefined;
    rerender();
    await tick(FALLBACK_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
