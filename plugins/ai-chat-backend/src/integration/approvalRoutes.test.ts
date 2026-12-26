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

import { callTool, say } from '@kwkevinchan/ai-chat-harness/testing';
import request from 'supertest';
import {
  parseSse,
  readMessage,
} from '../adapters/http/__testUtils__/uiMessageStream';
import {
  httpRoutes,
  JANE,
  MALLORY,
  type World,
  write,
} from './__testUtils__/httpRoutes';

describe('the HTTP routes', () => {
  let world: World;
  const { as, backend, newSession, send, statusOf, waiting } = httpRoutes(
    created => {
      world = created;
    },
  );

  describe('POST /sessions/:id/tool-calls/:callId/decision', () => {
    it("continues the message after the last approval: the decision comes first, the tool runs once with the user's credentials", async () => {
      const b = backend([[say('Changing.'), write()], [say('Done.')]]);
      const id = await newSession(b);
      const first = await waiting(b, id);
      const callId = first.callIds[0];

      const res = await as(
        JANE,
        request(b.app).post(`/sessions/${id}/tool-calls/${callId}/decision`),
      )
        .send({ approved: true })
        .expect(200);
      expect(res.headers['content-type']).toMatch(/^text\/event-stream/);
      const chunks = await parseSse(res.text);
      expect(chunks.map(c => c.type).slice(0, 3)).toEqual([
        'start',
        'tool-approval-response',
        'data-run',
      ]);
      expect(chunks[0]).toMatchObject({ messageId: first.message.id });
      expect(chunks[1]).toMatchObject({
        approvalId: callId,
        approved: true,
      });
      const message = await readMessage(chunks, first.message);
      expect(message.id).toBe(first.message.id);
      expect(
        message.parts.find(p => p.type === 'tool-demo:write'),
      ).toMatchObject({
        state: 'output-available',
        approval: { id: callId, approved: true },
        output: { changed: true },
      });
      expect(message.parts[message.parts.length - 1]).toMatchObject({
        type: 'text',
        text: 'Done.',
      });
      expect(world.actions.count('demo:write')).toBe(1);
      expect(world.actions.invocations[0].credentials).toMatchObject({
        principal: { userEntityRef: 'user:default/jane' },
      });
      expect(chunks[chunks.length - 1]).toMatchObject({
        type: 'finish',
        finishReason: 'stop',
      });
    });

    it('does not run the tool after a denial, and shows it as denied', async () => {
      const b = backend([[write()], [say('Understood.')]]);
      const id = await newSession(b);
      const first = await waiting(b, id);
      const res = await as(
        JANE,
        request(b.app).post(
          `/sessions/${id}/tool-calls/${first.callIds[0]}/decision`,
        ),
      )
        .send({ approved: false })
        .expect(200);
      const message = await readMessage(
        await parseSse(res.text),
        first.message,
      );
      expect(
        message.parts.find(p => p.type === 'tool-demo:write'),
      ).toMatchObject({
        state: 'output-denied',
        approval: { approved: false },
      });
      expect(world.actions.count('demo:write')).toBe(0);
    });

    it('stores a decision at once and answers JSON while other calls wait; the last one carries the run on (P-04)', async () => {
      const b = backend([
        [write('a'), callTool('m2', 'demo:write2', { name: 'b' })],
        [say('Both done.')],
      ]);
      const id = await newSession(b);
      const first = await waiting(b, id);
      expect(first.callIds).toHaveLength(2);
      const decide = (callId: string, approved: boolean) =>
        as(
          JANE,
          request(b.app).post(`/sessions/${id}/tool-calls/${callId}/decision`),
        ).send({ approved });

      const partial = await decide(first.callIds[0], true).expect(200);
      expect(partial.headers['content-type']).toMatch(/json/);
      expect(partial.body).toEqual({ approved: true });
      expect(world.actions.invocations).toEqual([]);

      const detail = await as(
        JANE,
        request(b.app).get(`/sessions/${id}`),
      ).expect(200);
      expect(detail.body.awaitingDecision).toEqual([first.callIds[1]]);
      expect(detail.body.resumable).toBe(false);

      const last = await decide(first.callIds[1], true).expect(200);
      const chunks = await parseSse(last.text);
      const message = await readMessage(chunks, first.message);
      expect(message.parts.filter(p => p.type.startsWith('tool-demo'))).toEqual(
        [
          expect.objectContaining({ state: 'output-available' }),
          expect.objectContaining({ state: 'output-available' }),
        ],
      );
      expect(world.actions.count('demo:write')).toBe(1);
      expect(world.actions.count('demo:write2')).toBe(1);
    });

    it('keeps the first decision of a call: a later one gets the first answer as JSON and runs nothing more (T-07)', async () => {
      const b = backend([[write()], [say('Done.')]]);
      const id = await newSession(b);
      const first = await waiting(b, id);
      const url = `/sessions/${id}/tool-calls/${first.callIds[0]}/decision`;
      await as(JANE, request(b.app).post(url))
        .send({ approved: true })
        .expect(200);
      const again = await as(JANE, request(b.app).post(url))
        .send({ approved: false })
        .expect(200);
      expect(again.body).toEqual({ approved: true });
      expect(world.actions.count('demo:write')).toBe(1);
    });

    it('answers 404 for another user, a call that does not exist; 409 for a call that does not wait; 400 for a bad body', async () => {
      const b = backend([[say('Hello')], [write()]]);
      const id = await newSession(b);
      await send(b, id).expect(200);
      const readOnlyCase = await waiting(b, id);
      const url = (callId: string) =>
        `/sessions/${id}/tool-calls/${callId}/decision`;

      await as(MALLORY, request(b.app).post(url(readOnlyCase.callIds[0])))
        .send({ approved: true })
        .expect(404);
      expect(world.actions.invocations).toEqual([]);
      expect(
        (await world.items.read(id)).filter(i => i.kind === 'approval'),
      ).toEqual([]);
      await as(JANE, request(b.app).post(url('nope')))
        .send({ approved: true })
        .expect(404);
      await as(JANE, request(b.app).post(url(readOnlyCase.callIds[0])))
        .send({ approved: 'yes' })
        .expect(400);
      await as(JANE, request(b.app).post(url(readOnlyCase.callIds[0]))).expect(
        400,
      );
    });

    it('answers 409 when the run does not wait for an approval', async () => {
      const b = backend([[write()], [write('later')]]);
      const id = await newSession(b);
      const first = await waiting(b, id);
      // The run ends without a decision: the user stops it.
      const detail = await as(JANE, request(b.app).get(`/sessions/${id}`));
      await as(
        JANE,
        request(b.app).post(
          `/sessions/${id}/runs/${detail.body.run.id}/cancel`,
        ),
      ).expect(202);
      const res = await as(
        JANE,
        request(b.app).post(
          `/sessions/${id}/tool-calls/${first.callIds[0]}/decision`,
        ),
      )
        .send({ approved: true })
        .expect(409);
      expect(res.headers['content-type']).toMatch(/json/);
      expect(world.actions.count('demo:write')).toBe(0);
    });

    it('answers 503 when the backend shuts down, and the decision stays stored', async () => {
      const b = backend([[write()]]);
      const id = await newSession(b);
      const first = await waiting(b, id);
      await b.supervisor.shutdown(0);
      await as(
        JANE,
        request(b.app).post(
          `/sessions/${id}/tool-calls/${first.callIds[0]}/decision`,
        ),
      )
        .send({ approved: true })
        .expect(503)
        .expect('Retry-After', '1');
      const detail = await world.items.read(id);
      expect(detail.filter(i => i.kind === 'approval')).toHaveLength(1);
      expect(world.actions.count('demo:write')).toBe(0);
    });
  });

  describe('POST /sessions/:id/resume', () => {
    async function decidedButNotResumed(b: ReturnType<typeof backend>) {
      const id = await newSession(b);
      const first = await waiting(b, id);
      const run = await world.knex('runs').first();
      // The request that stored the last decision died before it started the loop.
      await world.items.append(
        id,
        [
          {
            kind: 'approval',
            callId: first.callIds[0],
            decision: 'allow',
            decidedBy: 'user:default/jane',
          },
        ],
        { runId: run.id, leaseOwner: '' },
      );
      return { id, first };
    }

    it('answers 204 when there is nothing to carry on', async () => {
      const b = backend([[say('Hello')]]);
      const id = await newSession(b);
      const resume = () =>
        statusOf(as(JANE, request(b.app).post(`/sessions/${id}/resume`)));
      expect(await resume()).toBe(204);
      await send(b, id).expect(200);
      expect(await resume()).toBe(204);
    });

    it('answers 204 while a call still waits for a decision', async () => {
      const b = backend([[write()]]);
      const id = await newSession(b);
      await waiting(b, id);
      const res = await as(JANE, request(b.app).post(`/sessions/${id}/resume`));
      expect(res.status).toBe(204);
      expect(res.text).toBe('');
    });

    it('carries on a run whose last decision was stored but whose loop did not start, once', async () => {
      const b = backend([[say('Changing.'), write()], [say('Done.')]]);
      const { id, first } = await decidedButNotResumed(b);
      const detail = await as(JANE, request(b.app).get(`/sessions/${id}`));
      expect(detail.body).toMatchObject({
        resumable: true,
        awaitingDecision: [],
        run: { status: 'waiting_approval' },
      });

      const res = await as(JANE, request(b.app).post(`/sessions/${id}/resume`))
        .send({})
        .expect(200);
      const chunks = await parseSse(res.text);
      expect(chunks[0]).toMatchObject({
        type: 'start',
        messageId: first.message.id,
      });
      const message = await readMessage(chunks, first.message);
      expect(
        message.parts.find(p => p.type === 'tool-demo:write'),
      ).toMatchObject({ state: 'output-available' });
      expect(world.actions.count('demo:write')).toBe(1);
      await as(JANE, request(b.app).post(`/sessions/${id}/resume`)).expect(204);
      expect(world.actions.count('demo:write')).toBe(1);
    });

    it('answers 404 for another user, and starts nothing', async () => {
      const b = backend([[write()], [say('Done.')]]);
      const { id } = await decidedButNotResumed(b);
      await as(MALLORY, request(b.app).post(`/sessions/${id}/resume`)).expect(
        404,
      );
      expect(world.actions.invocations).toEqual([]);
    });

    it('answers 503 when the backend shuts down, and the run waits for another backend', async () => {
      const b = backend([[write()]]);
      const { id } = await decidedButNotResumed(b);
      await b.supervisor.shutdown(0);
      await as(JANE, request(b.app).post(`/sessions/${id}/resume`))
        .expect(503)
        .expect('Retry-After', '1');
      const detail = await as(JANE, request(b.app).get(`/sessions/${id}`));
      expect(detail.body.run.status).toBe('waiting_approval');
      expect(detail.body.resumable).toBe(true);
    });
  });
});
