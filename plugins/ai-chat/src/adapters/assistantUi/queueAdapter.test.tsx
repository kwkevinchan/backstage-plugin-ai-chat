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

import { act, renderHook, waitFor } from '@testing-library/react';
import type { AppendMessage } from '@assistant-ui/react';
import type { ChatSessionDetail } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  call,
  detail,
  inserted,
  insertedItem,
  items,
  mockApi,
  openStream,
  refusal,
  run,
  streamResponse,
  user,
} from '../../testData';
import {
  QUEUED_GONE_TEXT,
  RUN_STILL_STOPPING_TEXT,
} from '../../application/sessionChatHelpers';
import { useSessionChat } from '../../application/useSessionChat';
import { toCompleteAttachment } from './attachmentAdapter';
import { insertedItemId, useQueueAdapter } from './queueAdapter';

// The contract of the queue adapter: each method of the queue of assistant-ui
// reaches the route of the backend that the design names, through the chat.

const page = { path: '/ai-chat/s-1' };

const queued = (id: string, text: string, position = 1) => ({
  id,
  position,
  text,
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
});
const queueOf = (...texts: string[]) => ({
  items: texts.map((text, i) => queued(`q${i + 1}`, text, i + 1)),
  paused: false,
});

const image = {
  id: 'img-1',
  mediaType: 'image/png',
  name: 'dot.png',
  size: 70,
};

const message = (text: string, attachments = [] as (typeof image)[]) =>
  ({
    role: 'user',
    content: text ? [{ type: 'text', text }] : [],
    attachments: attachments.map(toCompleteAttachment),
    createdAt: new Date(),
    parentId: null,
    sourceId: null,
    runConfig: undefined,
    metadata: { custom: {} },
  } as unknown as AppendMessage);

const runningDetail = () =>
  detail({
    run: run('running'),
    items: items(user('start the work'), inserted('look at search', 'pending')),
    queue: queueOf('a', 'b', 'c'),
  });
const waitingDetail = () =>
  detail({
    run: run('waiting_approval'),
    awaitingDecision: ['c1'],
    items: items(user('restart payments'), call('c1')),
    queue: queueOf('a', 'b', 'c'),
  });
const idleDetail = () => detail({ items: items(user('done')) });

function setup(d: ChatSessionDetail) {
  const api = mockApi();
  // A running run is followed through a stream that stays open.
  api.follow.mockResolvedValue(openStream().response);
  api.sendMessage.mockImplementation(async () =>
    streamResponse([
      { type: 'start', messageId: 'run_r-2' },
      { type: 'finish', finishReason: 'stop' },
    ]),
  );
  const hook = renderHook(() => {
    const chat = useSessionChat({ api, detail: d, page });
    const queue = useQueueAdapter({
      queued: chat.queue,
      inserted: chat.pending,
      send: chat.send,
      queueMessage: chat.queueMessage,
      editQueued: chat.editQueued,
      removeQueued: chat.removeQueued,
      moveQueued: chat.moveQueued,
      sendQueuedNow: chat.sendQueuedNow,
    });
    return { chat, queue };
  });
  return { api, ...hook };
}

describe('queue adapter: the two lanes', () => {
  it('has the queue of the backend in items, and the inserted messages that were not read in steerItems', () => {
    const { result } = setup(runningDetail());
    const { queue } = result.current;
    expect(queue.items.map(item => [item.id, item.parts])).toEqual([
      ['q1', [{ type: 'text', text: 'a' }]],
      ['q2', [{ type: 'text', text: 'b' }]],
      ['q3', [{ type: 'text', text: 'c' }]],
    ]);
    expect(queue.steerItems.map(item => item.id)).toEqual([insertedItemId(2)]);
    expect(queue.steerItems[0].parts).toEqual([
      { type: 'text', text: 'look at search' },
    ]);
    expect(queue.laneOf('q2')).toBe('queue');
    expect(queue.laneOf(insertedItemId(2))).toBe('steer');
    expect(queue.laneOf('nothing')).toBeUndefined();
  });

  it('gives the images of an item', () => {
    const d = waitingDetail();
    const images = [
      { id: 'i1', mediaType: 'image/png', name: 'a.png', size: 1 },
      { id: 'i2', mediaType: 'image/png', name: 'b.png', size: 1 },
    ];
    d.queue.items[0].attachments = images;
    const { result } = setup(d);
    expect(result.current.queue.attachmentsOf('q1')).toEqual(images);
    expect(result.current.queue.attachmentsOf('q2')).toEqual([]);
  });
});

