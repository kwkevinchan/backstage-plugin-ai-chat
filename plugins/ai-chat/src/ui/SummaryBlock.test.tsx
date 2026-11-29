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
    user('first'),
    { kind: 'agent_message', text: 'one' },
    { ...user('second'), runId: 'r-2' },
    { kind: 'agent_message', text: 'two', runId: 'r-2' },
    { ...user('third'), runId: 'r-3' },
    {
      kind: 'summary',
      coversUpToSeq: 4,
      text: 'The user asked twice about the build.',
      runId: 'r-3',
    },
    { kind: 'agent_message', text: 'three', runId: 'r-3' },
  );

describe('the summary of the earlier conversation', () => {
  it('is closed until the user opens it, and says which messages it stands for', async () => {
    renderThread(itemsToMessages(detail({ items: log() })));

    const toggle = screen.getByText('Summary of the earlier conversation');
    const block = toggle.closest('details')!;
    expect(block).not.toHaveAttribute('open');

    await userEvent.click(toggle);

    expect(block).toHaveAttribute('open');
    expect(
      screen.getByText(
        'The assistant reads this summary in place of the conversation up to your message 2.',
      ),
    ).toBeVisible();
    expect(
      screen.getByText('The user asked twice about the build.'),
    ).toBeVisible();
    // It comes before the answer of the run that wrote it.
    expect(
      block.compareDocumentPosition(screen.getByText('three')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('names the first message when it covers only that one', () => {
    const one = items(
      user('first'),
      { kind: 'agent_message', text: 'one' },
      { ...user('second'), runId: 'r-2' },
      { kind: 'summary', coversUpToSeq: 2, text: 'S', runId: 'r-2' },
      { kind: 'agent_message', text: 'two', runId: 'r-2' },
    );
    renderThread(itemsToMessages(detail({ items: one })));
    expect(
      screen.getByText(
        'The assistant reads this summary in place of the conversation up to your first message.',
      ),
    ).toBeInTheDocument();
  });

  it('is not shown to a sharee', () => {
    renderThread(
      itemsToMessages(detail({ items: log(), shared: { mode: 'live' } })),
    );
    expect(
      screen.queryByText('Summary of the earlier conversation'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('The user asked twice about the build.'),
    ).not.toBeInTheDocument();
  });
});
