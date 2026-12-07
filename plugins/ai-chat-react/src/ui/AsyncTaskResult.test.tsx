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

  it('registers one result component per action id', () => {
    expect(
      asyncTaskToolResults(['demo:start', 'temporal:start-workflow']).map(
        item => item.actionId,
      ),
    ).toEqual(['demo:start', 'temporal:start-workflow']);
  });
});
