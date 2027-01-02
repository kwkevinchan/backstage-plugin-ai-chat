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

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  answer,
  call,
  detail,
  inserted,
  items,
  mockApi,
  openStream,
  refusal,
  run,
  user,
} from '../testData';
import { t } from '../__testUtils__/translation';
import {
  queued,
  paused,
  open,
  stubObjectUrls,
  answerStream,
} from './__testUtils__/sessionView';

describe('the queue list', () => {
  it('shows the paused queue with the order note, the reason and Continue', async () => {
    const api = mockApi();
    api.resumeQueue.mockResolvedValue(answerStream());
    await open(api, paused());

    const queue = screen.getByRole('region', { name: 'Queue' });
    expect(within(queue).getByText('Queued (2)')).toBeInTheDocument();
    expect(within(queue).getByText(t('queue.newFirst'))).toBeInTheDocument();
    expect(within(queue).getByText(t('queue.paused'))).toBeInTheDocument();
    expect(within(queue).getByText('send this next')).toBeInTheDocument();

    await userEvent.click(
      within(queue).getByRole('button', { name: 'Continue' }),
    );
    await waitFor(() => expect(api.resumeQueue).toHaveBeenCalledTimes(1));
  });

  it('does not say paused, or Continue, while a run goes on', async () => {
    const api = mockApi();
    await open(
      api,
      detail({
        run: run('waiting_approval'),
        awaitingDecision: ['c1'],
        items: items(user('go'), call('c1')),
        queue: { items: [queued('q1', 'later')], paused: false },
      }),
    );
    const queue = screen.getByRole('region', { name: 'Queue' });
    expect(within(queue).getByText('Queued (1)')).toBeInTheDocument();
    expect(within(queue).queryByText(t('queue.newFirst'))).toBeNull();
    expect(
      within(queue).queryByRole('button', { name: 'Continue' }),
    ).toBeNull();
  });

  it('edits a message in place, deletes one and moves one', async () => {
    const api = mockApi();
    api.updateQueuedMessage.mockResolvedValue(queued('q1', 'changed'));
    api.reorderQueue.mockResolvedValue({
      items: [queued('q2', 'and then this'), queued('q1', 'changed', 2)],
      paused: true,
    });
    await open(api, paused());
    const queue = screen.getByRole('region', { name: 'Queue' });
    const rows = () => within(queue).getAllByRole('listitem');

    expect(
      within(rows()[0]).getByRole('button', { name: 'Move up' }),
    ).toBeDisabled();
    expect(
      within(rows()[1]).getByRole('button', { name: 'Move down' }),
    ).toBeDisabled();

    await userEvent.click(
      within(rows()[0]).getByRole('button', { name: 'Edit' }),
    );
    const field = within(queue).getByLabelText('Queued message');
    await userEvent.clear(field);
    await userEvent.type(field, 'changed');
    await userEvent.click(within(queue).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.updateQueuedMessage).toHaveBeenCalledWith('s-1', 'q1', {
        text: 'changed',
      }),
    );
    expect(await within(queue).findByText('changed')).toBeInTheDocument();

    await userEvent.click(
      within(rows()[0]).getByRole('button', { name: 'Move down' }),
    );
    await waitFor(() =>
      expect(api.reorderQueue).toHaveBeenCalledWith('s-1', {
        ids: ['q2', 'q1'],
      }),
    );
    await waitFor(() => expect(rows()[0]).toHaveTextContent('and then this'));

    await userEvent.click(
      within(rows()[0]).getByRole('button', { name: 'Delete' }),
    );
    await waitFor(() =>
      expect(api.deleteQueuedMessage).toHaveBeenCalledWith('s-1', 'q2'),
    );
    await waitFor(() => expect(rows()).toHaveLength(1));
  });

  it('explains it and shows the new list when the message was sent elsewhere', async () => {
    const api = mockApi();
    api.updateQueuedMessage.mockRejectedValue(
      await refusal(404, 'QueuedMessageNotFound'),
    );
    api.getQueue.mockResolvedValue({
      items: [queued('q2', 'and then this')],
      paused: true,
    });
    await open(api, paused());
    const queue = screen.getByRole('region', { name: 'Queue' });

    await userEvent.click(
      within(queue).getAllByRole('button', { name: 'Edit' })[0],
    );
    const field = within(queue).getByLabelText('Queued message');
    await userEvent.type(field, ' more');
    await userEvent.click(within(queue).getByRole('button', { name: 'Save' }));

    expect(
      await within(queue).findByText(
        /That message was sent or removed already.*moved to the message box/i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Message')).toHaveValue('send this next more');
    await waitFor(() =>
      expect(within(queue).queryByText('send this next')).toBeNull(),
    );
    expect(within(queue).getByText('and then this')).toBeInTheDocument();
  });

  it('says why the queue is paused when the stream gave a reason', async () => {
    const api = mockApi();
    const sent = openStream();
    api.sendMessage.mockResolvedValue(sent.response);
    const box = await open(
      api,
      detail({ items: items(user('a'), answer('b', 1)) }),
    );
    await userEvent.type(box, 'go{Enter}');
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalled());
    api.getSession.mockResolvedValue(detail({ items: items(user('go')) }));

    sent.push(
      { type: 'start', messageId: 'run_r-1' },
      {
        type: 'data-run',
        data: { runId: 'r-1', status: 'running' },
        transient: true,
      },
    );
    await screen.findByRole('button', { name: 'Stop' });
    sent.push(
      {
        type: 'data-queue',
        data: {
          items: [queued('q1', 'waiting')],
          paused: true,
          pausedReason: 'credentials',
        },
        transient: true,
      },
      {
        type: 'data-run',
        data: { runId: 'r-1', status: 'completed' },
        transient: true,
      },
      { type: 'finish', finishReason: 'stop' },
    );
    sent.end();

    expect(
      await screen.findByText(t('queue.pausedCredentials')),
    ).toBeInTheDocument();
  });
});

