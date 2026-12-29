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

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderInTestApp } from '@backstage/test-utils';
import {
  answer,
  busyRefusal,
  call,
  detail,
  insertedItem,
  items,
  mockApi,
  refusal,
  run,
  user,
} from '../testData';
import { BUSY_TEXT } from '../application/busyRetry';
import { createSendContentsStore } from '../application/sendContents';
import { t } from '../__testUtils__/translation';
import { SessionView } from './SessionView';
import {
  queued,
  running,
  waiting,
  paused,
  open,
  stubObjectUrls,
  answerStream,
} from './__testUtils__/sessionView';

describe('Composer while a run goes on', () => {
  it('is usable while the run is running: Enter inserts, Ctrl+Enter and the Queue button queue', async () => {
    const api = mockApi();
    api.insertMessage.mockResolvedValue(insertedItem(2, 'one'));
    api.queueMessage.mockResolvedValue(queued('q1', 'two'));
    const box = await open(api, running());
    expect(box).toBeEnabled();

    await userEvent.type(box, 'one{Enter}');
    await waitFor(() => expect(api.insertMessage).toHaveBeenCalledTimes(1));
    expect(api.insertMessage.mock.calls[0].slice(0, 3)).toEqual([
      's-1',
      'r-1',
      expect.objectContaining({ text: 'one' }),
    ]);
    expect(api.queueMessage).not.toHaveBeenCalled();

    await userEvent.type(box, 'two{Control>}{Enter}{/Control}');
    await waitFor(() => expect(api.queueMessage).toHaveBeenCalledTimes(1));
    expect(api.queueMessage.mock.calls[0][1]).toMatchObject({ text: 'two' });

    await userEvent.type(box, 'three');
    await userEvent.click(screen.getByRole('button', { name: 'Queue' }));
    await waitFor(() => expect(api.queueMessage).toHaveBeenCalledTimes(2));

    await userEvent.type(box, 'four{Meta>}{Enter}{/Meta}');
    await waitFor(() => expect(api.queueMessage).toHaveBeenCalledTimes(3));
    expect(api.insertMessage).toHaveBeenCalledTimes(1);
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it('shows an inserted message above the box until the model reads it', async () => {
    const api = mockApi();
    api.insertMessage.mockResolvedValue(insertedItem(2, 'also look at search'));
    const box = await open(api, running());

    await userEvent.type(box, 'also look at search{Enter}');

    const area = await screen.findByRole('list', {
      name: 'Waiting to be read',
    });
    expect(area).toHaveTextContent('also look at search');
    expect(area).toHaveTextContent(
      'The agent has not read this yet. It will at the next step.',
    );
    expect(box).toHaveValue('');
  });

  it('keeps the text in the box when the message could not be taken', async () => {
    const api = mockApi();
    api.insertMessage.mockRejectedValue(await refusal(500, 'Error'));
    const box = await open(api, running());

    await userEvent.type(box, 'do not lose me{Enter}');

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(box).toHaveValue('do not lose me');
  });

  it('only queues while the run waits for a decision, and says why', async () => {
    const api = mockApi();
    api.queueMessage.mockResolvedValue(queued('q1', 'after'));
    const box = await open(api, waiting());
    expect(screen.getByText(/only be queued/)).toBeInTheDocument();
    // One button, named for what it does.
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Queue' })).toHaveLength(1);

    await userEvent.type(box, 'one{Enter}');
    await waitFor(() => expect(api.queueMessage).toHaveBeenCalledTimes(1));
    await userEvent.type(box, 'two{Control>}{Enter}{/Control}');
    await waitFor(() => expect(api.queueMessage).toHaveBeenCalledTimes(2));
    expect(api.insertMessage).not.toHaveBeenCalled();
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it('sends with Enter and with Ctrl+Enter alike when no run goes on, and has no Queue button', async () => {
    const api = mockApi();
    api.sendMessage.mockImplementation(async () => answerStream());
    const box = await open(
      api,
      detail({ items: items(user('a'), answer('b', 1)) }),
    );
    expect(screen.queryByRole('button', { name: 'Queue' })).toBeNull();

    await userEvent.type(box, 'one{Enter}');
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    await userEvent.type(box, 'two{Control>}{Enter}{/Control}');
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(2));
    expect(api.queueMessage).not.toHaveBeenCalled();
    expect(api.insertMessage).not.toHaveBeenCalled();
  });

  it('sends a new message while the queue is paused, says the queue follows, and does not continue it', async () => {
    const api = mockApi();
    api.sendMessage.mockImplementation(async () => answerStream());
    const box = await open(api, paused());
    expect(
      screen.getByText(
        'After you send, the queue continues when this run ends.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Queue' })).toBeNull();

    await userEvent.type(box, 'me first{Enter}');
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    await userEvent.type(box, 'me too{Control>}{Enter}{/Control}');
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(2));
    expect(api.resumeQueue).not.toHaveBeenCalled();
    expect(api.queueMessage).not.toHaveBeenCalled();
  });
});

describe('a backend that runs as many runs as it may', () => {
  it('says the message waits while a full backend refuses it, and sends it again', async () => {
    const api = mockApi();
    let answerNow!: (response: Response) => void;
    api.sendMessage
      .mockRejectedValueOnce(await busyRefusal('0'))
      .mockImplementationOnce(
        () =>
          new Promise<Response>(resolve => {
            answerNow = resolve;
          }),
      );
    const box = await open(api, detail());
    await userEvent.type(box, 'hello{Enter}');

    expect(
      await screen.findByText(t('conversation.busyWait')),
    ).toBeInTheDocument();
    expect(api.sendMessage).toHaveBeenCalledTimes(2);
    expect(api.sendMessage.mock.calls[1][1]).toEqual(
      api.sendMessage.mock.calls[0][1],
    );

    answerNow(answerStream());
    await waitFor(() =>
      expect(
        screen.queryByText(t('conversation.busyWait')),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByText(BUSY_TEXT)).not.toBeInTheDocument();
  });

  it('says the server is busy once three more tries were refused', async () => {
    const api = mockApi();
    api.sendMessage.mockRejectedValue(await busyRefusal('0'));
    const box = await open(api, detail());
    await userEvent.type(box, 'hello{Enter}');

    expect(await screen.findByText(BUSY_TEXT)).toBeInTheDocument();
    expect(api.sendMessage).toHaveBeenCalledTimes(4);
    expect(
      screen.queryByText(t('conversation.busyWait')),
    ).not.toBeInTheDocument();
  });

  it('sends a decision again while a full backend refuses it', async () => {
    const api = mockApi();
    api.decide
      .mockRejectedValueOnce(await busyRefusal('0'))
      .mockResolvedValueOnce(answerStream());
    await open(
      api,
      detail({
        run: run('waiting_approval'),
        awaitingDecision: ['c1'],
        items: items(user('restart payments'), call('c1')),
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: /Allow/ }));

    await waitFor(() => expect(api.decide).toHaveBeenCalledTimes(2));
    expect(api.decide.mock.calls[1].slice(0, 3)).toEqual(
      api.decide.mock.calls[0].slice(0, 3),
    );
    await waitFor(() =>
      expect(
        screen.queryByText(t('conversation.busyWait')),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByText(BUSY_TEXT)).not.toBeInTheDocument();
  });
});

describe('a message that the backend did not take', () => {
  const userTexts = () =>
    Array.from(
      document.querySelectorAll('[class*="chat-message-user"]'),
      element => element.textContent,
    );
  const idle = () => detail({ items: items(user('a'), answer('b', 1)) });
  const notTaken: Array<[string, () => Promise<Error>]> = [
    ['a full backend, after every try (503)', () => busyRefusal('0')],
    [
      'too many runs of the user (429)',
      () => refusal(429, 'TooManyActiveRuns'),
    ],
    ['a backend that shuts down (503)', () => refusal(503, 'ShuttingDown')],
    ['no answer (network error)', async () => new TypeError('Failed to fetch')],
  ];

  it.each(notTaken)(
    'keeps the text in the box and shows no sent message: %s',
    async (_name, failure) => {
      const api = mockApi();
      api.sendMessage.mockRejectedValue(await failure());
      // After an error the view reads what the backend stored.
      api.getSession.mockResolvedValue(idle());
      const box = await open(api, idle());

      await userEvent.type(box, 'list the services{Enter}');

      expect(await screen.findByRole('alert')).toBeInTheDocument();
      await waitFor(() => expect(box).toHaveValue('list the services'));
      expect(userTexts()).toEqual(['a']);
    },
  );

  it('shows no sent message when the stored session cannot be read either', async () => {
    const api = mockApi();
    api.sendMessage.mockRejectedValue(new TypeError('Failed to fetch'));
    api.getSession.mockRejectedValue(new TypeError('Failed to fetch'));
    const box = await open(api, idle());

    await userEvent.type(box, 'list the services{Enter}');

    await waitFor(() => expect(box).toHaveValue('list the services'));
    await waitFor(() => expect(api.getSession).toHaveBeenCalled());
    expect(userTexts()).toEqual(['a']);
  });

  it('sends the text again from the box as one message', async () => {
    const api = mockApi();
    api.sendMessage
      .mockRejectedValueOnce(await refusal(429, 'TooManyActiveRuns'))
      .mockResolvedValueOnce(answerStream());
    api.getSession.mockResolvedValue(idle());
    const box = await open(api, idle());
    await userEvent.type(box, 'list the services{Enter}');
    await waitFor(() => expect(box).toHaveValue('list the services'));

    await userEvent.type(box, '{Enter}');

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(2));
    expect(api.sendMessage.mock.calls[1][1]).toEqual(
      api.sendMessage.mock.calls[0][1],
    );
    await waitFor(() => expect(box).toHaveValue(''));
    expect(userTexts()).toEqual(['a', 'list the services']);
  });

  it('keeps the references of the box', async () => {
    const api = mockApi();
    api.sendMessage.mockRejectedValue(await refusal(429, 'TooManyActiveRuns'));
    const contents = createSendContentsStore();
    contents.add([{ kind: 'text', text: 'the error log', title: 'Log' }]);
    await renderInTestApp(
      <SessionView
        api={api}
        detail={idle()}
        toolsets={[]}
        contents={contents}
      />,
      { routeEntries: ['/ai-chat/s-1'] },
    );
    const box = screen.getByLabelText('Message');

    await userEvent.type(box, 'why{Enter}');

    await waitFor(() => expect(box).toHaveValue('why'));
    expect(api.sendMessage.mock.calls[0][1]).toMatchObject({
      references: [{ kind: 'text', text: 'the error log', title: 'Log' }],
    });
    expect(screen.getByRole('button', { name: 'Remove Log' })).toBeVisible();
  });

  it('puts the first message of a new session back into the box, with its references and images', async () => {
    const api = mockApi();
    api.sendMessage.mockRejectedValue(await busyRefusal('0'));
    api.getInputConfig.mockResolvedValue({
      images: {
        enabled: true,
        mediaTypes: ['image/png'],
        maxPerMessage: 4,
        maxBytes: 1024,
        maxBytesPerInput: 20 * 1024 * 1024,
        maxPendingPerSession: 12,
      },
      insertMaxPerRun: 5,
      queueMaxMessages: 5,
      references: { maxPerMessage: 5, maxTextLength: 4000 },
    });
    stubObjectUrls();
    await renderInTestApp(
      <SessionView
        api={api}
        detail={detail()}
        toolsets={[]}
        firstMessage="list the services"
        firstAttachments={[
          { id: 'att-1', mediaType: 'image/png', name: 'dot.png', size: 4 },
        ]}
        firstReferences={[
          { kind: 'entity', entityRef: 'component:default/payments' },
        ]}
      />,
      { routeEntries: ['/ai-chat/s-1'] },
    );
    const box = screen.getByLabelText('Message');

    expect(await screen.findByText(BUSY_TEXT)).toBeInTheDocument();
    await waitFor(() => expect(box).toHaveValue('list the services'));
    expect(api.sendMessage).toHaveBeenCalledTimes(4);
    expect(userTexts()).toEqual([]);
    expect(
      screen.getByRole('button', { name: 'Remove dot.png' }),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Remove payments' }),
    ).toBeVisible();
  });

  it('keeps the text of an insert and of a queued message that got no answer', async () => {
    const api = mockApi();
    api.insertMessage.mockRejectedValue(new TypeError('Failed to fetch'));
    api.queueMessage.mockRejectedValue(new TypeError('Failed to fetch'));
    const box = await open(api, running());

    await userEvent.type(box, 'also this{Enter}');
    await waitFor(() => expect(api.insertMessage).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(box).toHaveValue('also this'));

    await userEvent.clear(box);
    await userEvent.type(box, 'and later{Control>}{Enter}{/Control}');
    await waitFor(() => expect(api.queueMessage).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(box).toHaveValue('and later'));
  });
});
