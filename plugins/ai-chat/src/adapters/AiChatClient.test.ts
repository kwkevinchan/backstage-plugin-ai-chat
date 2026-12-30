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

import { ResponseError } from '@backstage/errors';
import { AiChatClient } from './AiChatClient';

function setup(response: Response | (() => Response)) {
  const fetch = jest
    .fn()
    .mockImplementation(async () =>
      typeof response === 'function' ? response() : response,
    );
  const client = new AiChatClient({
    discoveryApi: { getBaseUrl: async () => 'http://backend/api/ai-chat' },
    fetchApi: { fetch },
  });
  return { client, fetch };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const urls = (fetch: jest.Mock) =>
  fetch.mock.calls.map(([url, init]) => [init?.method ?? 'GET', url]);

describe('AiChatClient', () => {
  it('reads the list, one session and the toolsets', async () => {
    const list = setup(json({ items: [{ id: 'a' }] }));
    expect(await list.client.listSessions()).toEqual([{ id: 'a' }]);
    const one = setup(json({ session: { id: 'a/b' } }));
    await one.client.getSession('a/b');
    const sets = setup(json({ items: [{ id: 'read' }] }));
    expect(await sets.client.listToolsets()).toEqual([{ id: 'read' }]);
    expect(urls(list.fetch)).toEqual([
      ['GET', 'http://backend/api/ai-chat/sessions'],
    ]);
    expect(urls(one.fetch)).toEqual([
      ['GET', 'http://backend/api/ai-chat/sessions/a%2Fb'],
    ]);
    expect(urls(sets.fetch)).toEqual([
      ['GET', 'http://backend/api/ai-chat/toolsets'],
    ]);
  });

  it('searches the share recipients', async () => {
    const list = {
      items: [{ subjectRef: 'user:default/bob', title: 'Bob', kind: 'User' }],
      truncated: false,
    };
    const { client, fetch } = setup(() => json(list));
    expect(await client.searchShareRecipients('b o&b')).toEqual(list);
    expect(await client.searchShareRecipients('')).toEqual(list);
    expect(urls(fetch)).toEqual([
      ['GET', 'http://backend/api/ai-chat/share-recipients?q=b+o%26b'],
      ['GET', 'http://backend/api/ai-chat/share-recipients'],
    ]);
  });

  it('lists, makes, changes and cancels the shares of a session (P2-04)', async () => {
    const share = {
      id: 'sh/1',
      audience: 'subject',
      subjectRef: 'user:default/bob',
    };
    const { client, fetch } = setup(() => json({ items: [share], ...share }));
    expect(await client.listShares('a/b')).toEqual([share]);
    expect(
      await client.createShare('a/b', {
        subjectRef: 'user:default/bob',
        mode: 'live',
      }),
    ).toMatchObject(share);
    await client.updateShare('a/b', 'sh/1', { includeToolOutputs: false });
    await client.revokeShare('a/b', 'sh/1');
    expect(urls(fetch)).toEqual([
      ['GET', 'http://backend/api/ai-chat/sessions/a%2Fb/shares'],
      ['POST', 'http://backend/api/ai-chat/sessions/a%2Fb/shares'],
      ['PATCH', 'http://backend/api/ai-chat/sessions/a%2Fb/shares/sh%2F1'],
      ['DELETE', 'http://backend/api/ai-chat/sessions/a%2Fb/shares/sh%2F1'],
    ]);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
      subjectRef: 'user:default/bob',
      mode: 'live',
    });
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({
      includeToolOutputs: false,
    });
  });

  it('lists, reads and copies the expired sessions (SE-07)', async () => {
    const list = { enabled: true, items: [{ id: 'a/b' }] };
    const { client, fetch } = setup(() => json(list));
    expect(await client.listExpiredSessions()).toEqual(list);
    await client.getExpiredSession('a/b');
    await client.forkExpiredSession('a/b');
    expect(urls(fetch)).toEqual([
      ['GET', 'http://backend/api/ai-chat/expired-sessions'],
      ['GET', 'http://backend/api/ai-chat/expired-sessions/a%2Fb'],
      ['POST', 'http://backend/api/ai-chat/expired-sessions/a%2Fb/fork'],
    ]);
  });

  it('forks a session with an empty body or with upToSeq', async () => {
    const forked = { id: 's-new' };
    const { client, fetch } = setup(() => json(forked));
    expect(await client.forkSession('a/b')).toEqual(forked);
    expect(await client.forkSession('a/b', { upToSeq: 5 })).toEqual(forked);
    expect(urls(fetch)).toEqual([
      ['POST', 'http://backend/api/ai-chat/sessions/a%2Fb/fork'],
      ['POST', 'http://backend/api/ai-chat/sessions/a%2Fb/fork'],
    ]);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({});
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ upToSeq: 5 });
  });

  it('throws the answer of a refused share', async () => {
    const { client } = setup(
      json({ error: { name: 'ShareNotFound', message: 'x' } }, 404),
    );
    await expect(client.revokeShare('a', 'sh1')).rejects.toBeInstanceOf(
      ResponseError,
    );
  });

  it('sends a title search and the archived flag as query parameters', async () => {
    const { client, fetch } = setup(json({ items: [] }));
    await client.listSessions({ query: 'Build', includeArchived: true });
    expect(urls(fetch)).toEqual([
      [
        'GET',
        'http://backend/api/ai-chat/sessions?q=Build&includeArchived=true',
      ],
    ]);
  });

  it('sends the limit and the cursor of a page, and reads the cursor of the next one (6-01)', async () => {
    const { client, fetch } = setup(
      json({ items: [{ id: 'a' }], nextCursor: 'next-1' }),
    );
    expect(
      await client.listSessionPage({
        query: 'Build',
        limit: 20,
        cursor: 'c 1',
      }),
    ).toEqual({ items: [{ id: 'a' }], nextCursor: 'next-1' });
    expect(urls(fetch)).toEqual([
      [
        'GET',
        'http://backend/api/ai-chat/sessions?q=Build&limit=20&cursor=c+1',
      ],
    ]);
  });

  it('lists the expired sessions with a limit and a cursor when it is given one (6-01)', async () => {
    const first = setup(json({ enabled: true, items: [] }));
    await first.client.listExpiredSessions();
    const next = setup(json({ enabled: true, items: [], nextCursor: 'n' }));
    expect(
      await next.client.listExpiredSessions({ limit: 10, cursor: 'c1' }),
    ).toEqual({ enabled: true, items: [], nextCursor: 'n' });
    expect(urls(first.fetch)).toEqual([
      ['GET', 'http://backend/api/ai-chat/expired-sessions'],
    ]);
    expect(urls(next.fetch)).toEqual([
      ['GET', 'http://backend/api/ai-chat/expired-sessions?limit=10&cursor=c1'],
    ]);
  });

  it('sends the entity of the sessions to list, encoded (SE-06)', async () => {
    const { client, fetch } = setup(json({ items: [] }));
    await client.listSessions({ entityRef: 'component:default/a b&c' });
    expect(urls(fetch)).toEqual([
      [
        'GET',
        'http://backend/api/ai-chat/sessions?entityRef=component%3Adefault%2Fa+b%26c',
      ],
    ]);
  });

  it('creates, updates and deletes with the right methods and bodies', async () => {
    const { client, fetch } = setup(() => json({ id: 'new' }));
    await client.createSession({ enabledToolsets: ['read'] });
    await client.updateSession('x', { enabledToolsets: [] });
    await client.deleteSession('x');
    expect(urls(fetch)).toEqual([
      ['POST', 'http://backend/api/ai-chat/sessions'],
      ['PATCH', 'http://backend/api/ai-chat/sessions/x'],
      ['DELETE', 'http://backend/api/ai-chat/sessions/x'],
    ]);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      enabledToolsets: ['read'],
    });
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
      enabledToolsets: [],
    });
  });

  it('posts a message, a decision and a resume, and gives the response as it is', async () => {
    const { client, fetch } = setup(() => new Response('data: [DONE]\n\n'));
    const signal = new AbortController().signal;
    const page = { path: '/ai-chat' };
    await client.sendMessage('s', { text: 'hi', page }, signal);
    await client.decide('s', 'c/1', { approved: true, page }, signal);
    await client.resume('s', { page }, signal);
    expect(urls(fetch)).toEqual([
      ['POST', 'http://backend/api/ai-chat/sessions/s/runs'],
      [
        'POST',
        'http://backend/api/ai-chat/sessions/s/tool-calls/c%2F1/decision',
      ],
      ['POST', 'http://backend/api/ai-chat/sessions/s/resume'],
    ]);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      text: 'hi',
      page,
    });
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
      approved: true,
      page,
    });
    expect(fetch.mock.calls[0][1].signal).toBe(signal);
  });

  it('gives undefined for 204 of resume and of the stream, and never sends afterSeq', async () => {
    const { client, fetch } = setup(() => new Response(null, { status: 204 }));
    expect(await client.resume('s', {})).toBeUndefined();
    expect(await client.follow('s')).toBeUndefined();
    expect(fetch.mock.calls[1][0]).toBe(
      'http://backend/api/ai-chat/sessions/s/stream',
    );
  });

  it('throws the error of the backend for a failed request', async () => {
    const { client } = setup(
      json(
        { error: { name: 'ConflictError', message: 'A run is active' } },
        409,
      ),
    );
    await expect(client.sendMessage('s', { text: 'x' })).rejects.toBeInstanceOf(
      ResponseError,
    );
  });

  it('cancels a run, and does not fail when the run has ended (409)', async () => {
    const ok = setup(() => json({}, 202));
    await ok.client.cancelRun('s', 'r/1');
    expect(urls(ok.fetch)).toEqual([
      ['POST', 'http://backend/api/ai-chat/sessions/s/runs/r%2F1/cancel'],
    ]);
    const ended = setup(() =>
      json({ error: { name: 'ConflictError', message: 'ended' } }, 409),
    );
    await expect(ended.client.cancelRun('s', 'r')).resolves.toBeUndefined();
    const broken = setup(() =>
      json({ error: { name: 'Error', message: 'down' } }, 503),
    );
    await expect(broken.client.cancelRun('s', 'r')).rejects.toBeInstanceOf(
      ResponseError,
    );
  });

  it('inserts a message into a run and returns the stored item', async () => {
    const { client, fetch } = setup(() =>
      json({ kind: 'user_message', seq: 4, text: 'also this' }, 201),
    );
    const item = await client.insertMessage('s', 'r/1', {
      text: 'also this',
      page: { path: '/x' },
    });
    expect(item).toMatchObject({ seq: 4, text: 'also this' });
    expect(urls(fetch)).toEqual([
      ['POST', 'http://backend/api/ai-chat/sessions/s/runs/r%2F1/messages'],
    ]);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      text: 'also this',
      page: { path: '/x' },
    });
  });

  it('keeps the name of a 409 so that the screen can tell the refusals apart', async () => {
    const { client } = setup(() =>
      json(
        {
          error: { name: 'InsertLimitReached', message: 'too many' },
          request: { method: 'POST', url: '/x' },
          response: { statusCode: 409 },
        },
        409,
      ),
    );
    const error = await client
      .insertMessage('s', 'r', { text: 'x' })
      .catch(e => e);
    expect(error).toBeInstanceOf(ResponseError);
    expect(error.response.status).toBe(409);
    expect(error.body.error.name).toBe('InsertLimitReached');
  });

  it('reads and changes the queue with the routes of the queue', async () => {
    const queue = {
      items: [{ id: 'q1', position: 1, text: 'a' }],
      paused: false,
    };
    const read = setup(json(queue));
    expect(await read.client.getQueue('s')).toEqual(queue);

    const add = setup(json(queue.items[0], 201));
    expect(await add.client.queueMessage('s', { text: 'a' })).toEqual(
      queue.items[0],
    );

    const edit = setup(json(queue.items[0]));
    await edit.client.updateQueuedMessage('s', 'q/1', { text: 'b' });

    const del = setup(() => new Response(null, { status: 204 }));
    await del.client.deleteQueuedMessage('s', 'q1');

    const order = setup(json(queue));
    expect(await order.client.reorderQueue('s', { ids: ['q2', 'q1'] })).toEqual(
      queue,
    );

    expect(urls(read.fetch)).toEqual([
      ['GET', 'http://backend/api/ai-chat/sessions/s/queue'],
    ]);
    expect(urls(add.fetch)).toEqual([
      ['POST', 'http://backend/api/ai-chat/sessions/s/queue'],
    ]);
    expect(urls(edit.fetch)).toEqual([
      ['PATCH', 'http://backend/api/ai-chat/sessions/s/queue/q%2F1'],
    ]);
    expect(urls(del.fetch)).toEqual([
      ['DELETE', 'http://backend/api/ai-chat/sessions/s/queue/q1'],
    ]);
    expect(urls(order.fetch)).toEqual([
      ['PUT', 'http://backend/api/ai-chat/sessions/s/queue/order'],
    ]);
    expect(JSON.parse(order.fetch.mock.calls[0][1].body)).toEqual({
      ids: ['q2', 'q1'],
    });
  });

  it('turns a queued message into an insert with POST /queue/:queuedId/insert', async () => {
    const item = {
      kind: 'user_message',
      seq: 3,
      runId: 'r1',
      text: 'send now',
      delivery: 'inserted',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const { client, fetch } = setup(json(item, 201));
    expect(
      await client.insertQueuedMessage('s', 'q/1', { runId: 'r1' }),
    ).toEqual(item);
    expect(urls(fetch)).toEqual([
      ['POST', 'http://backend/api/ai-chat/sessions/s/queue/q%2F1/insert'],
    ]);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ runId: 'r1' });
  });

  it('continues the queue: the stream of the new run, or nothing (204)', async () => {
    const stream = setup(
      () =>
        new Response('data: [DONE]\n\n', {
          headers: { 'content-type': 'text/event-stream' },
        }),
    );
    expect(await stream.client.resumeQueue('s')).toBeInstanceOf(Response);
    expect(urls(stream.fetch)).toEqual([
      ['POST', 'http://backend/api/ai-chat/sessions/s/queue/resume'],
    ]);
    const nothing = setup(() => new Response(null, { status: 204 }));
    expect(await nothing.client.resumeQueue('s')).toBeUndefined();
  });

  it('reads the input config, uploads an image and reads its bytes', async () => {
    const config = setup(
      json({
        images: { enabled: true },
        insertMaxPerRun: 5,
        queueMaxMessages: 5,
      }),
    );
    expect(await config.client.getInputConfig()).toMatchObject({
      images: { enabled: true },
    });
    expect(urls(config.fetch)).toEqual([
      ['GET', 'http://backend/api/ai-chat/input-config'],
    ]);

    const progress: number[] = [];
    const upload = setup(json({ id: 'att-1', name: 'dot.png' }));
    const body = new Blob([new Uint8Array(4)], { type: 'image/png' });
    await upload.client.uploadAttachment('s/1', body, 'dot.png', loaded =>
      progress.push(loaded),
    );
    expect(urls(upload.fetch)).toEqual([
      [
        'POST',
        'http://backend/api/ai-chat/sessions/s%2F1/attachments?name=dot.png',
      ],
    ]);
    expect(upload.fetch.mock.calls[0][1].headers).toEqual({
      'Content-Type': 'image/png',
    });
    expect(upload.fetch.mock.calls[0][1].body).toBe(body);
    expect(progress).toEqual([0, 4]);

    const bytes = new Blob([new Uint8Array(4)], { type: 'image/png' });
    const read = setup(new Response(bytes));
    expect(await read.client.readAttachment('s/1', 'att/1')).toBeInstanceOf(
      Blob,
    );
    expect(urls(read.fetch)).toEqual([
      ['GET', 'http://backend/api/ai-chat/sessions/s%2F1/attachments/att%2F1'],
    ]);

    const del = setup(new Response(null, { status: 204 }));
    await del.client.deleteAttachment('s/1', 'att/1');
    expect(urls(del.fetch)).toEqual([
      [
        'DELETE',
        'http://backend/api/ai-chat/sessions/s%2F1/attachments/att%2F1',
      ],
    ]);
  });

  const idpHeader = (fetch: jest.Mock, index = 0) =>
    (fetch.mock.calls[index][1].headers as Record<string, string>)[
      'AI-Chat-IdP-Token'
    ];

  it('sends the identity-provider token only when exchange is on and a token API is bound', async () => {
    const fetch = jest.fn(async () => json({}));
    const client = new AiChatClient({
      discoveryApi: { getBaseUrl: async () => 'http://backend/api/ai-chat' },
      fetchApi: { fetch },
      tokenExchangeEnabled: true,
    });
    client.bindIdpToken({ getAccessToken: async () => 'user-access' });
    await client.sendMessage('s', { text: 'hi' });
    await client.decide('s', 'c1', { approved: true });
    await client.resume('s', {});
    await client.resumeQueue('s');
    await client.startAsyncTask('s', {
      sourceId: 'demo',
      input: { repo: 'a' },
    });
    await client.reauthAsyncTask('s', 'task/1');
    for (let index = 0; index < 6; index += 1) {
      expect(idpHeader(fetch, index)).toBe('user-access');
    }
    // A post that does not dispatch a task stays without the header.
    await client.createSession({});
    expect(idpHeader(fetch, 6)).toBeUndefined();
  });

  it('omits the identity-provider header when exchange is off or the API is not bound', async () => {
    const off = jest.fn(async () => json({}));
    const disabled = new AiChatClient({
      discoveryApi: { getBaseUrl: async () => 'http://backend/api/ai-chat' },
      fetchApi: { fetch: off },
      tokenExchangeEnabled: false,
    });
    disabled.bindIdpToken({ getAccessToken: async () => 'user-access' });
    await disabled.sendMessage('s', { text: 'hi' });
    expect(idpHeader(off)).toBeUndefined();

    const unbound = jest.fn(async () => json({}));
    const enabled = new AiChatClient({
      discoveryApi: { getBaseUrl: async () => 'http://backend/api/ai-chat' },
      fetchApi: { fetch: unbound },
      tokenExchangeEnabled: true,
    });
    await enabled.sendMessage('s', { text: 'hi' });
    expect(idpHeader(unbound)).toBeUndefined();
  });

  it('sends the request without the header when the token cannot be read', async () => {
    const fetch = jest.fn(async () => json({}));
    const client = new AiChatClient({
      discoveryApi: { getBaseUrl: async () => 'http://backend/api/ai-chat' },
      fetchApi: { fetch },
      tokenExchangeEnabled: true,
    });
    client.bindIdpToken({
      getAccessToken: async () => {
        throw new Error('signed out');
      },
    });
    await client.sendMessage('s', { text: 'hi' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(idpHeader(fetch)).toBeUndefined();
  });

  it('lists, creates, updates, and deletes personal memories', async () => {
    const sample = {
      id: 'mem/1',
      content: 'Prefer concise answers',
      source: 'stated' as const,
      kind: 'long_term' as const,
      createdAt: '2026-12-15T10:00:00.000Z',
      lastUsedAt: '2026-12-16T08:00:00.000Z',
      useCount: 2,
    };
    const { client, fetch } = setup(() =>
      json({ memories: [sample], memory: sample }),
    );
    expect(await client.listMemories()).toEqual([sample]);
    expect(
      await client.createMemory({
        content: 'Prefer concise answers',
        kind: 'long_term',
      }),
    ).toEqual(sample);
    expect(
      await client.updateMemory('mem/1', {
        content: 'Prefer bullet points',
        kind: 'long_term',
      }),
    ).toEqual(sample);
    await client.deleteMemory('mem/1');

    expect(urls(fetch)).toEqual([
      ['GET', 'http://backend/api/ai-chat/memories'],
      ['POST', 'http://backend/api/ai-chat/memories'],
      ['PATCH', 'http://backend/api/ai-chat/memories/mem%2F1'],
      ['DELETE', 'http://backend/api/ai-chat/memories/mem%2F1'],
    ]);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
      content: 'Prefer concise answers',
      kind: 'long_term',
    });
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({
      content: 'Prefer bullet points',
      kind: 'long_term',
    });
  });

  it('returns undefined from listMemories on 404 and throws on server errors', async () => {
    const missing = setup(new Response('Not Found', { status: 404 }));
    expect(await missing.client.listMemories()).toBeUndefined();
    expect(await missing.client.listMemoriesWithUsage()).toBeUndefined();

    const failing = setup(
      json({ error: { name: 'InternalError', message: 'boom' } }, 500),
    );
    await expect(failing.client.listMemories()).rejects.toBeInstanceOf(
      ResponseError,
    );
  });

  it('parses usage metadata and handles preview, apply, and 409 conflict for memory organization', async () => {
    const sample = {
      id: 'mem-1',
      content: 'Prefer concise answers',
      source: 'stated' as const,
      kind: 'long_term' as const,
      createdAt: '2026-12-15T10:00:00.000Z',
      lastUsedAt: '2026-12-16T08:00:00.000Z',
      useCount: 2,
    };

    const withUsage = setup(() =>
      json({
        memories: [sample],
        limit: 200,
        longTermCount: 160,
        longTermInjectedCount: 96,
        pinnedCount: 12,
        coreUsedChars: 840,
        coreMaxChars: 4000,
        organizeEnabled: true,
      }),
    );
    expect(await withUsage.client.listMemoriesWithUsage()).toEqual({
      memories: [sample],
      limit: 200,
      longTermCount: 160,
      longTermInjectedCount: 96,
      pinnedCount: 12,
      coreUsedChars: 840,
      coreMaxChars: 4000,
      organizeEnabled: true,
    });
    // listMemories preserves its array return shape.
    expect(await withUsage.client.listMemories()).toEqual([sample]);

    // Older backend returning only { memories } omits usage/organize fields.
    const oldBackend = setup(() => json({ memories: [sample] }));
    expect(await oldBackend.client.listMemoriesWithUsage()).toEqual({
      memories: [sample],
    });

    // Preview forwards AbortSignal and posts to /memories/organize/preview.
    const previewPayload = {
      considered: 150,
      total: 200,
      changes: [
        {
          type: 'delete' as const,
          reason: 'Duplicate of stated memory',
          sources: [
            {
              id: 'mem-1',
              revision: 'rev-1',
              content: 'Prefer concise answers',
              source: 'inferred' as const,
              kind: 'short_term' as const,
            },
          ],
        },
      ],
    };
    const previewSetup = setup(() => json(previewPayload));
    const controller = new AbortController();
    expect(
      await previewSetup.client.previewMemoryOrganization(controller.signal),
    ).toEqual(previewPayload);
    expect(urls(previewSetup.fetch)).toEqual([
      ['POST', 'http://backend/api/ai-chat/memories/organize/preview'],
    ]);
    expect(previewSetup.fetch.mock.calls[0][1]?.signal).toBe(controller.signal);

    // Apply 200 returns status: 'applied' with updated memories and usage.
    const applyOk = setup(() =>
      json({
        memories: [sample],
        limit: 200,
        longTermCount: 1,
        longTermInjectedCount: 1,
        organizeEnabled: true,
      }),
    );
    const applyBody = {
      changes: [
        {
          type: 'delete' as const,
          sources: [{ id: 'mem-2', revision: 'rev-2' }],
        },
      ],
    };
    expect(await applyOk.client.applyMemoryOrganization(applyBody)).toEqual({
      status: 'applied',
      memories: [sample],
      limit: 200,
      longTermCount: 1,
      longTermInjectedCount: 1,
      organizeEnabled: true,
    });
    expect(urls(applyOk.fetch)).toEqual([
      ['POST', 'http://backend/api/ai-chat/memories/organize/apply'],
    ]);
    expect(JSON.parse(String(applyOk.fetch.mock.calls[0][1]?.body))).toEqual(
      applyBody,
    );

    // Apply 409 returns status: 'conflict' with parsed conflictIndices.
    const applyConflict = setup(() =>
      json(
        {
          error: 'Some memories changed since preview.',
          conflictIndices: [1],
        },
        409,
      ),
    );
    expect(
      await applyConflict.client.applyMemoryOrganization(applyBody),
    ).toEqual({
      status: 'conflict',
      conflictIndices: [1],
      message: 'Some memories changed since preview.',
    });

    // Apply 503 throws ResponseError.
    const applyUnavailable = setup(() =>
      json({ error: 'Memory organization is not available.' }, 503),
    );
    await expect(
      applyUnavailable.client.applyMemoryOrganization(applyBody),
    ).rejects.toBeInstanceOf(ResponseError);
  });

  it('calls Temporal delegation draft and workflow control routes and attaches IdP token only on draft/confirm', async () => {
    const fetch = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(
      async () =>
        json({
          items: [],
          mode: 'awaiting_confirm',
          authorizationUrl: 'https://kc.test/auth',
          state: 'st-1',
          accepted: true,
          totalMessages: 1,
        }),
    );
    const client = new AiChatClient({
      discoveryApi: { getBaseUrl: async () => 'http://backend/api/ai-chat' },
      fetchApi: { fetch },
      tokenExchangeEnabled: true,
    });
    client.bindIdpToken({ getAccessToken: async () => 'idp-tok-1' });

    await client.proposeDelegationPlan('s1');
    await client.listDelegationDrafts('s1');
    await client.authorizeDelegationDraft('s1', 'd/1', {
      redirectAfter: '/ai-chat/s1',
    });
    await client.rejectDelegationDraft('s1', 'd/1');
    await client.listDelegations('s1');
    await client.approveDelegationStep('s1', 'del/1', {
      stepId: 'step-1',
      decision: 'approve',
    });
    await client.appendDelegationMessage('s1', 'del/1', {
      message: 'check logs too',
    });
    await client.stopDelegation('s1', 'del/1', { reason: 'done' });

    expect(urls(fetch)).toEqual([
      ['POST', 'http://backend/api/ai-chat/sessions/s1/delegations/draft'],
      ['GET', 'http://backend/api/ai-chat/sessions/s1/delegations/drafts'],
      [
        'POST',
        'http://backend/api/ai-chat/sessions/s1/delegations/drafts/d%2F1/authorize',
      ],
      [
        'POST',
        'http://backend/api/ai-chat/sessions/s1/delegations/drafts/d%2F1/reject',
      ],
      ['GET', 'http://backend/api/ai-chat/sessions/s1/delegations'],
      [
        'POST',
        'http://backend/api/ai-chat/sessions/s1/delegations/del%2F1/approve-step',
      ],
      [
        'POST',
        'http://backend/api/ai-chat/sessions/s1/delegations/del%2F1/messages',
      ],
      [
        'POST',
        'http://backend/api/ai-chat/sessions/s1/delegations/del%2F1/stop',
      ],
    ]);

    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({
      'AI-Chat-IdP-Token': 'idp-tok-1',
    });
    expect(fetch.mock.calls[2][1]?.headers).not.toHaveProperty(
      'AI-Chat-IdP-Token',
    );
    expect(fetch.mock.calls[5][1]?.headers).not.toHaveProperty(
      'AI-Chat-IdP-Token',
    );
  });

  it('lists, starts, and disconnects personal OAuth MCP servers', async () => {
    const server = {
      id: 'corp/mcp',
      prefix: 'corp',
      status: 'disconnected' as const,
    };
    const responses = [
      json({ servers: [server] }),
      json({
        authorizationUrl: 'https://idp.example.com/authorize?state=s1',
      }),
      new Response(null, { status: 204 }),
    ];
    let index = 0;
    const { client, fetch } = setup(() => responses[index++]);

    expect(await client.listMcpServers()).toEqual([server]);
    expect(
      await client.startMcpOAuth('corp/mcp', {
        redirectAfter: '/ai-chat/s1',
      }),
    ).toEqual({
      authorizationUrl: 'https://idp.example.com/authorize?state=s1',
    });
    await client.disconnectMcpOAuth('corp/mcp');

    expect(urls(fetch)).toEqual([
      ['GET', 'http://backend/api/ai-chat/mcp/servers'],
      ['POST', 'http://backend/api/ai-chat/mcp/servers/corp%2Fmcp/oauth/start'],
      ['DELETE', 'http://backend/api/ai-chat/mcp/servers/corp%2Fmcp/oauth'],
    ]);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
      redirectAfter: '/ai-chat/s1',
    });
    expect(fetch.mock.calls[1][1].credentials).toBe('include');
  });

  it('returns an empty list from listMcpServers on 404 and throws on server errors', async () => {
    const missing = setup(new Response('Not Found', { status: 404 }));
    expect(await missing.client.listMcpServers()).toEqual([]);

    const failing = setup(
      json({ error: { name: 'InternalError', message: 'boom' } }, 500),
    );
    await expect(failing.client.listMcpServers()).rejects.toBeInstanceOf(
      ResponseError,
    );
  });

  it('lists, starts (with externalTaskId), and disconnects personal OAuth A2A targets', async () => {
    const target = {
      id: 'corp/deploy',
      status: 'disconnected' as const,
    };
    const responses = [
      json({ targets: [target] }),
      json({
        authorizationUrl: 'https://idp.example.com/authorize?state=a2a-s1',
      }),
      new Response(null, { status: 204 }),
    ];
    let index = 0;
    const { client, fetch } = setup(() => responses[index++]);

    expect(await client.listA2ATargets()).toEqual([target]);
    expect(
      await client.startA2AOAuth('corp/deploy', {
        redirectAfter: '/ai-chat/s1',
        externalTaskId: 'task-42',
      }),
    ).toEqual({
      authorizationUrl: 'https://idp.example.com/authorize?state=a2a-s1',
    });
    await client.disconnectA2AOAuth('corp/deploy');

    expect(urls(fetch)).toEqual([
      ['GET', 'http://backend/api/ai-chat/a2a/targets'],
      [
        'POST',
        'http://backend/api/ai-chat/a2a/targets/corp%2Fdeploy/oauth/start',
      ],
      ['DELETE', 'http://backend/api/ai-chat/a2a/targets/corp%2Fdeploy/oauth'],
    ]);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
      redirectAfter: '/ai-chat/s1',
      externalTaskId: 'task-42',
    });
    expect(fetch.mock.calls[1][1].credentials).toBe('include');

    const missing = setup(new Response('Not Found', { status: 404 }));
    expect(await missing.client.listA2ATargets()).toEqual([]);
  });
});