describe('queue adapter: steer and enqueue in each state of the run', () => {
  it('waiting_approval: steer and enqueue both queue', async () => {
    const { api, result } = setup(waitingDetail());
    api.queueMessage.mockResolvedValue(queued('q4', 'x', 4));

    await act(() => result.current.queue.steer(message('one')));
    await act(() => result.current.queue.enqueue(message('two')));
    expect(api.queueMessage.mock.calls.map(c => c[1].text)).toEqual([
      'one',
      'two',
    ]);
    expect(api.insertMessage).not.toHaveBeenCalled();
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it('sends the images of a message: insert and queue while running, send with no run', async () => {
    const running = setup(runningDetail());
    running.api.insertMessage.mockResolvedValue(insertedItem(4, ''));
    running.api.queueMessage.mockResolvedValue(queued('q4', '', 4));
    await act(async () => {
      expect(
        await running.result.current.queue.steer(message('', [image])),
      ).toBe(true);
    });
    expect(running.api.insertMessage).toHaveBeenCalledWith('s-1', 'r-1', {
      text: '',
      page,
      attachmentIds: ['img-1'],
    });
    await act(async () => {
      expect(
        await running.result.current.queue.enqueue(message('look', [image])),
      ).toBe(true);
    });
    expect(running.api.queueMessage).toHaveBeenCalledWith('s-1', {
      text: 'look',
      page,
      attachmentIds: ['img-1'],
    });

    const idle = setup(idleDetail());
    await act(() => idle.result.current.queue.enqueue(message('', [image])));
    await waitFor(() => expect(idle.api.sendMessage).toHaveBeenCalledTimes(1));
    expect(idle.api.sendMessage.mock.calls[0][1]).toEqual(
      expect.objectContaining({ text: '', attachmentIds: ['img-1'] }),
    );
  });

  it('sends nothing for a message without text', async () => {
    const { api, result } = setup(runningDetail());
    await act(async () => {
      expect(await result.current.queue.steer(message('  '))).toBe(false);
    });
    expect(api.insertMessage).not.toHaveBeenCalled();
  });
});

describe('queue adapter: changes to the queue', () => {
  it('edit and remove use PATCH and DELETE of the queued message', async () => {
    const { api, result } = setup(waitingDetail());
    api.updateQueuedMessage.mockResolvedValue(queued('q2', 'b2', 2));

    await act(async () => {
      expect(await result.current.queue.edit('q2', message('b2'))).toBe(true);
    });
    expect(api.updateQueuedMessage).toHaveBeenCalledWith('s-1', 'q2', {
      text: 'b2',
    });
    await act(() => result.current.queue.remove('q1'));
    expect(api.deleteQueuedMessage).toHaveBeenCalledWith('s-1', 'q1');
    expect(result.current.queue.items.map(item => item.id)).toEqual([
      'q2',
      'q3',
    ]);
  });

  it('move within the queue puts the queue in the new order (PUT queue/order)', async () => {
    const { api, result } = setup(waitingDetail());
    api.reorderQueue.mockImplementation(async (_id, { ids }) => ({
      items: ids.map((id, i) =>
        queued(id, { q1: 'a', q2: 'b', q3: 'c' }[id]!, i + 1),
      ),
      paused: false,
    }));

    await act(() =>
      result.current.queue.move('q3', { lane: 'queue', insertBefore: 'q1' }),
    );
    expect(api.reorderQueue).toHaveBeenLastCalledWith('s-1', {
      ids: ['q3', 'q1', 'q2'],
    });
    await act(() =>
      result.current.queue.move('q3', { lane: 'queue', insertAfter: 'q2' }),
    );
    expect(api.reorderQueue).toHaveBeenLastCalledWith('s-1', {
      ids: ['q1', 'q2', 'q3'],
    });
    // A move to where the item is already asks nothing.
    await act(() =>
      result.current.queue.move('q3', { lane: 'queue', insertAfter: 'q2' }),
    );
    expect(api.reorderQueue).toHaveBeenCalledTimes(2);
  });

  it('leaves an inserted message alone: no edit, no remove, no move', async () => {
    const { api, result } = setup(runningDetail());
    const id = insertedItemId(2);
    await act(async () => {
      expect(await result.current.queue.edit(id, message('x'))).toBe(false);
    });
    await act(() => result.current.queue.remove(id));
    await act(() =>
      result.current.queue.move(id, { lane: 'steer', insertAfter: null }),
    );
    expect(api.updateQueuedMessage).not.toHaveBeenCalled();
    expect(api.deleteQueuedMessage).not.toHaveBeenCalled();
    expect(api.insertQueuedMessage).not.toHaveBeenCalled();
    expect(api.reorderQueue).not.toHaveBeenCalled();
  });
});

describe('queue adapter: move to the steer lane ("send now")', () => {
  const steer = { lane: 'steer', insertAfter: null } as const;

  /** The session once `b` started the next run. */
  const sentDetail = () =>
    detail({
      run: run('running', 'r-2'),
      items: items(user('start the work'), user('b')),
      queue: queueOf('a', 'c'),
    });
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

  it('reads the queue, then sends the message as a new run and follows its stream', async () => {
    const { api, result } = setup(runningDetail());
    // The first read is before the send; later ones are without `b`.
    api.getQueue
      .mockResolvedValue(queueOf('a', 'c'))
      .mockResolvedValueOnce(queueOf('a', 'b', 'c'));
    api.sendQueuedNow.mockResolvedValue(newRun());
    api.getSession.mockResolvedValue(sentDetail());

    act(() => {
      result.current.queue.move('q2', steer);
    });

    await waitFor(() => expect(result.current.chat.activeRun?.id).toBe('r-2'));
    expect(api.sendQueuedNow).toHaveBeenCalledWith(
      's-1',
      'q2',
      expect.anything(),
    );
    expect(api.getQueue.mock.invocationCallOrder[0]).toBeLessThan(
      api.sendQueuedNow.mock.invocationCallOrder[0],
    );
    // The page does not stop the run itself: the backend does.
    expect(api.cancelRun).not.toHaveBeenCalled();
    expect(result.current.queue.items.map(item => item.parts[0])).toEqual([
      { type: 'text', text: 'a' },
      { type: 'text', text: 'c' },
    ]);
    expect(
      result.current.chat.messages.filter(m => m.role === 'user').at(-1)?.parts,
    ).toMatchObject([{ type: 'text', text: 'b' }]);
    await waitFor(() => expect(result.current.chat.sendingNow).toBe(false));
  });

  it('sends while the run waits for a decision', async () => {
    const { api, result } = setup(waitingDetail());
    api.getQueue.mockResolvedValue(queueOf('a', 'b', 'c'));
    api.sendQueuedNow.mockResolvedValue(newRun());
    api.getSession.mockResolvedValue(sentDetail());

    act(() => {
      result.current.queue.move('q2', steer);
    });

    await waitFor(() => expect(result.current.chat.activeRun?.id).toBe('r-2'));
    expect(api.sendQueuedNow).toHaveBeenCalledTimes(1);
    expect(result.current.chat.awaiting).toEqual([]);
  });

  it('does not stop the run for a message that the stored queue no longer has', async () => {
    const { api, result } = setup(runningDetail());
    api.getQueue.mockResolvedValue({
      items: [queued('q1', 'a')],
      paused: false,
    });

    await act(() => result.current.queue.move('q2', steer));

    expect(api.sendQueuedNow).not.toHaveBeenCalled();
    expect(result.current.chat.queueNotice).toBe(QUEUED_GONE_TEXT);
    expect(result.current.queue.items.map(item => item.id)).toEqual(['q1']);
  });

  it.each([
    [404, 'QueuedMessageNotFound', QUEUED_GONE_TEXT],
    [409, 'RunStillStopping', RUN_STILL_STOPPING_TEXT],
  ])(
    '%i %s: says so, reads the session and follows the run again',
    async (status, name, notice) => {
      const { api, result } = setup(runningDetail());
      api.getQueue.mockResolvedValue(queueOf('a', 'b', 'c'));
      api.sendQueuedNow.mockRejectedValue(await refusal(status, name));
      api.getSession.mockResolvedValue(runningDetail());
      await waitFor(() => expect(api.follow).toHaveBeenCalledTimes(1));

      await act(() => result.current.queue.move('q2', steer));

      await waitFor(() => expect(api.follow).toHaveBeenCalledTimes(2));
      expect(result.current.chat.queueNotice).toBe(notice);
      expect(result.current.chat.error).toBeUndefined();
      expect(result.current.queue.items).toHaveLength(3);
    },
  );

  it('takes one send now at a time', async () => {
    const { api, result } = setup(runningDetail());
    api.getQueue.mockResolvedValue(queueOf('a', 'b', 'c'));
    api.sendQueuedNow.mockResolvedValue(newRun());
    api.getSession.mockResolvedValue(sentDetail());

    await act(async () => {
      const first = result.current.queue.move('q2', steer);
      const second = result.current.queue.move('q2', steer);
      await Promise.all([first, second]);
    });
    expect(api.sendQueuedNow).toHaveBeenCalledTimes(1);
  });
});
