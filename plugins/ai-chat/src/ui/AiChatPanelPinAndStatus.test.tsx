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

import { Route, Routes } from 'react-router-dom';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { aiChatPanelApiRef } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { aiChatApiRef } from '../api';
import {
  AI_CHAT_SIGNAL_CHANNEL,
  signalApiRef,
  type SignalApi,
} from '../application/signals';
import { createAiChatPanelStore } from '../application/panelStore';
import {
  PANEL_DEFAULT_PINNED,
  PANEL_PINNED_STORAGE_KEY,
  readStoredPanelPinned,
} from '../application/usePanelPinned';
import { mockApi, session, streamResponse } from '../testData';
import { AiChatPanel } from './AiChatPanel';

function createMockSignals() {
  const listeners = new Set<(message: unknown) => void>();
  const api: SignalApi = {
    subscribe: jest.fn((channel: string, cb: (message: unknown) => void) => {
      if (channel === AI_CHAT_SIGNAL_CHANNEL) {
        listeners.add(cb);
      }
      return {
        unsubscribe: () => {
          listeners.delete(cb);
        },
      };
    }),
  };
  return {
    api,
    emit(message: unknown) {
      for (const listener of listeners) listener(message);
    },
  };
}

async function renderPanelWithSignals(
  options: {
    api?: ReturnType<typeof mockApi>;
    signals?: SignalApi;
    entry?: string;
  } = {},
) {
  const api = options.api ?? mockApi();
  const panelApi = createAiChatPanelStore();
  const apis: Array<readonly [never, never]> = [
    [aiChatApiRef as never, api as never],
    [aiChatPanelApiRef as never, panelApi as never],
  ];
  if (options.signals) {
    apis.push([signalApiRef as never, options.signals as never]);
  }
  const view = await renderInTestApp(
    <TestApiProvider apis={apis}>
      <main>
        <div data-testid="outside-content">Main catalog content</div>
        <input aria-label="Page search" />
      </main>
      <Routes>
        <Route path="/catalog" element={<div>Catalog</div>} />
        <Route path="/ai-chat/*" element={<div>Chat root</div>} />
      </Routes>
      <AiChatPanel />
    </TestApiProvider>,
    { routeEntries: [options.entry ?? '/catalog'] },
  );
  return { api, panelApi, ...view };
}

