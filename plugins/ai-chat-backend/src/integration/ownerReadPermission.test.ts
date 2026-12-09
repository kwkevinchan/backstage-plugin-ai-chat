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

import { MiddlewareFactory } from '@backstage/backend-defaults/rootHttpRouter';
import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import { callTool, say } from '@kwkevinchan/ai-chat-harness/testing';
import type { ModelChunk } from '@kwkevinchan/ai-chat-harness';
import express from 'express';
import request from 'supertest';
import { createRouter } from '../adapters/http';
import { OwnerOrShareAccessControl } from '../application/OwnerOrShareAccessControl';
import { StartNextQueued } from '../application/usecases/StartNextQueued';
import { IMAGES } from '../__testUtils__/images';
import { NotSessionOwner, type Principal } from '../domain';
import { createWorld, testInputConfig, until } from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;
type Backend = ReturnType<World['backend']> & { app: express.Express };

/**
 * Verifies that every owner-only route and use case checks `ai-chat.session.read`
 * after ownership: when the permission policy denies read (or fails a conditional
 * rule), the owner receives 404 and no write side effect occurs.
 */
describe('owner-only routes enforce ai-chat.session.read', () => {
  let world: World;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    await world.cleanup();
  });

  function as(user: string, req: request.Test): request.Test {
    return req.set('x-user', user);
  }

  async function start(
    turns: ModelChunk[][],
    options: {
      denyRef: { current: boolean };
    },
  ): Promise<Backend> {
    const base = new OwnerOrShareAccessControl();
    world = await createWorld({
      access: {
        canReadSession: async input =>
          !options.denyRef.current && base.canReadSession(input),
        canCancelRun: input => base.canCancelRun(input),
        usableToolsets: input => base.usableToolsets(input),
      },
      images: { enabled: true },
    });
    const backend = world.backend(turns);
    open.push(backend.supervisor);
    const app = express();
    app.use(
      createRouter({
        useCases: backend.useCases,
        principal: async (req): Promise<Principal> => {
          const name = String(req.header('x-user') ?? 'jane');
          const userRef = `user:default/${name}`;
          return {
            userRef,
            ownershipRefs: [userRef],
            credentials: mockCredentials.user(userRef),
          };
        },
        inputConfig: testInputConfig,
        logger: backend.logger,
      }),
    );
    app.use(
      MiddlewareFactory.create({
        logger: mockServices.rootLogger(),
        config: mockServices.rootConfig(),
      }).error(),
    );
    return { ...backend, app };
  }

  async function newSession(b: Backend): Promise<string> {
    const res = await as('jane', request(b.app).post('/sessions'))
      .send({})
      .expect(201);
    return res.body.id as string;
  }

  async function uploadImage(b: Backend, sessionId: string): Promise<string> {
    const res = await as(
      'jane',
      request(b.app)
        .post(`/sessions/${sessionId}/attachments`)
        .query({ name: 'shot' })
        .set('Content-Type', 'image/png'),
    )
      .send(IMAGES['image/png'])
      .expect(201);
    return res.body.id as string;
  }

  it('returns 404 with zero writes on SendMessage, UpdateSession, DeleteSession, ListSessionTools, ShareService, UploadAttachment, and DeleteAttachment when read is denied', async () => {
    const denyRef = { current: false };
    const b = await start([[say('hello')]], { denyRef });
    const id = await newSession(b);

    // Prepare existing share and pending attachment while read is allowed.
    const existingShare = (
      await as('jane', request(b.app).post(`/sessions/${id}/shares`))
        .send({ subjectRef: 'user:default/bob', mode: 'snapshot' })
        .expect(201)
    ).body.id as string;
    const existingAttachment = await uploadImage(b, id);

    // Deny ai-chat.session.read for the owner.
    denyRef.current = true;

    // SendMessage: POST /sessions/:id/runs -> 404, no run created.
    await as('jane', request(b.app).post(`/sessions/${id}/runs`))
      .send({ text: 'blocked message' })
      .expect(404);
    expect(await world.knex('runs').where({ session_id: id })).toHaveLength(0);
    expect(await world.items.read(id)).toHaveLength(0);

    // UpdateSession: PATCH /sessions/:id -> 404, session unchanged.
    await as('jane', request(b.app).patch(`/sessions/${id}`))
      .send({ title: 'Should not update', pinned: true, archived: true })
      .expect(404);
    const afterUpdate = await world.sessions.get(id);
    expect(afterUpdate.title).toBeUndefined();
    expect(afterUpdate.pinned).toBe(false);
    expect(afterUpdate.archivedAt).toBeUndefined();

    // DeleteSession: DELETE /sessions/:id -> 404, session still exists.
    await as('jane', request(b.app).delete(`/sessions/${id}`)).expect(404);
    expect((await world.sessions.get(id)).id).toBe(id);

    // ListSessionTools: GET /sessions/:id/tools -> 404.
    await as('jane', request(b.app).get(`/sessions/${id}/tools`)).expect(404);

    // ShareService: list, share, update, revoke -> 404, share untouched.
    await as('jane', request(b.app).get(`/sessions/${id}/shares`)).expect(404);
    await as('jane', request(b.app).post(`/sessions/${id}/shares`))
      .send({ subjectRef: 'user:default/cara', mode: 'snapshot' })
      .expect(404);
    await as(
      'jane',
      request(b.app).patch(`/sessions/${id}/shares/${existingShare}`),
    )
      .send({ includeToolOutputs: true })
      .expect(404);
    await as(
      'jane',
      request(b.app).delete(`/sessions/${id}/shares/${existingShare}`),
    ).expect(404);
    const shareRows = await world.knex('shares').where({
      session_id: id,
    });
    expect(shareRows).toHaveLength(1);
    expect(shareRows[0].id).toBe(existingShare);
    expect(shareRows[0].revoked_at).toBeNull();
    expect(Boolean(shareRows[0].include_tool_outputs)).toBe(false);

    // UploadAttachment: POST /sessions/:id/attachments -> 404, no new attachment stored.
    await as(
      'jane',
      request(b.app)
        .post(`/sessions/${id}/attachments`)
        .query({ name: 'blocked' })
        .set('Content-Type', 'image/png'),
    )
      .send(IMAGES['image/png'])
      .expect(404);
    const attachmentRowsBeforeDelete = await world.knex('attachments').where({
      session_id: id,
    });
    expect(attachmentRowsBeforeDelete).toHaveLength(1);

    // DeleteAttachment: DELETE /sessions/:id/attachments/:attachmentId -> 404, pending attachment intact.
    await as(
      'jane',
      request(b.app).delete(
        `/sessions/${id}/attachments/${existingAttachment}`,
      ),
    ).expect(404);
    const attachmentRowsAfterDelete = await world.knex('attachments').where({
      session_id: id,
    });
    expect(attachmentRowsAfterDelete).toHaveLength(1);
    expect(attachmentRowsAfterDelete[0].id).toBe(existingAttachment);
  });

  it('returns 404 with zero writes on DecideApproval and ResumeRun when read is denied', async () => {
    const denyRef = { current: false };
    const b = await start(
      [[callTool('c-write', 'demo:write', { name: 'svc' })], [say('done')]],
      { denyRef },
    );
    const id = await newSession(b);

    // Run until waiting_approval while read is allowed.
    await as('jane', request(b.app).post(`/sessions/${id}/runs`))
      .send({ text: 'do write' })
      .expect(200);
    await until(
      async () => (await b.runs.findActive(id))?.status === 'waiting_approval',
    );
    const itemsBefore = await world.items.read(id);

    // Deny ai-chat.session.read for the owner.
    denyRef.current = true;

    // DecideApproval: POST /sessions/:id/tool-calls/:callId/decision -> 404, no approval recorded.
    await as(
      'jane',
      request(b.app).post(`/sessions/${id}/tool-calls/c-write/decision`),
    )
      .send({ approved: true })
      .expect(404);
    expect(await world.items.read(id)).toHaveLength(itemsBefore.length);
    expect((await b.runs.findActive(id))?.status).toBe('waiting_approval');

    // ResumeRun: POST /sessions/:id/resume -> 404, run still waiting.
    await as('jane', request(b.app).post(`/sessions/${id}/resume`))
      .send({})
      .expect(404);
    expect((await b.runs.findActive(id))?.status).toBe('waiting_approval');
  });

  it('returns 404 with zero writes on InsertMessage, QueueService (all 6 write routes), and StartNextQueued when read is denied', async () => {
    const denyRef = { current: false };
    const b = await start(
      [[callTool('c-read', 'demo:read', { name: 'a' })], [say('finished')]],
      { denyRef },
    );

    let releaseTool!: () => void;
    let toolStarted!: () => void;
    const toolGate = new Promise<void>(resolve => {
      releaseTool = resolve;
    });
    const waitToolStarted = new Promise<void>(resolve => {
      toolStarted = resolve;
    });
    const originalInvoke = world.actions.invoke;
    world.actions.invoke = async options => {
      if (options.id === 'demo:read') {
        toolStarted();
        await toolGate;
      }
      return originalInvoke(options);
    };

    const id = await newSession(b);

    // Start a run that pauses inside demo:read so we can test InsertMessage and QueueService.
    const runPromise = as('jane', request(b.app).post(`/sessions/${id}/runs`))
      .send({ text: 'start slow run' })
      .then(res => res);
    await waitToolStarted;
    const activeRun = (await b.runs.findActive(id))!;
    expect(activeRun.status).toBe('running');

    // Queue two messages while read is allowed.
    const q1 = (
      await as('jane', request(b.app).post(`/sessions/${id}/queue`))
        .send({ text: 'first queued' })
        .expect(201)
    ).body.id as string;
    const q2 = (
      await as('jane', request(b.app).post(`/sessions/${id}/queue`))
        .send({ text: 'second queued' })
        .expect(201)
    ).body.id as string;
    const itemsBeforeDeny = await world.items.read(id);

    // Deny ai-chat.session.read for the owner.
    denyRef.current = true;

    // InsertMessage: POST /sessions/:id/runs/:runId/messages -> 404, no item appended.
    await as(
      'jane',
      request(b.app).post(`/sessions/${id}/runs/${activeRun.id}/messages`),
    )
      .send({ text: 'blocked insert' })
      .expect(404);
    expect(await world.items.read(id)).toHaveLength(itemsBeforeDeny.length);

    // QueueService.queue: POST /sessions/:id/queue -> 404, queue unchanged.
    await as('jane', request(b.app).post(`/sessions/${id}/queue`))
      .send({ text: 'third blocked' })
      .expect(404);
    expect((await world.queue.list(id)).map(m => m.id)).toEqual([q1, q2]);

    // QueueService.update: PATCH /sessions/:id/queue/:queuedId -> 404, text unchanged.
    await as('jane', request(b.app).patch(`/sessions/${id}/queue/${q1}`))
      .send({ text: 'edited blocked' })
      .expect(404);
    expect((await world.queue.list(id))[0].text).toBe('first queued');

    // QueueService.reorder: PUT /sessions/:id/queue/order -> 404, order unchanged.
    await as('jane', request(b.app).put(`/sessions/${id}/queue/order`))
      .send({ ids: [q2, q1] })
      .expect(404);
    expect((await world.queue.list(id)).map(m => m.id)).toEqual([q1, q2]);

    // QueueService.insert: POST /sessions/:id/queue/:queuedId/insert -> 404, still queued.
    await as('jane', request(b.app).post(`/sessions/${id}/queue/${q1}/insert`))
      .send({ runId: activeRun.id })
      .expect(404);
    expect((await world.queue.list(id)).map(m => m.id)).toEqual([q1, q2]);

    // QueueService.remove: DELETE /sessions/:id/queue/:queuedId -> 404, still queued.
    await as(
      'jane',
      request(b.app).delete(`/sessions/${id}/queue/${q1}`),
    ).expect(404);
    expect((await world.queue.list(id)).map(m => m.id)).toEqual([q1, q2]);

    // Finish the active run; because read is denied, afterRun's StartNextQueued
    // must NOT start the queued messages either.
    releaseTool();
    await runPromise;
    await until(async () => (await b.runs.findActive(id)) === undefined);

    // QueueService.resume: POST /sessions/:id/queue/resume -> 404, queue stays untouched.
    await as('jane', request(b.app).post(`/sessions/${id}/queue/resume`))
      .send({})
      .expect(404);
    expect((await world.queue.list(id)).map(m => m.id)).toEqual([q1, q2]);
    expect(await world.knex('runs').where({ session_id: id })).toHaveLength(1);

    // StartNextQueued directly: throws NotSessionOwner and does not pop queue.
    const startNext = new StartNextQueued({
      sessions: world.sessions,
      access: { canReadSession: async () => false },
      runs: b.runs,
      queue: world.queue,
      supervisor: b.supervisor,
      agents: {} as never,
      models: {} as never,
      audit: world.audit,
      clock: world.clock,
      settings: {} as never,
    });
    await expect(
      startNext.execute({
        principal: {
          userRef: 'user:default/jane',
          ownershipRefs: ['user:default/jane'],
          credentials: mockCredentials.user('user:default/jane'),
        },
        sessionId: id,
      }),
    ).rejects.toBeInstanceOf(NotSessionOwner);
    expect((await world.queue.list(id)).map(m => m.id)).toEqual([q1, q2]);
    expect(await world.knex('runs').where({ session_id: id })).toHaveLength(1);
  });
});