describe('the queue while a run is running', () => {
  const runningWithQueue = (...texts: string[]) =>
    detail({
      run: run('running'),
      items: items(
        user('start the work'),
        inserted('look at search', 'pending'),
      ),
      queue: {
        items: texts.map((text, i) => queued(`q${i + 1}`, text, i + 1)),
        paused: false,
      },
    });
  const queueRegion = () => screen.getByRole('region', { name: 'Queue' });
  const row = (text: string) =>
    within(queueRegion())
      .getAllByRole('listitem')
      .find(item => item.textContent?.includes(text))!;

  it('shows an inserted message without Delete or Send now, and a queued one with all its actions', async () => {
    const api = mockApi();
    await open(api, runningWithQueue('later'));

    const waitingList = screen.getByRole('list', {
      name: 'Waiting to be read',
    });
    expect(waitingList).toHaveTextContent('look at search');
    expect(waitingList).toHaveTextContent(t('queue.waiting'));
    expect(within(waitingList).queryAllByRole('button')).toHaveLength(0);

    // One queued message has no order to change.
    const actions = within(row('later'))
      .getAllByRole('button')
      .map(button => button.getAttribute('aria-label'));
    expect(actions).toEqual(['Edit', 'Delete', 'Send now']);
    expect(
      within(row('later')).getByRole('button', { name: 'Send now' }),
    ).toBeEnabled();
  });

  it('shows the icon buttons for the order from two queued messages on', async () => {
    const api = mockApi();
    await open(api, runningWithQueue('first', 'second'));

    const buttons = within(row('second')).getAllByRole('button');
    expect(buttons.map(button => button.getAttribute('aria-label'))).toEqual([
      'Move up',
      'Move down',
      'Edit',
      'Delete',
      'Send now',
    ]);
    for (const name of ['Move up', 'Move down', 'Edit', 'Delete']) {
      const button = within(row('second')).getByRole('button', { name });
      expect(button).toHaveAttribute('title', name);
      expect(button).toHaveTextContent('');
    }
    expect(
      screen.queryByRole('button', { name: 'Collapse queue' }),
    ).not.toBeInTheDocument();
  });

  it('folds and unfolds three queued messages', async () => {
    const api = mockApi();
    await open(api, runningWithQueue('first', 'second', 'third'));

    await userEvent.click(
      within(queueRegion()).getByRole('button', { name: 'Collapse queue' }),
    );
    expect(within(queueRegion()).getByText('Queued (3)')).toBeInTheDocument();
    expect(within(queueRegion()).getByText('first')).not.toBeVisible();

    await userEvent.click(
      within(queueRegion()).getByRole('button', { name: 'Expand queue' }),
    );
    expect(within(queueRegion()).getByText('first')).toBeVisible();
  });

  /** The stream of the run that the queued message started. */
  function newRun() {
    const stream = openStream();
    stream.push(
      { type: 'start', messageId: 'run_r-2' },
      {
        type: 'data-run',
        data: { runId: 'r-2', status: 'running' },
        transient: true,
      },
    );
    return stream.response;
  }

  it('Send now sends the queued message as a new run: it leaves the queue and shows in the chat', async () => {
    const api = mockApi();
    api.getQueue
      .mockResolvedValue({ items: [queued('q1', 'first')], paused: false })
      .mockResolvedValueOnce({
        items: [queued('q1', 'first'), queued('q2', 'second', 2)],
        paused: false,
      });
    api.sendQueuedNow.mockResolvedValue(newRun());
    await open(api, runningWithQueue('first', 'second'));
    api.getSession.mockResolvedValue(
      detail({
        run: run('running', 'r-2'),
        items: items(user('start the work'), user('second')),
        queue: { items: [queued('q1', 'first')], paused: false },
      }),
    );
    expect(
      within(row('second')).getByRole('button', { name: 'Send now' }),
    ).toHaveAttribute('title', t('queue.sendNowHint'));

    await userEvent.click(
      within(row('second')).getByRole('button', { name: 'Send now' }),
    );

    await waitFor(() =>
      expect(api.sendQueuedNow).toHaveBeenCalledWith(
        's-1',
        'q2',
        expect.anything(),
      ),
    );
    await waitFor(() =>
      expect(within(queueRegion()).getAllByRole('listitem')).toHaveLength(1),
    );
    expect(queueRegion()).not.toHaveTextContent('second');
    expect(await screen.findByText('second')).toBeInTheDocument();
  });

  it('sends now once: the button is off while the request is on its way', async () => {
    const api = mockApi();
    api.getQueue.mockResolvedValue({
      items: [queued('q1', 'later')],
      paused: false,
    });
    api.sendQueuedNow.mockReturnValue(new Promise(() => {}));
    await open(api, runningWithQueue('later'));
    const sendNow = () =>
      within(row('later')).getByRole('button', { name: 'Send now' });

    await userEvent.click(sendNow());
    await waitFor(() => expect(api.sendQueuedNow).toHaveBeenCalled());
    expect(sendNow()).toBeDisabled();
    await userEvent.click(sendNow());
    expect(api.sendQueuedNow).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'waits for a decision',
      {
        run: run('waiting_approval'),
        awaitingDecision: ['c1'],
        items: items(user('go'), call('c1')),
        queue: { items: [queued('q1', 'later')], paused: false },
      },
    ],
    [
      'is over and the queue is paused',
      {
        items: items(user('go'), answer('done', 1)),
        queue: { items: [queued('q1', 'later')], paused: true },
      },
    ],
  ])('has Send now on while the run %s', async (_name, state) => {
    const api = mockApi();
    await open(api, detail(state));
    expect(
      within(row('later')).getByRole('button', { name: 'Send now' }),
    ).toBeEnabled();
  });

  it('says that the run has not stopped yet, and keeps the message (409)', async () => {
    const api = mockApi();
    api.getQueue.mockResolvedValue({
      items: [queued('q1', 'later')],
      paused: false,
    });
    api.sendQueuedNow.mockRejectedValueOnce(
      await refusal(409, 'RunStillStopping'),
    );
    await open(api, runningWithQueue('later'));
    api.getSession.mockResolvedValue(runningWithQueue('later'));

    await userEvent.click(
      within(row('later')).getByRole('button', { name: 'Send now' }),
    );
    expect(
      await within(queueRegion()).findByText(t('queue.stillStopping')),
    ).toBeInTheDocument();
    expect(row('later')).toBeDefined();
  });

  it('says when the queue is full, and shows the images of a queued message', async () => {
    const api = mockApi();
    api.readAttachment.mockResolvedValue(new Blob(['png']));
    stubObjectUrls();
    const d = runningWithQueue('a', 'b', 'c', 'd', 'e');
    d.queue.items[1].attachments = [
      { id: 'i1', mediaType: 'image/png', name: 'a.png', size: 1 },
      { id: 'i2', mediaType: 'image/png', name: 'b.png', size: 1 },
    ];
    await open(api, d);
    expect(
      await within(queueRegion()).findByText(t('queue.limit', { max: '5' })),
    ).toBeInTheDocument();
    expect(
      await within(row('b')).findByRole('img', { name: 'a.png' }),
    ).toBeInTheDocument();
    expect(within(row('b')).getByRole('img', { name: 'b.png' })).toBeVisible();
    expect(api.readAttachment).toHaveBeenCalledWith('s-1', 'i1');
    expect(within(row('a')).queryByRole('img')).toBeNull();
  });

  it('has no full note below the limit', async () => {
    const api = mockApi();
    await open(api, runningWithQueue('a', 'b'));
    await waitFor(() => expect(api.getInputConfig).toHaveBeenCalled());
    expect(within(queueRegion()).queryByText(/queue is full/)).toBeNull();
  });
});

