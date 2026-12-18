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

import { act, fireEvent, screen } from '@testing-library/react';
import { COPIED_RESET_MS } from '../application/useCopyToClipboard';
import type { ChatUiMessage } from '../domain/types';
import { assistantText, renderThread } from './__testUtils__/renderThread';

function setClipboard(
  clipboard: { writeText: (text: string) => Promise<void> } | undefined,
) {
  Object.defineProperty(navigator, 'clipboard', {
    value: clipboard,
    configurable: true,
  });
}

describe('MessageList copy button', () => {
  const originalClipboard = Object.getOwnPropertyDescriptor(
    navigator,
    'clipboard',
  );

  afterEach(() => {
    jest.useRealTimers();
    if (originalClipboard) {
      Object.defineProperty(navigator, 'clipboard', originalClipboard);
    } else {
      setClipboard(undefined);
    }
  });

  it('copies user message text and raw assistant Markdown and resets feedback', async () => {
    jest.useFakeTimers();
    const writeText = jest.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });

    const userMarkdown = 'Check `orders-api` with **details**';
    const assistantMarkdown =
      '## Summary\n\n- **Status**: healthy\n\n```ts\nconst ok = true;\n```';

    const messages: ChatUiMessage[] = [
      {
        id: 'user_1',
        role: 'user',
        parts: [{ type: 'text', text: userMarkdown }],
      },
      assistantText(assistantMarkdown, 'run_1'),
    ];
    renderThread(messages);

    const copyButtons = screen.getAllByRole('button', { name: 'Copy message' });
    expect(copyButtons).toHaveLength(2);

    await act(async () => {
      fireEvent.click(copyButtons[0]);
    });
    expect(writeText).toHaveBeenLastCalledWith(userMarkdown);
    expect(copyButtons[0]).toHaveAccessibleName('Copied');

    await act(async () => {
      fireEvent.click(copyButtons[1]);
    });
    expect(writeText).toHaveBeenLastCalledWith(assistantMarkdown);
    expect(copyButtons[1]).toHaveAccessibleName('Copied');

    act(() => {
      jest.advanceTimersByTime(COPIED_RESET_MS);
    });
    expect(copyButtons[0]).toHaveAccessibleName('Copy message');
    expect(copyButtons[1]).toHaveAccessibleName('Copy message');
  });

  it('copies an inserted user message', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });

    const messages: ChatUiMessage[] = [
      {
        id: 'run_1',
        role: 'assistant',
        parts: [
          {
            type: 'data-inserted',
            data: { seq: 1, text: 'Please also check staging' },
          },
          { type: 'text', text: 'Checked staging.' },
        ],
      },
    ];
    renderThread(messages);

    const copyButtons = screen.getAllByRole('button', { name: 'Copy message' });
    expect(copyButtons).toHaveLength(2);

    await act(async () => {
      fireEvent.click(copyButtons[0]);
    });
    expect(writeText).toHaveBeenCalledWith('Please also check staging');
  });

  it('hides the assistant copy button while the assistant message is streaming', () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });

    const messages: ChatUiMessage[] = [
      {
        id: 'user_1',
        role: 'user',
        parts: [{ type: 'text', text: 'Write a report' }],
      },
      assistantText('Partial answer...', 'run_1'),
    ];
    renderThread(messages, { isRunning: true, list: { busy: true } });

    const copyButtons = screen.getAllByRole('button', { name: 'Copy message' });
    expect(copyButtons).toHaveLength(1);
  });

  it('does not render a copy button when a user message has no text', () => {
    const messages: ChatUiMessage[] = [
      {
        id: 'user_1',
        role: 'user',
        parts: [
          {
            type: 'file',
            mediaType: 'image/png',
            url: 'data:image/png;base64,AAAA',
          },
        ],
      },
    ];
    renderThread(messages);

    expect(
      screen.queryByRole('button', { name: 'Copy message' }),
    ).not.toBeInTheDocument();
  });

  it('fails quietly when navigator.clipboard is unavailable or rejects', async () => {
    setClipboard(undefined);
    renderThread([assistantText('Hello world', 'run_1')]);

    const button = screen.getByRole('button', { name: 'Copy message' });
    await act(async () => {
      fireEvent.click(button);
    });
    expect(button).toHaveAccessibleName('Copy message');

    const writeText = jest
      .fn()
      .mockRejectedValue(new Error('Clipboard permission denied'));
    setClipboard({ writeText });
    await act(async () => {
      fireEvent.click(button);
    });
    expect(writeText).toHaveBeenCalledWith('Hello world');
    expect(button).toHaveAccessibleName('Copy message');
  });

  it('copies only the final answer for messages with collapsed work steps and announces status', async () => {
    jest.useFakeTimers();
    const writeText = jest.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });

    const messages: ChatUiMessage[] = [
      {
        id: 'run_steps',
        role: 'assistant',
        parts: [
          {
            type: 'tool-example:check',
            toolCallId: 'c1',
            input: {},
            state: 'output-available',
            output: { ok: true },
          } as never,
          { type: 'text', text: 'Intermediate reasoning between tools.' },
          {
            type: 'tool-example:check',
            toolCallId: 'c2',
            input: {},
            state: 'output-available',
            output: { ok: true },
          } as never,
          { type: 'text', text: 'Final answer after tools.' },
        ],
      },
    ];
    renderThread(messages);

    const button = screen.getByRole('button', { name: 'Copy message' });
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('');

    await act(async () => {
      fireEvent.click(button);
    });
    expect(writeText).toHaveBeenCalledWith('Final answer after tools.');
    expect(status).toHaveTextContent('Copied');

    act(() => {
      jest.advanceTimersByTime(COPIED_RESET_MS);
    });
    expect(status).toHaveTextContent('');
  });
});
