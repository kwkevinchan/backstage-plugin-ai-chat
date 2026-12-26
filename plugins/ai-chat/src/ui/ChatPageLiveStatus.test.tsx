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

import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  AI_CHAT_SIGNAL_CHANNEL,
  signalApiRef,
  type SignalApi,
} from '../application/signals';
import { detail, mockApi, session, streamResponse } from '../testData';
import { ACTIVE_SESSION_STORAGE_KEY } from '../application/panelStore';
import { renderPage, where } from './__testUtils__/chatPage';

beforeEach(() => {
  window.sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
});

describe('session list controls and live status', () => {
  function mockSignals() {
    const subscribers = new Map<string, Set<(message: unknown) => void>>();
    const api: SignalApi = {
      subscribe: jest.fn((channel: string, cb: (message: unknown) => void) => {
        let set = subscribers.get(channel);
        if (!set) {
          set = new Set();
          subscribers.set(channel, set);
        }
        set.add(cb);
        return {
          unsubscribe: () => {
            set?.delete(cb);
          },
        };
      }),
    };
    const emit = (message: unknown, channel = AI_CHAT_SIGNAL_CHANNEL) => {
      act(() => {
        subscribers.get(channel)?.forEach(cb => cb(message));
      });
    };
    return { api, emit };
  }

  it('shows activity badges, updates from Signals, clears New reply on open, and forwards liveActivity to SessionView', async () => {
    const signals = mockSignals();
    const api = mockApi({
      listSessions: jest.fn().mockResolvedValue([
        { ...session, id: 's-1', title: 'Open chat' },
        {
          ...session,
          id: 's-2',
          title: 'Other chat',
          activity: 'waiting_approval',
        },
      ]),
      getSession: jest.fn(async id =>
        detail({
          session: {
            ...session,
            id,
            title: id === 's-1' ? 'Open chat' : 'Other chat',
          },
        }),
      ),
      follow: jest.fn().mockResolvedValue(
        streamResponse([
          { type: 'start', messageId: 'run_r-9' },
          { type: 'finish', finishReason: 'stop' },
        ]),
      ),
    });
    await renderPage(api, '/ai-chat/s-1', [
      [signalApiRef, signals.api] as never,
    ]);

    expect(await screen.findByText('Waiting for approval')).toBeInTheDocument();

    // Signals pushes "replied" for a non-open session -> "New reply" badge.
    signals.emit({ sessionId: 's-2', activity: 'replied' });
    expect(await screen.findByText('New reply')).toBeInTheDocument();

    // Signals pushes "running" for the open idle session -> Processing badge + follow().
    signals.emit({ sessionId: 's-1', activity: 'running' });
    expect(await screen.findByText('Processing')).toBeInTheDocument();
    await waitFor(() =>
      expect(api.follow).toHaveBeenCalledWith('s-1', expect.anything()),
    );

    // Opening s-2 clears its "New reply" badge.
    await userEvent.click(screen.getByText('Other chat'));
    await waitFor(() => expect(where()).toBe('/ai-chat/s-2'));
    expect(screen.queryByText('New reply')).toBeNull();
  });

  it('keeps low-frequency fallback polling even when Signals is present and pauses while hidden', async () => {
    jest.useFakeTimers({
      doNotFake: [
        'nextTick',
        'setImmediate',
        'queueMicrotask',
        'setTimeout',
        'clearTimeout',
        'Date',
        'performance',
      ],
    });
    const originalVisibility = Object.getOwnPropertyDescriptor(
      Document.prototype,
      'visibilityState',
    );
    let visibility: DocumentVisibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
    let unmount: (() => void) | undefined;
    try {
      const signals = mockSignals();
      const api = mockApi({
        listSessions: jest
          .fn()
          .mockResolvedValue([{ ...session, id: 's-1', title: 'Polled chat' }]),
      });
      const rendered = await renderPage(api, '/ai-chat', [
        [signalApiRef, signals.api] as never,
      ]);
      unmount = rendered.unmount;
      await waitFor(() => expect(api.listSessions).toHaveBeenCalledTimes(1));

      // Polling still fires after 15s even though Signals is installed.
      await act(async () => {
        jest.advanceTimersByTime(15_000);
      });
      await waitFor(() => expect(api.listSessions).toHaveBeenCalledTimes(2));

      // Pause while tab is hidden.
      visibility = 'hidden';
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await act(async () => {
        jest.advanceTimersByTime(45_000);
      });
      expect(api.listSessions).toHaveBeenCalledTimes(2);

      // Returning to visible triggers a refresh and resumes polling.
      visibility = 'visible';
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await waitFor(() => expect(api.listSessions).toHaveBeenCalledTimes(3));
    } finally {
      unmount?.();
      delete (document as { visibilityState?: DocumentVisibilityState })
        .visibilityState;
      if (originalVisibility) {
        Object.defineProperty(
          Document.prototype,
          'visibilityState',
          originalVisibility,
        );
      }
      jest.useRealTimers();
    }
  });

  it('shows New reply when a running session finishes in the background without Signals and clears it on open', async () => {
    jest.useFakeTimers({
      doNotFake: [
        'nextTick',
        'setImmediate',
        'queueMicrotask',
        'setTimeout',
        'clearTimeout',
        'Date',
        'performance',
      ],
    });
    let s1Running = true;
    let unmount: (() => void) | undefined;
    try {
      const api = mockApi({
        listSessions: jest.fn(async () => [
          {
            ...session,
            id: 's-1',
            title: s1Running ? undefined : 'Payments status',
            previewTitle: s1Running ? 'check payments' : undefined,
            ...(s1Running && { activity: 'running' as const }),
          },
          { ...session, id: 's-2', title: 'Other chat' },
        ]),
        getSession: jest.fn(async id =>
          detail({
            session: {
              ...session,
              id,
              title: id === 's-1' ? 'Payments status' : 'Other chat',
            },
          }),
        ),
      });

      const rendered = await renderPage(api, '/ai-chat/s-1');
      unmount = rendered.unmount;
      expect(await screen.findByText('Processing')).toBeInTheDocument();

      // Switch away from s-1 to s-2 while s-1 is still running.
      await userEvent.click(screen.getByText('Other chat'));
      await waitFor(() => expect(where()).toBe('/ai-chat/s-2'));

      // s-1 finishes in the background; active polling (3s) picks it up and shows "New reply".
      s1Running = false;
      await act(async () => {
        jest.advanceTimersByTime(3_000);
      });
      expect(await screen.findByText('Payments status')).toBeInTheDocument();
      expect(await screen.findByText('New reply')).toBeInTheDocument();

      // Opening s-1 clears the "New reply" badge.
      await userEvent.click(screen.getByText('Payments status'));
      await waitFor(() => expect(where()).toBe('/ai-chat/s-1'));
      await waitFor(() => expect(screen.queryByText('New reply')).toBeNull());
    } finally {
      unmount?.();
      jest.useRealTimers();
    }
  });

  it('shows previewTitle and Processing in the sidebar while the open first turn is still streaming', async () => {
    let sent = false;
    let closeStream: (() => void) | undefined;
    const api = mockApi({
      createSession: jest.fn(async () => ({
        ...session,
        id: 's-new',
        title: undefined,
      })),
      listSessions: jest.fn(async () =>
        sent
          ? [
              {
                ...session,
                id: 's-new',
                title: undefined,
                previewTitle: 'hold 600',
                activity: 'running' as const,
              },
            ]
          : [{ ...session, id: 's-new', title: undefined }],
      ),
      getSession: jest.fn(async () =>
        detail({
          session: { ...session, id: 's-new', title: undefined },
          ...(sent && {
            run: {
              id: 'r-1',
              sessionId: 's-new',
              status: 'running' as const,
              cancelRequested: false,
              startedAt: '2026-01-01T00:00:00.000Z',
            },
            items: [
              {
                sessionId: 's-new',
                seq: 1,
                runId: 'r-1',
                createdAt: '2026-01-01T00:00:00.000Z',
                kind: 'user_message' as const,
                text: 'hold 600',
              },
            ],
          }),
        }),
      ),
      sendMessage: jest.fn(async () => {
        sent = true;
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const send = (chunk: unknown) =>
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`),
              );
            send({ type: 'start', messageId: 'run_r-1' });
            send({
              type: 'data-run',
              data: { runId: 'r-1', status: 'running' },
              transient: true,
            });
            closeStream = () => controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      }),
    });

    await renderPage(api, '/ai-chat');
    await userEvent.type(screen.getByLabelText('Message'), 'hold 600{Enter}');
    await waitFor(() => expect(where()).toBe('/ai-chat/s-new'));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));

    const nav = screen.getByRole('navigation', { name: 'Conversations' });
    expect(await within(nav).findByText('hold 600')).toBeInTheDocument();
    expect(await within(nav).findByText('Processing')).toBeInTheDocument();
    closeStream?.();
  });
});