describe('a message that the run did not read', () => {
  const unreadButtons = () =>
    screen.queryAllByRole('button', { name: /again/i });

  it('has a button of its own when the run gave an answer, and no button for the run', async () => {
    const api = mockApi();
    api.sendMessage.mockImplementation(async () => answerStream());
    await open(
      api,
      detail({
        items: items(
          user('first'),
          answer('the answer', 1),
          inserted('too late', 'unread'),
        ),
      }),
    );

    expect(screen.getByText(t('conversation.unread'))).toBeInTheDocument();
    expect(unreadButtons().map(b => b.textContent)).toEqual([
      'Send this message again',
    ]);

    await userEvent.click(unreadButtons()[0]);
    await waitFor(() =>
      expect(api.sendMessage).toHaveBeenCalledWith(
        's-1',
        expect.objectContaining({ text: 'too late' }),
        expect.anything(),
      ),
    );
  });

  it('has one Retry button for the run, and none on unread inserts, when the run gave no answer', async () => {
    const api = mockApi();
    api.retryRun.mockImplementation(async () => answerStream());
    await open(
      api,
      detail({
        items: items(
          user('restart payments'),
          call('c1'),
          inserted('use staging', 'unread'),
          inserted('and be quick', 'unread'),
        ),
      }),
    );

    expect(screen.getAllByText(t('conversation.unread'))).toHaveLength(2);
    expect(unreadButtons()).toEqual([]);
    const retryBtn = screen.getByRole('button', { name: 'Retry' });

    await userEvent.click(retryBtn);
    await waitFor(() =>
      expect(api.retryRun).toHaveBeenCalledWith(
        's-1',
        'r-1',
        expect.anything(),
      ),
    );
  });

  it('has no button of its own while a run goes on', async () => {
    const api = mockApi();
    await open(
      api,
      detail({
        run: run('running', 'r-2'),
        items: items(
          user('first'),
          answer('the answer', 1),
          inserted('too late', 'unread'),
        ),
      }),
    );

    expect(screen.getByText(t('conversation.unread'))).toBeInTheDocument();
    expect(unreadButtons()).toHaveLength(0);
  });

  it('displays locked page and reference chips on queued and inserted items and supports removing the locked page in edit mode', async () => {
    const api = mockApi();
    const lockedPage = {
      path: '/catalog/default/component/orders',
      entityRef: 'component:default/orders',
    };
    const lockedRefs = [
      {
        kind: 'entity' as const,
        entityRef: 'component:default/payments',
        readable: true as const,
        entity: {
          kind: 'Component',
          namespace: 'default',
          name: 'payments',
          title: 'payments',
        },
      },
      {
        kind: 'text' as const,
        title: 'Deploy notes',
        text: 'Roll out step by step',
      },
    ];
    const updatedWithoutPage = {
      ...queued('q1', 'check orders'),
      references: lockedRefs,
    };
    api.updateQueuedMessage.mockResolvedValue(updatedWithoutPage);

    await open(
      api,
      detail({
        run: run('running'),
        items: items(user('start the work'), {
          kind: 'user_message',
          text: 'look at payments',
          delivery: 'inserted',
          insertState: 'pending',
          runId: 'r-1',
          page: { path: '/catalog/default/component/billing' },
          references: [
            {
              kind: 'entity',
              entityRef: 'component:default/billing',
              readable: true,
              entity: {
                kind: 'Component',
                namespace: 'default',
                name: 'billing',
                title: 'billing',
              },
            },
          ],
        }),
        queue: {
          items: [
            {
              ...queued('q1', 'check orders'),
              page: lockedPage,
              references: lockedRefs,
            },
          ],
          paused: false,
        },
      }),
    );

    // Inserted row shows its locked page and reference chips.
    const waitingList = screen.getByRole('list', {
      name: 'Waiting to be read',
    });
    expect(within(waitingList).getByText('Page')).toBeInTheDocument();
    expect(within(waitingList).getByText('billing')).toBeInTheDocument();

    // Queued row shows its locked page and reference chips.
    const queueRegion = screen.getByRole('region', { name: 'Queue' });
    expect(within(queueRegion).getByText('Page')).toBeInTheDocument();
    expect(within(queueRegion).getByText('orders')).toBeInTheDocument();
    expect(within(queueRegion).getByText('payments')).toBeInTheDocument();
    expect(within(queueRegion).getByText('Deploy notes')).toBeInTheDocument();

    // Enter edit mode, remove the locked page chip, and save without changing text.
    await userEvent.click(
      within(queueRegion).getByRole('button', { name: 'Edit' }),
    );
    await userEvent.click(
      within(queueRegion).getByRole('button', {
        name: 'Remove page from queued message',
      }),
    );
    await userEvent.click(
      within(queueRegion).getByRole('button', { name: 'Save' }),
    );

    await waitFor(() =>
      expect(api.updateQueuedMessage).toHaveBeenCalledWith('s-1', 'q1', {
        text: 'check orders',
        page: null,
      }),
    );
    await waitFor(() =>
      expect(within(queueRegion).queryByText('orders')).toBeNull(),
    );
    // References remain visible after clearing the page.
    expect(within(queueRegion).getByText('payments')).toBeInTheDocument();
  });
});