describe('AiChatPanel pin mode and collapsed status indicator', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('toggles Pin state with aria-pressed, persists to localStorage, and falls back safely on invalid storage', async () => {
    window.localStorage.setItem(PANEL_PINNED_STORAGE_KEY, 'not-a-bool');
    expect(readStoredPanelPinned()).toBe(PANEL_DEFAULT_PINNED);

    const getItemSpy = jest
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('storage blocked');
      });
    expect(readStoredPanelPinned()).toBe(PANEL_DEFAULT_PINNED);
    getItemSpy.mockRestore();

    window.localStorage.clear();
    await renderPanelWithSignals();

    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    const pinButton = screen.getByRole('button', { name: 'Pin AI chat panel' });
    expect(pinButton).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(pinButton);
    expect(pinButton).toHaveAttribute('aria-pressed', 'false');
    expect(window.localStorage.getItem(PANEL_PINNED_STORAGE_KEY)).toBe('false');

    await userEvent.click(pinButton);
    expect(pinButton).toHaveAttribute('aria-pressed', 'true');
    expect(window.localStorage.getItem(PANEL_PINNED_STORAGE_KEY)).toBe('true');
  });

  it('stays open on outside click when pinned, and auto-collapses on outside click or Escape when unpinned', async () => {
    const api = mockApi();
    api.sendMessage.mockResolvedValue(
      streamResponse([
        { type: 'start', messageId: 'run_r-1' },
        { type: 'start-step' },
        { type: 'text-start', id: 't' },
        { type: 'text-delta', id: 't', delta: 'Still mounted!' },
        { type: 'text-end', id: 't' },
        { type: 'finish-step' },
        { type: 'finish', finishReason: 'stop' },
      ]),
    );
    await renderPanelWithSignals({ api });

    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    await userEvent.type(screen.getByLabelText('Message'), 'hello{Enter}');
    expect(await screen.findByText('Still mounted!')).toBeInTheDocument();

    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    const outside = screen.getByTestId('outside-content');

    // Pinned by default: clicking outside keeps the panel open.
    fireEvent.pointerDown(outside);
    expect(aside).not.toHaveAttribute('hidden');

    // Unpin: clicking inside the panel keeps it open.
    const pinButton = screen.getByRole('button', { name: 'Pin AI chat panel' });
    await userEvent.click(pinButton);
    expect(pinButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.pointerDown(aside);
    expect(aside).not.toHaveAttribute('hidden');

    // Clicking outside auto-collapses the panel while keeping the active conversation mounted.
    fireEvent.pointerDown(outside);
    expect(aside).toHaveAttribute('hidden');
    expect(aside).toHaveTextContent('Still mounted!');
    expect(
      screen.getByRole('button', { name: 'Open AI chat' }),
    ).toBeInTheDocument();

    // Reopen (unpinned persisted): Escape inside external input does NOT collapse.
    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    expect(aside).not.toHaveAttribute('hidden');
    const externalInput = screen.getByLabelText('Page search');
    externalInput.focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(aside).not.toHaveAttribute('hidden');

    // Escape when focus is on body (outside inputs/popovers) auto-collapses.
    externalInput.blur();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(aside).toHaveAttribute('hidden');
  });

  it('shows running, waiting_approval, and unread replied indicators via Signals and clears unread on reopen', async () => {
    const signals = createMockSignals();
    await renderPanelWithSignals({ signals: signals.api });

    // Idle initially: no status dot.
    expect(
      screen.getByRole('button', { name: 'Open AI chat' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('panel-status-indicator'),
    ).not.toBeInTheDocument();

    // Running signal.
    act(() => {
      signals.emit({ sessionId: 's-1', activity: 'running' });
    });
    expect(
      screen.getByRole('button', { name: 'AI Chat (running)' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('panel-status-indicator')).toHaveAttribute(
      'data-status',
      'running',
    );

    // Waiting approval takes priority over running.
    act(() => {
      signals.emit({ sessionId: 's-2', activity: 'waiting_approval' });
    });
    expect(
      screen.getByRole('button', { name: 'AI Chat (waiting for approval)' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('panel-status-indicator')).toHaveAttribute(
      'data-status',
      'waiting_approval',
    );

    // Active sessions finish -> replied while collapsed lights up unread dot.
    act(() => {
      signals.emit({ sessionId: 's-2', activity: 'idle' });
      signals.emit({ sessionId: 's-1', activity: 'replied' });
    });
    expect(
      screen.getByRole('button', { name: 'AI Chat (new reply)' }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('panel-status-indicator')).toHaveAttribute(
      'data-status',
      'replied',
    );

    // Expanding the panel clears the unread dot; closing returns to idle.
    await userEvent.click(
      screen.getByRole('button', { name: 'AI Chat (new reply)' }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Close AI chat' }),
    );
    expect(
      screen.getByRole('button', { name: 'Open AI chat' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('panel-status-indicator'),
    ).not.toBeInTheDocument();
  });

  it('tracks local background run -> unread reply without Signals and clears unread on reopen', async () => {
    let finishStream!: () => void;
    const controlledStream = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          const enc = new TextEncoder();
          const send = (chunk: unknown) =>
            controller.enqueue(
              enc.encode(`data: ${JSON.stringify(chunk)}\n\n`),
            );
          send({ type: 'start', messageId: 'run_r-1' });
          send({ type: 'data-run', data: { runId: 'r-1', status: 'running' } });
          send({ type: 'start-step' });
          send({ type: 'text-start', id: 't' });
          send({ type: 'text-delta', id: 't', delta: 'Working...' });
          finishStream = () => {
            send({ type: 'text-delta', id: 't', delta: ' done!' });
            send({ type: 'text-end', id: 't' });
            send({ type: 'finish-step' });
            send({
              type: 'data-run',
              data: { runId: 'r-1', status: 'completed' },
            });
            send({ type: 'finish', finishReason: 'stop' });
            controller.enqueue(enc.encode('data: [DONE]\n\n'));
            controller.close();
          };
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    );

    const api = mockApi();
    api.sendMessage.mockResolvedValue(controlledStream);
    await renderPanelWithSignals({ api });

    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    await userEvent.type(screen.getByLabelText('Message'), 'run task{Enter}');
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));

    // Close panel while the stream is still running.
    await userEvent.click(
      screen.getByRole('button', { name: 'Close AI chat' }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'AI Chat (running)' }),
      ).toBeInTheDocument(),
    );
    expect(screen.getByTestId('panel-status-indicator')).toHaveAttribute(
      'data-status',
      'running',
    );

    // Finish the stream while collapsed -> switches to unread reply dot.
    await act(async () => {
      finishStream();
    });
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'AI Chat (new reply)' }),
      ).toBeInTheDocument(),
    );
    expect(screen.getByTestId('panel-status-indicator')).toHaveAttribute(
      'data-status',
      'replied',
    );

    // Reopen panel -> unread clears; closing again returns to idle.
    await userEvent.click(
      screen.getByRole('button', { name: 'AI Chat (new reply)' }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Close AI chat' }),
    );
    expect(
      screen.getByRole('button', { name: 'Open AI chat' }),
    ).toBeInTheDocument();
  });

  it('polls the conversation while closed without Signals: running, waiting for approval, then a new reply', async () => {
    const api = mockApi();
    api.sendMessage.mockResolvedValue(
      streamResponse([
        { type: 'start', messageId: 'run_r-1' },
        { type: 'finish', finishReason: 'stop' },
      ]),
    );
    await renderPanelWithSignals({ api });
    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    await userEvent.type(screen.getByLabelText('Message'), 'hello{Enter}');
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));

    jest.useFakeTimers();
    try {
      const poll = async (activity?: 'running' | 'waiting_approval') => {
        api.listSessions.mockResolvedValue([
          { ...session, ...(activity && { activity }) },
        ]);
        await act(async () => {
          jest.advanceTimersByTime(15_000);
        });
      };

      // An open panel does not poll.
      await poll('running');
      expect(api.listSessions).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Close AI chat' }));
      await poll('running');
      expect(
        screen.getByRole('button', { name: 'AI Chat (running)' }),
      ).toBeInTheDocument();

      await poll('waiting_approval');
      expect(
        screen.getByRole('button', { name: 'AI Chat (waiting for approval)' }),
      ).toBeInTheDocument();

      await poll();
      expect(
        screen.getByRole('button', { name: 'AI Chat (new reply)' }),
      ).toBeInTheDocument();
      expect(api.listSessions).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not render the floating tab on /ai-chat routes even when a signal is active', async () => {
    const signals = createMockSignals();
    const api = mockApi();
    api.sendMessage.mockResolvedValue(
      streamResponse([
        { type: 'start', messageId: 'run_r-1' },
        { type: 'finish', finishReason: 'stop' },
      ]),
    );
    await renderPanelWithSignals({
      api,
      signals: signals.api,
      entry: '/ai-chat/s-1',
    });

    act(() => {
      signals.emit({ sessionId: 's-1', activity: 'running' });
    });

    expect(
      screen.queryByRole('button', { name: /AI [Cc]hat/ }),
    ).not.toBeInTheDocument();
  });
});
