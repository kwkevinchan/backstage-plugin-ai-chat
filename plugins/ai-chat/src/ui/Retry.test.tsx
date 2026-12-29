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

import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  answer,
  detail,
  inserted,
  items,
  mockApi,
  refusal,
  run,
  streamResponse,
  user,
} from '../testData';
import { itemsToMessages } from '../domain/itemsToMessages';
import { SessionView } from './SessionView';
import { TranslationProvider } from '../__testUtils__/translation';

function open(
  api: ReturnType<typeof mockApi>,
  d: ReturnType<typeof detail>,
  inputConfig?: Parameters<typeof SessionView>[0]['inputConfig'],
) {
  render(
    <MemoryRouter>
      <SessionView
        api={api}
        detail={d}
        toolsets={[]}
        inputConfig={inputConfig}
      />
    </MemoryRouter>,
    { wrapper: TranslationProvider },
  );
}

describe('Retry UI', () => {
  it('State A: normal completed answer shows Retry in the last answer action bar only', async () => {
    const api = mockApi();
    const r1 = { ...run('completed'), id: 'run-1' };
    const r2 = { ...run('completed'), id: 'run-2' };
    const d = detail({
      runs: [r1, r2],
      items: [
        {
          ...user('First Q'),
          seq: 1,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:00Z',
        },
        {
          ...answer('First A', 1),
          seq: 2,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:01Z',
        },
        {
          ...user('Second Q'),
          seq: 3,
          runId: 'run-2',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:02Z',
        },
        {
          ...answer('Second A', 3),
          seq: 4,
          runId: 'run-2',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:03Z',
        },
      ],
    });
    await open(api, d);

    const retryButtons = screen.getAllByRole('button', { name: 'Retry' });
    expect(retryButtons).toHaveLength(1);
    expect(screen.queryByText(/stopped before it gave an answer/i)).toBeNull();
  });

  it('State B: failed run shows a single notice with Retry, no duplicate alert, persists after reload', async () => {
    const api = mockApi();
    const failedRun = {
      ...run('failed'),
      id: 'run-1',
      endReason: 'model_server_error',
    };
    const d = detail({
      runs: [failedRun],
      items: [
        {
          ...user('Ask'),
          seq: 1,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    });
    await open(api, d);

    expect(
      screen.getByText('The model server had an error.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('The last run stopped before it gave an answer.'),
    ).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
  });

  it('State C: truncated run keeps text, shows one bottom notice with Retry, no second Retry in action bar', async () => {
    const api = mockApi();
    const truncatedRun = {
      ...run('completed'),
      id: 'run-1',
      endReason: 'output_limit',
    };
    const d = detail({
      runs: [truncatedRun],
      items: [
        {
          ...user('Explain'),
          seq: 1,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:00Z',
        },
        {
          ...answer('Partial text here', 1),
          seq: 2,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:01Z',
        },
      ],
    });
    await open(api, d);

    expect(screen.getByText('Partial text here')).toBeInTheDocument();
    expect(
      screen.getByText(
        'The answer is cut off: the model reached its output limit.',
      ),
    ).toBeInTheDocument();
    // Only one Retry button (in the bottom notice, not in the action bar)
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
  });

  it('clicking Retry collapses old answer into Previous answer, shows Retried divider, streams without duplicating old content (Pitfall 3)', async () => {
    const api = mockApi();
    const r1 = { ...run('completed'), id: 'run-1' };
    const r2 = { ...run('completed'), id: 'run-2' };
    const d = detail({
      runs: [r1],
      items: [
        {
          ...user('Question'),
          seq: 1,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:00Z',
        },
        {
          ...answer('OLD_ANSWER_TEXT', 1),
          seq: 2,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:01Z',
        },
      ],
    });
    api.retryRun.mockResolvedValue(
      streamResponse([
        { type: 'start', messageId: 'run_run-2' },
        { type: 'data-run', data: { runId: 'run-2', status: 'running' } },
        { type: 'text-start', id: 't1' },
        { type: 'text-delta', id: 't1', delta: 'NEW_ANSWER_TEXT' },
        { type: 'text-end', id: 't1' },
        { type: 'data-run', data: { runId: 'run-2', status: 'completed' } },
        { type: 'finish', finishReason: 'stop' },
      ]),
    );
    api.getSession.mockResolvedValue(
      detail({
        runs: [r1, r2],
        items: [
          {
            ...user('Question'),
            seq: 1,
            runId: 'run-1',
            sessionId: 's-1',
            createdAt: '2026-01-01T00:00:00Z',
          },
          {
            ...answer('OLD_ANSWER_TEXT', 1),
            seq: 2,
            runId: 'run-1',
            sessionId: 's-1',
            createdAt: '2026-01-01T00:00:01Z',
          },
          {
            kind: 'user_message',
            text: 'Question',
            delivery: 'direct',
            retry: { replacesSeq: 2 },
            seq: 3,
            runId: 'run-2',
            sessionId: 's-1',
            createdAt: '2026-01-01T00:00:02Z',
          },
          {
            ...answer('NEW_ANSWER_TEXT', 3),
            seq: 4,
            runId: 'run-2',
            sessionId: 's-1',
            createdAt: '2026-01-01T00:00:03Z',
          },
        ],
      }),
    );

    await open(api, d);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(api.retryRun).toHaveBeenCalledWith(
      d.session.id,
      'run-1',
      expect.any(AbortSignal),
    );
    await waitFor(() => {
      expect(screen.getByText('NEW_ANSWER_TEXT')).toBeInTheDocument();
    });
    expect(screen.getByText('Retried')).toBeInTheDocument();
    expect(screen.getByText('Previous answer')).toBeInTheDocument();
    // Old answer text appears only once (inside collapsed Previous answer), never duplicated into new answer
    expect(screen.getAllByText('OLD_ANSWER_TEXT')).toHaveLength(1);
    const detailsEl = screen.getByText('Previous answer').closest('details');
    expect(detailsEl).not.toHaveAttribute('open');
  });

  it('shows the error when a message sent after a live failed run is rejected', async () => {
    const api = mockApi();
    api.sendMessage.mockResolvedValueOnce(
      streamResponse([
        { type: 'start', messageId: 'run_run-1' },
        {
          type: 'data-run',
          data: { runId: 'run-1', status: 'running' },
          transient: true,
        },
        {
          type: 'data-run',
          data: {
            runId: 'run-1',
            status: 'failed',
            endReason: 'model_server_error',
          },
          transient: true,
        },
        { type: 'error', errorText: 'The model call failed.' },
      ]),
    );
    api.getSession.mockResolvedValue(
      detail({
        runs: [
          {
            ...run('failed'),
            id: 'run-1',
            endReason: 'model_server_error',
          },
        ],
        items: items(user('first question')),
      }),
    );
    await open(api, detail());

    await userEvent.type(
      screen.getByLabelText('Message'),
      'first question{Enter}',
    );
    expect(
      await screen.findByText('The model server had an error.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(api.getSession).toHaveBeenCalled());

    api.sendMessage.mockRejectedValueOnce(
      await refusal(409, 'RunAlreadyActive'),
    );
    await userEvent.type(
      screen.getByLabelText('Message'),
      'second question{Enter}',
    );

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'RunAlreadyActive happened',
    );
  });

  it('restores UI state and displays error when backend rejects Retry', async () => {
    const api = mockApi();
    const r1 = { ...run('completed'), id: 'run-1' };
    const d = detail({
      runs: [r1],
      items: [
        {
          ...user('Question'),
          seq: 1,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:00Z',
        },
        {
          ...answer('ORIGINAL_ANSWER', 1),
          seq: 2,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:01Z',
        },
      ],
    });
    api.retryRun.mockRejectedValue(await refusal(409, 'RunNotLast'));

    await open(api, d);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
    // UI restored to pre-click state: no Previous answer, no Retried divider, original answer visible, Retry button back
    expect(screen.queryByText('Previous answer')).toBeNull();
    expect(screen.queryByText('Retried')).toBeNull();
    expect(screen.getByText('ORIGINAL_ANSWER')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('collapses the old answer on Retry when unread inserted messages follow it', async () => {
    const api = mockApi();
    const failed = {
      ...run('failed'),
      id: 'run-1',
      endReason: 'model_server_error',
    };
    const retriedRun = { ...run('completed'), id: 'run-2' };
    const d = detail({
      runs: [failed],
      items: [
        {
          ...user('Q1'),
          seq: 1,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:00Z',
        },
        {
          ...answer('PREVIOUS_QUESTION_ANSWER', 1),
          seq: 2,
          runId: 'run-0',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:01Z',
        },
        {
          ...user('Q2'),
          seq: 3,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:02Z',
        },
        {
          ...answer('PARTIAL_ANSWER', 3),
          seq: 4,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:03Z',
        },
        {
          ...inserted('Unread follow-up', 'unread'),
          seq: 5,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:04Z',
        },
      ],
    });
    api.retryRun.mockResolvedValue(
      streamResponse([
        { type: 'start', messageId: 'run_run-2' },
        { type: 'data-run', data: { runId: 'run-2', status: 'running' } },
        { type: 'text-start', id: 't1' },
        { type: 'text-delta', id: 't1', delta: 'NEW_ANSWER' },
        { type: 'text-end', id: 't1' },
        { type: 'data-run', data: { runId: 'run-2', status: 'completed' } },
        { type: 'finish', finishReason: 'stop' },
      ]),
    );
    api.getSession.mockResolvedValue(
      detail({
        runs: [failed, retriedRun],
        items: [
          ...d.items,
          {
            kind: 'user_message',
            text: 'Q2',
            delivery: 'direct',
            retry: { replacesSeq: 4 },
            seq: 6,
            runId: 'run-2',
            sessionId: 's-1',
            createdAt: '2026-01-01T00:00:05Z',
          },
          {
            ...answer('NEW_ANSWER', 6),
            seq: 7,
            runId: 'run-2',
            sessionId: 's-1',
            createdAt: '2026-01-01T00:00:06Z',
          },
        ],
      }),
    );

    await open(api, d);
    const retryButtons = screen.getAllByRole('button', { name: 'Retry' });
    await userEvent.click(retryButtons[retryButtons.length - 1]);

    await waitFor(() => expect(api.retryRun).toHaveBeenCalled());
    await waitFor(() => {
      expect(screen.getByText('NEW_ANSWER')).toBeInTheDocument();
    });
    expect(screen.getByText('Previous answer')).toBeInTheDocument();
    const detailsEl = screen.getByText('Previous answer').closest('details');
    expect(detailsEl).toHaveTextContent('PARTIAL_ANSWER');
    // The answer of the previous question is not collapsed.
    expect(screen.getByText('PREVIOUS_QUESTION_ANSWER')).toBeInTheDocument();
    expect(screen.getAllByText('Previous answer')).toHaveLength(1);
    // The unread inserted message stays after the collapsed answer.
    expect(screen.getByText('Unread follow-up')).toBeInTheDocument();
  });

  it('keeps Send this message again on unread inserts from previous run, and excludes retry copies from summary count', () => {
    const d = detail({
      runs: [
        { ...run('completed'), id: 'run-1' },
        { ...run('completed'), id: 'run-2' },
      ],
      items: [
        {
          ...user('Q1'),
          seq: 1,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:00Z',
        },
        {
          ...answer('Old A1', 1),
          seq: 2,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:01Z',
        },
        {
          ...inserted('Unread follow-up', 'unread'),
          seq: 3,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:02Z',
        },
        {
          kind: 'user_message',
          text: 'Q1',
          delivery: 'direct',
          retry: { replacesSeq: 2 },
          seq: 4,
          runId: 'run-2',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:03Z',
        },
        {
          kind: 'summary',
          coversUpToSeq: 4,
          text: 'Summary text',
          seq: 5,
          runId: 'run-2',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:04Z',
        },
        {
          ...answer('New A1', 4),
          seq: 6,
          runId: 'run-2',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:05Z',
        },
      ],
    });

    const msgs = itemsToMessages(d);
    const unreadPart = msgs
      .flatMap(m => m.parts)
      .find(p => p.type === 'data-unread');
    expect(unreadPart).toMatchObject({
      type: 'data-unread',
      data: { seq: 3, sendAgain: true },
    });

    const summaryPart = msgs
      .flatMap(m => m.parts)
      .find(p => p.type === 'data-summary');
    // Only Q1 and Unread follow-up (or Q1 + inserted = 2, NOT counting retry copy at seq 4)
    expect(summaryPart).toMatchObject({
      type: 'data-summary',
      data: { coversUpToSeq: 4, userMessages: 2 },
    });
  });

  it('keeps Send the message again for external runtime agents and freshly forked sessions without runId', async () => {
    const api = mockApi();
    // Freshly forked session: items have no runId
    const forked = detail({
      items: items(user('Forked question')).map(
        ({ runId: _r, ...rest }) => rest,
      ),
    });
    await open(api, forked);
    expect(
      screen.getByRole('button', { name: 'Send the message again' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('shared session shows Previous answer and Retried, without Retry button or failure notice', async () => {
    const api = mockApi();
    const d = detail({
      shared: { mode: 'snapshot' },
      items: [
        {
          ...user('Q'),
          seq: 1,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:00Z',
        },
        {
          ...answer('Old shared A', 1),
          seq: 2,
          runId: 'run-1',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:01Z',
        },
        {
          kind: 'user_message',
          text: 'Q',
          delivery: 'direct',
          retry: { replacesSeq: 2 },
          seq: 3,
          runId: 'run-2',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:02Z',
        },
        {
          ...answer('New shared A', 3),
          seq: 4,
          runId: 'run-2',
          sessionId: 's-1',
          createdAt: '2026-01-01T00:00:03Z',
        },
      ],
    });
    await open(api, d);
    expect(screen.getByText('Previous answer')).toBeInTheDocument();
    expect(screen.getByText('Retried')).toBeInTheDocument();
    expect(screen.getByText('New shared A')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });
});
