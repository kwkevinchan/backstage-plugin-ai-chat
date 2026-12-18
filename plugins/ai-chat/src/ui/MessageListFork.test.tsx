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

import { fireEvent, screen } from '@testing-library/react';
import type { ChatUiMessage } from '../domain/types';
import { renderThread } from './__testUtils__/renderThread';

describe('MessageList fork from here button', () => {
  it('renders Fork from here on persisted user and assistant messages and passes each seq', () => {
    const onForkFromSeq = jest.fn();
    const messages: ChatUiMessage[] = [
      {
        id: 'item_1',
        role: 'user',
        metadata: { seq: 1 },
        parts: [{ type: 'text', text: 'First question' }],
      },
      {
        id: 'run_r1',
        role: 'assistant',
        metadata: { seq: 4 },
        parts: [{ type: 'text', text: 'First answer' }],
      },
    ];

    renderThread(messages, { list: { onForkFromSeq } });

    const buttons = screen.getAllByRole('button', { name: 'Fork from here' });
    expect(buttons).toHaveLength(2);

    fireEvent.click(buttons[0]);
    expect(onForkFromSeq).toHaveBeenLastCalledWith(1);

    fireEvent.click(buttons[1]);
    expect(onForkFromSeq).toHaveBeenLastCalledWith(4);
  });

  it('hides Fork from here while an assistant reply is streaming or when a message has no persisted seq', () => {
    const onForkFromSeq = jest.fn();
    const messages: ChatUiMessage[] = [
      {
        id: 'item_1',
        role: 'user',
        metadata: { seq: 1 },
        parts: [{ type: 'text', text: 'Persisted question' }],
      },
      {
        id: 'unsaved_user',
        role: 'user',
        parts: [{ type: 'text', text: 'Optimistic unsaved question' }],
      },
      {
        id: 'run_r2',
        role: 'assistant',
        metadata: { seq: 5 },
        parts: [{ type: 'text', text: 'Streaming reply...' }],
      },
    ];

    renderThread(messages, {
      isRunning: true,
      list: { busy: true, onForkFromSeq },
    });

    const buttons = screen.getAllByRole('button', { name: 'Fork from here' });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(onForkFromSeq).toHaveBeenCalledWith(1);
  });

  it('disables Fork from here buttons while a fork request is in progress', () => {
    const onForkFromSeq = jest.fn();
    const messages: ChatUiMessage[] = [
      {
        id: 'item_1',
        role: 'user',
        metadata: { seq: 1 },
        parts: [{ type: 'text', text: 'Question' }],
      },
    ];

    renderThread(messages, { list: { onForkFromSeq, forking: true } });

    const button = screen.getByRole('button', { name: 'Fork from here' });
    expect(button).toBeDisabled();
  });

  it('hides Fork from here on unread user messages to avoid mismatched truncation order', () => {
    const onForkFromSeq = jest.fn();
    const messages: ChatUiMessage[] = [
      {
        id: 'item_2',
        role: 'user',
        metadata: { seq: 2 },
        parts: [{ type: 'text', text: 'Original question' }],
      },
      {
        id: 'run_r1',
        role: 'assistant',
        metadata: { seq: 5 },
        parts: [{ type: 'text', text: 'Final answer' }],
      },
      {
        id: 'item_4',
        role: 'user',
        metadata: { seq: 4 },
        parts: [
          { type: 'text', text: 'Unread inserted message' },
          { type: 'data-unread', data: { seq: 4, sendAgain: true } },
        ],
      },
    ];

    renderThread(messages, { list: { onForkFromSeq } });

    const forkButtons = screen.getAllByRole('button', {
      name: 'Fork from here',
    });
    expect(forkButtons).toHaveLength(2);
    fireEvent.click(forkButtons[0]);
    expect(onForkFromSeq).toHaveBeenLastCalledWith(2);
    fireEvent.click(forkButtons[1]);
    expect(onForkFromSeq).toHaveBeenLastCalledWith(5);

    // Copy remains available for all three messages.
    expect(
      screen.getAllByRole('button', { name: 'Copy message' }),
    ).toHaveLength(3);
  });
});
