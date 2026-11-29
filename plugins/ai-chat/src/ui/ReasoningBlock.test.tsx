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

import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { itemsToMessages } from '../domain/itemsToMessages';
import { detail, items, user } from '../testData';
import { renderThread } from './__testUtils__/renderThread';

const log = () =>
  items(
    user('Which service?'),
    {
      kind: 'reasoning',
      text: 'The user asks about **one** service.',
      readUpToSeq: 1,
    },
    { kind: 'agent_message', text: 'service-a', readUpToSeq: 1 },
  );

describe('the reasoning of the model', () => {
  it('is closed until the user opens it, and comes before the answer of its step', async () => {
    renderThread(itemsToMessages(detail({ items: log() })));

    const toggle = screen.getByText('Reasoning');
    const block = toggle.closest('details')!;
    expect(block).not.toHaveAttribute('open');

    await userEvent.click(toggle);

    expect(block).toHaveAttribute('open');
    // Plain text: the Markdown of the model is not rendered.
    expect(
      screen.getByText('The user asks about **one** service.'),
    ).toBeVisible();
    expect(
      block.compareDocumentPosition(screen.getByText('service-a')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows the reasoning of a message that is still streaming', () => {
    renderThread([
      {
        id: 'run_1',
        role: 'assistant',
        parts: [
          { type: 'step-start' },
          { type: 'reasoning', text: 'Looking it up', state: 'streaming' },
        ],
      },
    ]);
    expect(
      screen.getByText('Reasoning').closest('details'),
    ).not.toHaveAttribute('open');
    expect(screen.getByText('Looking it up')).toBeInTheDocument();
  });

  it('is not shown to a sharee', () => {
    renderThread(
      itemsToMessages(detail({ items: log(), shared: { mode: 'live' } })),
    );
    expect(screen.queryByText('Reasoning')).not.toBeInTheDocument();
    expect(
      screen.queryByText('The user asks about **one** service.'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('service-a')).toBeInTheDocument();
  });
});
