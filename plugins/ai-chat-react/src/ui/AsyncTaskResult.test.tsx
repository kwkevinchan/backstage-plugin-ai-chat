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
  discoveryApiRef,
  fetchApiRef,
  type DiscoveryApi,
  type FetchApi,
} from '@backstage/core-plugin-api';
import { TestApiProvider } from '@backstage/test-utils';
import {
  ASYNC_TASK_CONTRACT_VERSION,
  ASYNC_TASK_KIND,
  type AsyncTaskSignal,
  type AsyncTaskSnapshot,
  type AsyncTaskStatus,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { fireEvent, render, screen, act } from '@testing-library/react';
import {
  aiChatPanelApiRef,
  type AiChatLaunchRequest,
  type AiChatPanelApi,
} from '../api';
import { asyncTaskToolResults } from '../asyncTaskResults';
import { AsyncTaskResult } from './AsyncTaskResult';
import { AsyncTaskActionsProvider } from './asyncTaskActions';
import {
  AsyncTaskSignalsProvider,
  type AsyncTaskSignalSource,
} from './asyncTaskSignals';

function task(
  status: AsyncTaskStatus,
  extra: Partial<AsyncTaskSnapshot> = {},
): AsyncTaskSnapshot {
  return {
    version: ASYNC_TASK_CONTRACT_VERSION,
    kind: ASYNC_TASK_KIND,
    sourceId: 'demo',
    sessionId: 's1',
    taskId: 'wf-1',
    status,
    ...extra,
  };
}

function panelApi(): AiChatPanelApi & {
  requests: Array<AiChatLaunchRequest | undefined>;
} {
  const requests: Array<AiChatLaunchRequest | undefined> = [];
  return {
    requests,
    isOpen: () => false,
    open(request) {
      requests.push(request);
    },
    close() {},
    subscribe: () => () => {},
  };
}

function renderTask(
  output: unknown,
  options: {
    fetch?: FetchApi['fetch'];
    status?: 'running' | 'complete' | 'failed';
    errorText?: string;
    readOnly?: boolean;
  } = {},
) {
  const panel = panelApi();
  const fetch = options.fetch ?? jest.fn();
  const discovery: DiscoveryApi = {
    getBaseUrl: async () => 'http://backstage.example/api/ai-chat',
  };
  const view = render(
    <TestApiProvider
      apis={[
        [aiChatPanelApiRef, panel],
        [discoveryApiRef, discovery],
        [fetchApiRef, { fetch }],
      ]}
    >
      <AsyncTaskResult
        actionId="demo:start"
        input={{}}
        status={options.status ?? 'complete'}
        output={output}
        errorText={options.errorText}
        readOnly={options.readOnly}
      />
    </TestApiProvider>,
  );
  return { ...view, panel, fetch: fetch as jest.Mock };
}

describe('AsyncTaskResult', () => {
  it('renders working, input-required, completed, failed and canceled', () => {
    const { rerender, panel } = renderTask(
      task('working', { progress: { percent: 40, current: 'Reading logs' } }),
    );
    expect(screen.getByTestId('async-task').getAttribute('data-status')).toBe(
      'working',
    );
    expect(screen.getByText('Working')).toBeTruthy();
    expect(screen.getByText('40% Reading logs')).toBeTruthy();

    rerender(
      <TestApiProvider
        apis={[
          [aiChatPanelApiRef, panel],
          [
            discoveryApiRef,
            { getBaseUrl: async () => 'http://backstage.example/api/ai-chat' },
          ],
          [fetchApiRef, { fetch: jest.fn() }],
        ]}
      >
        <AsyncTaskResult
          actionId="demo:start"
          input={{}}
          status="complete"
          output={task('input-required', { awaited: 'group:default/sre' })}
        />
      </TestApiProvider>,
    );
    expect(screen.getByText('Waiting for input')).toBeTruthy();
    expect(screen.getByText('Waiting for group:default/sre')).toBeTruthy();

    rerender(
      <TestApiProvider
        apis={[
          [aiChatPanelApiRef, panel],
          [
            discoveryApiRef,
            { getBaseUrl: async () => 'http://backstage.example/api/ai-chat' },
          ],
          [fetchApiRef, { fetch: jest.fn() }],
        ]}
      >
        <AsyncTaskResult
          actionId="demo:start"
          input={{}}
          status="complete"
          output={task('completed', {
            summary: 'The investigation finished.',
            detailUrl: 'https://temporal.example/wf-1',
            artifacts: [
              { name: 'report', url: 'https://temporal.example/report' },
              {
                name: 'skip',
                // eslint-disable-next-line no-script-url -- an address the card refuses
                url: 'javascript:alert(1)',
              },
            ],
          })}
        />
      </TestApiProvider>,
    );
    expect(screen.getByText('Completed')).toBeTruthy();
    expect(screen.getByText('The investigation finished.')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Open details' }).getAttribute('href'),
    ).toBe('https://temporal.example/wf-1');
    expect(
      screen.getByRole('link', { name: 'report' }).getAttribute('href'),
    ).toBe('https://temporal.example/report');
    expect(screen.getByText('skip').closest('a')).toBeNull();

    rerender(
      <TestApiProvider
        apis={[
          [aiChatPanelApiRef, panel],
          [
            discoveryApiRef,
            { getBaseUrl: async () => 'http://backstage.example/api/ai-chat' },
          ],
          [fetchApiRef, { fetch: jest.fn() }],
        ]}
      >
        <AsyncTaskResult
          actionId="demo:start"
          input={{}}
          status="complete"
          output={task('failed', {
            error: 'boom\n    at worker (file.js:1:1)',
          })}
        />
      </TestApiProvider>,
    );
    expect(screen.getByText('Failed')).toBeTruthy();
    expect(screen.getByText('boom')).toBeTruthy();
    expect(screen.queryByText(/at worker/)).toBeNull();

    rerender(
      <TestApiProvider
        apis={[
          [aiChatPanelApiRef, panel],
          [
            discoveryApiRef,
            { getBaseUrl: async () => 'http://backstage.example/api/ai-chat' },
          ],
          [fetchApiRef, { fetch: jest.fn() }],
        ]}
      >
        <AsyncTaskResult
          actionId="demo:start"
          input={{}}
          status="complete"
          output={task('canceled')}
        />
      </TestApiProvider>,
    );
    expect(screen.getByText('Canceled')).toBeTruthy();
  });

  it('does not inject raw HTML', () => {
    const { container } = renderTask(
      task('completed', { summary: '<img src=x onerror=alert(1)>' }),
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.innerHTML).not.toContain('<img');
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('brings the task back into the chat as a reference', () => {
    const { panel } = renderTask(
      task('completed', {
        summary: 'The investigation finished.',
        detailUrl: 'https://temporal.example/wf-1',
      }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Bring back into the chat' }),
    );
    expect(panel.requests).toEqual([
      {
        references: [
          {
            kind: 'text',
            title: 'Task wf-1',
            text: 'Task wf-1\nStatus: completed\nThe investigation finished.',
            url: 'https://temporal.example/wf-1',
          },
        ],
      },
    ]);
  });

  it('polls until the task is terminal and pauses while the tab is hidden', async () => {
    jest.useFakeTimers();
    let hidden = false;
    const original = Object.getOwnPropertyDescriptor(document, 'hidden');
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });
    const completed = task('completed', {
      summary: 'The investigation finished.',
    });
    const fetch = jest.fn(async (_url: string) => ({
      ok: true,
      status: 200,
      json: async () => completed,
    }));
    renderTask(task('working'), {
      fetch: fetch as unknown as FetchApi['fetch'],
    });
    expect(fetch).not.toHaveBeenCalled();

    hidden = true;
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(fetch).not.toHaveBeenCalled();

    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(fetch.mock.calls[0][0])).toBe(
      'http://backstage.example/api/ai-chat/sessions/s1/async-tasks/wf-1',
    );
    expect(screen.getByText('Completed')).toBeTruthy();
    expect(screen.getByText('The investigation finished.')).toBeTruthy();

    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    expect(fetch).toHaveBeenCalledTimes(1);

    if (original) Object.defineProperty(document, 'hidden', original);
    jest.useRealTimers();
  });

  describe('polling that is refused or does not help', () => {
    const answer = (
      status: number,
      body: unknown = {},
      headers: Record<string, string> = {},
    ) => ({
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers(headers),
      json: async () => body,
    });

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    async function advance(ms: number) {
      await act(async () => {
        jest.advanceTimersByTime(ms);
      });
    }

    it('waits as long as Retry-After of a 429 asks', async () => {
      const fetch = jest
        .fn()
        .mockResolvedValueOnce(answer(429, {}, { 'Retry-After': '60' }))
        .mockResolvedValue(answer(200, task('completed')));
      renderTask(task('working'), {
        fetch: fetch as unknown as FetchApi['fetch'],
      });
      await advance(1000);
      expect(fetch).toHaveBeenCalledTimes(1);
      // Nothing for 59 seconds, although the backoff alone would ask again.
      await advance(58_000);
      expect(fetch).toHaveBeenCalledTimes(1);
      await advance(2000);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Completed')).toBeTruthy();
    });

    it.each([401, 403, 404])('stops asking after a %s', async status => {
      const fetch = jest.fn().mockResolvedValue(answer(status));
      renderTask(task('working'), {
        fetch: fetch as unknown as FetchApi['fetch'],
      });
      await advance(1000);
      expect(fetch).toHaveBeenCalledTimes(1);
      await advance(10 * 60_000);
      expect(fetch).toHaveBeenCalledTimes(1);
      // The card keeps what it has.
      expect(screen.getByText('Working')).toBeTruthy();
    });

    it('keeps asking, with a backoff, after a 500', async () => {
      const fetch = jest.fn().mockResolvedValue(answer(500));
      renderTask(task('working'), {
        fetch: fetch as unknown as FetchApi['fetch'],
      });
      await advance(1000);
      expect(fetch).toHaveBeenCalledTimes(1);
      await advance(2000);
      expect(fetch).toHaveBeenCalledTimes(2);
      await advance(4000);
      expect(fetch).toHaveBeenCalledTimes(3);
    });

    it('asks less often while the status is unknown', async () => {
      const fetch = jest.fn().mockResolvedValue(answer(200, task('unknown')));
      renderTask(task('working'), {
        fetch: fetch as unknown as FetchApi['fetch'],
      });
      await advance(1000);
      expect(fetch).toHaveBeenCalledTimes(1);
      await advance(30_000);
      expect(fetch).toHaveBeenCalledTimes(1);
      await advance(30_000);
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('does not ask on a screen that is read only', async () => {
      const fetch = jest.fn().mockResolvedValue(answer(200, task('completed')));
      renderTask(task('working'), {
        fetch: fetch as unknown as FetchApi['fetch'],
        readOnly: true,
      });
      await advance(10 * 60_000);
      expect(fetch).not.toHaveBeenCalled();
      expect(screen.getByText('Working')).toBeTruthy();
    });
  });

  it('marks a failed call that has no task as failed', () => {
    renderTask(undefined, { status: 'failed', errorText: 'The call failed' });
    expect(screen.getByTestId('async-task').getAttribute('data-status')).toBe(
      'failed',
    );
    expect(screen.getByText('Failed')).toBeTruthy();
  });

  it('shows sign-in again only when exchange is on and the task asks for it', () => {
    const reauth = jest.fn().mockResolvedValue(undefined);
    const output = task('completed', {
      reauthRequired: true,
      note: 'Dispatched without user authorization for upstream services.',
      requestedBy: 'user:default/jane',
    });
    const panel = panelApi();
    const apis = [
      [aiChatPanelApiRef, panel],
      [
        discoveryApiRef,
        { getBaseUrl: async () => 'http://backstage.example/api/ai-chat' },
      ],
      [fetchApiRef, { fetch: jest.fn() }],
    ] as const;
    const { rerender } = render(
      <TestApiProvider apis={apis as never}>
        <AsyncTaskActionsProvider
          value={{
            tokenExchangeEnabled: true,
            viewerRef: 'user:default/jane',
            reauth,
          }}
        >
          <AsyncTaskResult
            actionId="demo:start"
            input={{}}
            status="complete"
            output={output}
          />
        </AsyncTaskActionsProvider>
      </TestApiProvider>,
    );
    expect(
      screen.getByText(
        'Dispatched without user authorization for upstream services.',
      ),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Authorization expired. Sign in again to continue.',
      }),
    );
    expect(reauth).toHaveBeenCalledWith('s1', 'wf-1');

    rerender(
      <TestApiProvider apis={apis as never}>
        <AsyncTaskResult
          actionId="demo:start"
          input={{}}
          status="complete"
          output={output}
        />
      </TestApiProvider>,
    );
    expect(
      screen.queryByRole('button', {
        name: 'Authorization expired. Sign in again to continue.',
      }),
    ).toBeNull();
  });

  it('registers one result component per action id', () => {
    expect(
      asyncTaskToolResults(['demo:start', 'temporal:start-workflow']).map(
        item => item.actionId,
      ),
    ).toEqual(['demo:start', 'temporal:start-workflow']);
  });

  it('refreshes immediately on a matching task signal without waiting for the poll timer', async () => {
    jest.useFakeTimers();
    try {
      const listeners = new Set<(event: AsyncTaskSignal) => void>();
      const signalSource: AsyncTaskSignalSource = {
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
      const emit = (event: AsyncTaskSignal) => {
        for (const fn of [...listeners]) fn(event);
      };

      const fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () =>
          task('completed', { summary: 'Finished via signal push' }),
      });
      const panel = panelApi();
      const discovery: DiscoveryApi = {
        getBaseUrl: async () => 'http://backstage.example/api/ai-chat',
      };

      render(
        <TestApiProvider
          apis={[
            [aiChatPanelApiRef, panel],
            [discoveryApiRef, discovery],
            [fetchApiRef, { fetch }],
          ]}
        >
          <AsyncTaskSignalsProvider value={signalSource}>
            <AsyncTaskResult
              actionId="demo:start"
              input={{}}
              status="complete"
              output={task('working')}
            />
          </AsyncTaskSignalsProvider>
        </TestApiProvider>,
      );

      // Unrelated task or session signal does not trigger an immediate fetch.
      await act(async () => {
        emit({ sessionId: 's1', taskId: 'other-wf', status: 'completed' });
        emit({ sessionId: 'other-s', taskId: 'wf-1', status: 'completed' });
        await Promise.resolve();
      });
      expect(fetch).not.toHaveBeenCalled();

      // Matching signal triggers an immediate refresh with zero timer advancement.
      await act(async () => {
        emit({ sessionId: 's1', taskId: 'wf-1', status: 'completed' });
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(fetch).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('async-task').getAttribute('data-status')).toBe(
        'completed',
      );
      expect(screen.getByText('Completed')).toBeTruthy();
      expect(screen.getByText('Finished via signal push')).toBeTruthy();

      // Terminal snapshot stops further polling.
      await act(async () => {
        jest.advanceTimersByTime(60_000);
        await Promise.resolve();
      });
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('shows signaled terminal status on 429 and fetches full details on the next poll', async () => {
    jest.useFakeTimers();
    try {
      const listeners = new Set<(event: AsyncTaskSignal) => void>();
      const signalSource: AsyncTaskSignalSource = {
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
      const emit = (event: AsyncTaskSignal) => {
        for (const fn of [...listeners]) fn(event);
      };

      const fetch = jest
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          headers: new Headers({ 'Retry-After': '10' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () =>
            task('failed', { error: 'Detailed failure reason' }),
        });

      const panel = panelApi();
      const discovery: DiscoveryApi = {
        getBaseUrl: async () => 'http://backstage.example/api/ai-chat',
      };

      render(
        <TestApiProvider
          apis={[
            [aiChatPanelApiRef, panel],
            [discoveryApiRef, discovery],
            [fetchApiRef, { fetch }],
          ]}
        >
          <AsyncTaskSignalsProvider value={signalSource}>
            <AsyncTaskResult
              actionId="demo:start"
              input={{}}
              status="complete"
              output={task('working')}
            />
          </AsyncTaskSignalsProvider>
        </TestApiProvider>,
      );

      // Signal arrives -> immediate refresh returns 429 -> card updates status text right away.
      await act(async () => {
        emit({ sessionId: 's1', taskId: 'wf-1', status: 'failed' });
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(fetch).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('async-task').getAttribute('data-status')).toBe(
        'failed',
      );
      expect(screen.getByText('Failed')).toBeTruthy();
      expect(screen.queryByText('Detailed failure reason')).toBeNull();

      // Next poll after Retry-After fetches the full error content and stops polling.
      await act(async () => {
        jest.advanceTimersByTime(10_000);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(fetch).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Failed')).toBeTruthy();
      expect(screen.getByText('Detailed failure reason')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('waits for Retry-After instead of immediately retrying when a signal arrives during an in-flight 429 read', async () => {
    jest.useFakeTimers();
    try {
      const listeners = new Set<(event: AsyncTaskSignal) => void>();
      const signalSource: AsyncTaskSignalSource = {
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
      const emit = (event: AsyncTaskSignal) => {
        for (const fn of [...listeners]) fn(event);
      };

      let resolveFirst!: (value: unknown) => void;
      const firstResponse = new Promise(resolve => {
        resolveFirst = resolve;
      });
      const fetch = jest
        .fn()
        .mockReturnValueOnce(firstResponse)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () =>
            task('completed', { summary: 'Fetched after Retry-After' }),
        });

      const panel = panelApi();
      const discovery: DiscoveryApi = {
        getBaseUrl: async () => 'http://backstage.example/api/ai-chat',
      };

      render(
        <TestApiProvider
          apis={[
            [aiChatPanelApiRef, panel],
            [discoveryApiRef, discovery],
            [fetchApiRef, { fetch }],
          ]}
        >
          <AsyncTaskSignalsProvider value={signalSource}>
            <AsyncTaskResult
              actionId="demo:start"
              input={{}}
              status="complete"
              output={task('working')}
            />
          </AsyncTaskSignalsProvider>
        </TestApiProvider>,
      );

      // Start the initial scheduled poll (1000ms); keep the request in flight.
      await act(async () => {
        jest.advanceTimersByTime(1000);
        await Promise.resolve();
      });
      expect(fetch).toHaveBeenCalledTimes(1);

      // Signal arrives while the first read is still in flight, then that read returns 429 with Retry-After: 10.
      await act(async () => {
        emit({ sessionId: 's1', taskId: 'wf-1', status: 'completed' });
        resolveFirst({
          ok: false,
          status: 429,
          headers: new Headers({ 'Retry-After': '10' }),
        });
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      // Card shows signaled terminal status immediately, and NO second fetch is fired right away.
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('async-task').getAttribute('data-status')).toBe(
        'completed',
      );
      expect(screen.getByText('Completed')).toBeTruthy();

      // Still no retry before Retry-After elapses.
      await act(async () => {
        jest.advanceTimersByTime(9000);
        await Promise.resolve();
      });
      expect(fetch).toHaveBeenCalledTimes(1);

      // After 10s total, retries once and loads full summary.
      await act(async () => {
        jest.advanceTimersByTime(1000);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Fetched after Retry-After')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('falls back to the polling interval when an in-flight 429 with a queued signal has no Retry-After header', async () => {
    jest.useFakeTimers();
    try {
      const listeners = new Set<(event: AsyncTaskSignal) => void>();
      const signalSource: AsyncTaskSignalSource = {
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
      const emit = (event: AsyncTaskSignal) => {
        for (const fn of [...listeners]) fn(event);
      };

      let resolveFirst!: (value: unknown) => void;
      const firstResponse = new Promise(resolve => {
        resolveFirst = resolve;
      });
      const fetch = jest
        .fn()
        .mockReturnValueOnce(firstResponse)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () =>
            task('canceled', { summary: 'Fetched after backoff interval' }),
        });

      const panel = panelApi();
      const discovery: DiscoveryApi = {
        getBaseUrl: async () => 'http://backstage.example/api/ai-chat',
      };

      render(
        <TestApiProvider
          apis={[
            [aiChatPanelApiRef, panel],
            [discoveryApiRef, discovery],
            [fetchApiRef, { fetch }],
          ]}
        >
          <AsyncTaskSignalsProvider value={signalSource}>
            <AsyncTaskResult
              actionId="demo:start"
              input={{}}
              status="complete"
              output={task('working')}
            />
          </AsyncTaskSignalsProvider>
        </TestApiProvider>,
      );

      await act(async () => {
        jest.advanceTimersByTime(1000);
        await Promise.resolve();
      });
      expect(fetch).toHaveBeenCalledTimes(1);

      await act(async () => {
        emit({ sessionId: 's1', taskId: 'wf-1', status: 'canceled' });
        resolveFirst({
          ok: false,
          status: 429,
          headers: new Headers(),
        });
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      // No immediate retry; backoff delay doubled from 1000ms to 2000ms.
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('async-task').getAttribute('data-status')).toBe(
        'canceled',
      );

      await act(async () => {
        jest.advanceTimersByTime(1500);
        await Promise.resolve();
      });
      expect(fetch).toHaveBeenCalledTimes(1);

      await act(async () => {
        jest.advanceTimersByTime(500);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Fetched after backoff interval')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });
});
