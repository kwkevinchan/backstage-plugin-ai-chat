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

import { waitForAbort } from '@kwkevinchan/ai-chat-harness/testing';
import request from 'supertest';
import {
  httpRoutes,
  JANE,
  MALLORY,
  principal,
} from './__testUtils__/httpRoutes';

describe('the HTTP routes', () => {
  const { as, backend, newSession, statusOf } = httpRoutes();

  describe('sessions', () => {
    it('creates, lists, reads, changes and deletes the sessions of the user only', async () => {
      const b = backend([]);
      const created = await as(JANE, request(b.app).post('/sessions')).expect(
        201,
      );
      expect(created.body).toEqual({
        id: expect.any(String),
        ownerRef: 'user:default/jane',
        agentId: 'default',
        enabledToolsets: ['demo'],
        pinned: false,
        autoApproveTasks: false,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
      const id = created.body.id;

      const list = await as(JANE, request(b.app).get('/sessions')).expect(200);
      expect(list.body.items.map((s: any) => s.id)).toEqual([id]);
      const malloryList = await as(
        MALLORY,
        request(b.app).get('/sessions'),
      ).expect(200);
      expect(malloryList.body.items).toEqual([]);

      const detail = await as(
        JANE,
        request(b.app).get(`/sessions/${id}`),
      ).expect(200);
      expect(detail.body).toEqual({
        session: created.body,
        runs: [],
        items: [],
        awaitingDecision: [],
        resumable: false,
        queue: { items: [], paused: false },
      });

      const patched = await as(JANE, request(b.app).patch(`/sessions/${id}`))
        .send({ title: 'Mine', pinned: true, enabledToolsets: [] })
        .expect(200);
      expect(patched.body).toMatchObject({
        title: 'Mine',
        pinned: true,
        enabledToolsets: [],
      });

      await as(MALLORY, request(b.app).delete(`/sessions/${id}`)).expect(404);
      await as(JANE, request(b.app).delete(`/sessions/${id}`)).expect(204);
      await as(JANE, request(b.app).get(`/sessions/${id}`)).expect(404);
    });

    it('answers a session of another user like a session that does not exist', async () => {
      const b = backend([]);
      const id = await newSession(b);
      const other = await as(
        MALLORY,
        request(b.app).get(`/sessions/${id}`),
      ).expect(404);
      const missing = await as(
        MALLORY,
        request(b.app).get('/sessions/nope'),
      ).expect(404);
      expect(other.body.error.name).toBe('NotFoundError');
      expect(other.body.error.message.replace(id, 'X')).toBe(
        missing.body.error.message.replace('nope', 'X'),
      );
      await as(
        MALLORY,
        request(b.app).patch(`/sessions/${id}`).send({ title: 'x' }),
      ).expect(404);
    });

    it('refuses what the toolsets, the agent or the body get wrong with 400', async () => {
      const b = backend([]);
      const id = await newSession(b);
      const post = (body: object) =>
        statusOf(as(JANE, request(b.app).post('/sessions')).send(body));
      expect([
        await post({ enabledToolsets: ['nope'] }),
        await post({ agentId: 'nope' }),
        await post({ title: '' }),
        await statusOf(
          as(JANE, request(b.app).patch(`/sessions/${id}`)).send({
            pinned: 'yes',
          }),
        ),
        await statusOf(
          as(JANE, request(b.app).get(`/sessions/${id}?afterSeq=-1`)),
        ),
      ]).toEqual([400, 400, 400, 400, 400]);
    });

    it('lists the toolsets of the administrator', async () => {
      const b = backend([]);
      const res = await as(JANE, request(b.app).get('/toolsets')).expect(200);
      expect(res.body).toEqual({
        items: [{ id: 'demo', default: true, egress: false }],
      });
    });

    it('lists the tools of a session for its owner only', async () => {
      const b = backend([]);
      const id = await newSession(b);
      const res = await as(
        JANE,
        request(b.app).get(`/sessions/${id}/tools`),
      ).expect(200);
      expect(res.body.items).toContainEqual({
        id: 'demo:write',
        title: 'demo:write',
        description: 'The action demo:write',
        summary: 'demo:write: The action demo:write',
        readOnly: false,
      });
      expect(res.body.items).toContainEqual(
        expect.objectContaining({ id: 'demo:read', readOnly: true }),
      );
      await as(MALLORY, request(b.app).get(`/sessions/${id}/tools`)).expect(
        404,
      );
      await as(JANE, request(b.app).get('/sessions/nope/tools')).expect(404);
    });

    it('does not delete a session while a run has not ended (409)', async () => {
      const b = backend([waitForAbort]);
      const id = await newSession(b);
      const handle = await b.useCases.sendMessage.execute({
        principal: await principal(JANE),
        sessionId: id,
        text: 'go',
      });
      expect(
        await statusOf(as(JANE, request(b.app).delete(`/sessions/${id}`))),
      ).toBe(409);
      await b.supervisor.shutdown(0);
      await handle.done;
    });

    it('lists the sessions in pages of 50 unless limit says less, with a cursor to the next page (6-01)', async () => {
      const b = backend([]);
      const ids: string[] = [];
      for (let i = 0; i < 53; i++) {
        ids.push(
          (await as(JANE, request(b.app).post('/sessions')).expect(201)).body
            .id,
        );
      }
      await as(JANE, request(b.app).patch(`/sessions/${ids[0]}`))
        .send({ pinned: true })
        .expect(200);
      const idsOf = (res: request.Response) =>
        res.body.items.map((s: { id: string }) => s.id);

      const all = await as(JANE, request(b.app).get('/sessions')).expect(200);
      expect(all.body.items).toHaveLength(50);
      expect(all.body.nextCursor).toEqual(expect.any(String));
      const rest = await as(
        JANE,
        request(b.app).get('/sessions').query({ cursor: all.body.nextCursor }),
      ).expect(200);
      expect(rest.body.items).toHaveLength(3);
      expect(rest.body.nextCursor).toBeUndefined();
      expect(new Set([...idsOf(all), ...idsOf(rest)])).toEqual(new Set(ids));
      expect(idsOf(all)[0]).toBe(ids[0]);

      // Pages of 2: every session once, the pinned one first, the cursor
      // of a page is the key to go on from.
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let pages = 0; pages < 40; pages++) {
        const page = await as(
          JANE,
          request(b.app)
            .get('/sessions')
            .query({ limit: 2, ...(cursor && { cursor }) }),
        ).expect(200);
        seen.push(...idsOf(page));
        cursor = page.body.nextCursor;
        if (!cursor) break;
      }
      expect(seen).toEqual([...idsOf(all), ...idsOf(rest)]);

      // The cursor is for the user's own list: another user gets their own.
      const mallory = await as(
        MALLORY,
        request(b.app).get('/sessions').query({ cursor: all.body.nextCursor }),
      ).expect(200);
      expect(mallory.body.items).toEqual([]);
    });

    it('refuses a cursor that is not one of the list, a limit out of range and an afterSeq past the integer (6-01, 8-04)', async () => {
      const b = backend([]);
      const id = await newSession(b);
      const get = (path: string, query: Record<string, string>) =>
        statusOf(as(JANE, request(b.app).get(path).query(query)));
      expect([
        await get('/sessions', { cursor: 'nope' }),
        await get('/sessions', { limit: '0' }),
        await get('/sessions', { limit: '201' }),
        await get('/expired-sessions', { cursor: 'nope' }),
        await get(`/sessions/${id}`, { afterSeq: '2147483648' }),
        await get(`/sessions/${id}/stream`, { afterSeq: '99999999999' }),
      ]).toEqual([400, 400, 400, 400, 400, 400]);
      expect(await get(`/sessions/${id}`, { afterSeq: '2147483647' })).toBe(
        200,
      );
    });

    it('searches titles, lists a pin before a newer session, and hides archived ones', async () => {
      const b = backend([]);
      const alpha = await as(JANE, request(b.app).post('/sessions'))
        .send({ title: 'Alpha build' })
        .expect(201);
      const beta = await as(JANE, request(b.app).post('/sessions'))
        .send({ title: 'Beta notes' })
        .expect(201);
      await as(JANE, request(b.app).patch(`/sessions/${alpha.body.id}`))
        .send({ pinned: true })
        .expect(200);
      await as(JANE, request(b.app).patch(`/sessions/${beta.body.id}`))
        .send({ title: 'Beta notes revised' })
        .expect(200);

      const listed = await as(JANE, request(b.app).get('/sessions')).expect(
        200,
      );
      expect(listed.body.items.map((s: { id: string }) => s.id)).toEqual([
        alpha.body.id,
        beta.body.id,
      ]);

      const found = await as(
        JANE,
        request(b.app).get('/sessions').query({ q: 'ALPHA' }),
      ).expect(200);
      expect(found.body.items.map((s: { id: string }) => s.id)).toEqual([
        alpha.body.id,
      ]);
      const blank = await as(
        JANE,
        request(b.app).get('/sessions').query({ q: '  ' }),
      ).expect(200);
      expect(blank.body.items).toHaveLength(2);
      expect(
        await statusOf(
          as(
            JANE,
            request(b.app)
              .get('/sessions')
              .query({ q: 'a'.repeat(201) }),
          ),
        ),
      ).toBe(400);

      await as(JANE, request(b.app).patch(`/sessions/${beta.body.id}`))
        .send({ archived: true })
        .expect(200);
      const hidden = await as(JANE, request(b.app).get('/sessions')).expect(
        200,
      );
      expect(hidden.body.items.map((s: { id: string }) => s.id)).toEqual([
        alpha.body.id,
      ]);
      const archived = await as(
        JANE,
        request(b.app).get('/sessions').query({ includeArchived: 'true' }),
      ).expect(200);
      expect(archived.body.items.map((s: { id: string }) => s.id)).toEqual([
        alpha.body.id,
        beta.body.id,
      ]);
      await as(JANE, request(b.app).patch(`/sessions/${beta.body.id}`))
        .send({ archived: false })
        .expect(200);
      const restored = await as(JANE, request(b.app).get('/sessions')).expect(
        200,
      );
      expect(restored.body.items.map((s: { id: string }) => s.id)).toContain(
        beta.body.id,
      );
    });
  });
});
