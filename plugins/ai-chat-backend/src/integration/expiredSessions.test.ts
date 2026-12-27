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
import { say } from '@kwkevinchan/ai-chat-harness/testing';
import express from 'express';
import request from 'supertest';
import { createRouter } from '../adapters/http';
import { OwnerOrShareAccessControl } from './__testUtils__/OwnerOrShareAccessControl';
import type { AccessControl } from '../application/ports';
import { S3ExpiredSessionStore } from '../adapters/objectStorage';
import { FakeS3 } from '../adapters/objectStorage/__testUtils__';
import { IMAGES } from '../__testUtils__/images';
import type { Principal } from '../domain';
import { createWorld, testInputConfig } from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;

/**
 * Expired sessions (SE-07): the retention writes a session to the object
 * store before it deletes it, and only its owner reads it back through the
 * routes, on a real database behind the error handler of Backstage. The user
 * of a request is the `x-user` header.
 */
describe('expired sessions', () => {
  let world: World;
  let s3: FakeS3;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    await world.cleanup();
  });

  function principalOf(name: string): Principal {
    const userRef = `user:default/${name}`;
    return {
      userRef,
      ownershipRefs: [userRef],
      credentials: mockCredentials.user(userRef),
    };
  }

  async function start(
    script: Parameters<World['backend']>[0],
    options: { keep?: boolean; access?: AccessControl } = {},
  ) {
    s3 = new FakeS3('sessions');
    world = await createWorld({
      ...(options.access && { access: options.access }),
      ...(options.keep !== false && {
        expiredStore: new S3ExpiredSessionStore(s3, {
          bucket: 'sessions',
          prefix: 'expired/',
        }),
      }),
    });
    const b = world.backend(script);
    open.push(b.supervisor);
    const app = express()
      .use(
        createRouter({
          principal: async req => principalOf(req.header('x-user') ?? ''),
          useCases: b.useCases,
          inputConfig: testInputConfig,
          logger: b.logger,
        }),
      )
      .use(
        MiddlewareFactory.create({
          config: mockServices.rootConfig(),
          logger: mockServices.rootLogger(),
        }).error(),
      );
    return { ...b, app };
  }

  type Backend = Awaited<ReturnType<typeof start>>;
  const as = (user: string, test: request.Test) => test.set('x-user', user);

  /** A session of jane with one exchange and an image, shared with bob. */
  async function sessionOfJane(b: Backend) {
    const id = (await as('jane', request(b.app).post('/sessions')).expect(201))
      .body.id as string;
    // Set a title before the first run so async auto-naming does not race with
    // reading `before` or expiring the session.
    await as('jane', request(b.app).patch(`/sessions/${id}`))
      .send({ title: 'Morning check' })
      .expect(200);
    const image = await as(
      'jane',
      request(b.app)
        .post(`/sessions/${id}/attachments`)
        .query({ name: 'shot' })
        .set('Content-Type', 'image/png'),
    )
      .send(IMAGES['image/png'])
      .expect(201);
    await as('jane', request(b.app).post(`/sessions/${id}/runs`))
      .send({ text: 'What is up?', attachmentIds: [image.body.id] })
      .expect(200);
    await as('jane', request(b.app).post(`/sessions/${id}/shares`))
      .send({ subjectRef: 'user:default/bob' })
      .expect(201);
    return id;
  }

  async function expire(b: Backend, id: string) {
    await world
      .knex('sessions')
      .where({ id })
      .update({ updated_at: '2020-01-01T00:00:00.000Z' });
    return b.useCases.purgeExpiredSessions.execute();
  }

  it('keeps the session in the store, then deletes it, and the owner reads it back as it was', async () => {
    const b = await start([[say('All quiet.')]]);
    const id = await sessionOfJane(b);
    const before = (
      await as('jane', request(b.app).get(`/sessions/${id}`)).expect(200)
    ).body;

    expect(await expire(b, id)).toBe(1);
    await as('jane', request(b.app).get(`/sessions/${id}`)).expect(404);
    expect([...s3.objects.keys()]).toEqual([`expired/${id}.json`]);
    expect(
      world.audit.events.filter(e => e.eventId === 'session-expire'),
    ).toEqual([
      {
        eventId: 'session-expire',
        actorRef: 'user:default/jane',
        sessionId: id,
        runs: 1,
        items: before.items.length,
        queuedMessages: 0,
        outcome: 'success',
      },
    ]);

    const list = await as(
      'jane',
      request(b.app).get('/expired-sessions'),
    ).expect(200);
    expect(list.body).toEqual({
      enabled: true,
      items: [
        {
          id,
          agentId: 'default',
          title: before.session.title,
          createdAt: before.session.createdAt,
          updatedAt: '2020-01-01T00:00:00.000Z',
          expiredAt: world.clock.now().toISOString(),
        },
      ],
    });

    const read = await as(
      'jane',
      request(b.app).get(`/expired-sessions/${id}`),
    ).expect(200);
    expect(read.body).toEqual({
      session: { ...before.session, updatedAt: '2020-01-01T00:00:00.000Z' },
      expiredAt: world.clock.now().toISOString(),
      runs: before.runs,
      items: before.items,
      queue: [],
    });
    const user = read.body.items.find(
      (item: { kind: string }) => item.kind === 'user_message',
    );
    expect(user.attachments).toEqual([
      expect.objectContaining({ mediaType: 'image/png' }),
    ]);
    // The bytes of the image are not kept.
    await as(
      'jane',
      request(b.app).get(
        `/sessions/${id}/attachments/${user.attachments[0].id}`,
      ),
    ).expect(404);
  });

  it('lists the expired sessions in pages with a cursor, every one once (6-01)', async () => {
    const b = await start([]);
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      ids.push(
        (await as('jane', request(b.app).post('/sessions')).expect(201)).body
          .id,
      );
    }
    await world
      .knex('sessions')
      .update({ updated_at: '2020-01-01T00:00:00.000Z' });
    expect(await b.useCases.purgeExpiredSessions.execute()).toBe(5);

    const seen: string[] = [];
    let cursor: string | undefined;
    for (let pages = 0; pages < 10; pages++) {
      const page = await as(
        'jane',
        request(b.app)
          .get('/expired-sessions')
          .query({ limit: 2, ...(cursor && { cursor }) }),
      ).expect(200);
      expect(page.body.enabled).toBe(true);
      seen.push(...page.body.items.map((e: { id: string }) => e.id));
      cursor = page.body.nextCursor;
      if (!cursor) break;
    }
    expect([...seen].sort()).toEqual([...ids].sort());
    expect(new Set(seen).size).toBe(5);
    // Without a limit all five come, in one page, with no cursor.
    const whole = await as(
      'jane',
      request(b.app).get('/expired-sessions'),
    ).expect(200);
    expect(whole.body.items.map((e: { id: string }) => e.id)).toEqual(seen);
    expect(whole.body.nextCursor).toBeUndefined();
  });

  it('answers 404 to everyone but the owner, also to a sharee of the session (SE-07)', async () => {
    const b = await start([[say('All quiet.')]]);
    const id = await sessionOfJane(b);
    // Before it expires, bob reads it through the share.
    await as('bob', request(b.app).get(`/sessions/${id}`)).expect(200);
    await expire(b, id);

    for (const user of ['bob', 'mallory']) {
      const list = await as(
        user,
        request(b.app).get('/expired-sessions'),
      ).expect(200);
      expect(list.body).toEqual({ enabled: true, items: [] });
      const read = await as(
        user,
        request(b.app).get(`/expired-sessions/${id}`),
      ).expect(404);
      expect(read.body.error.name).toBe('ExpiredSessionNotFound');
      await as(user, request(b.app).post(`/expired-sessions/${id}/fork`))
        .send({})
        .expect(404);
    }
    const missing = await as(
      'jane',
      request(b.app).get('/expired-sessions/none'),
    ).expect(404);
    // Another user's expired session reads like one that does not exist.
    expect(missing.body.error.name).toBe('ExpiredSessionNotFound');
    expect(world.audit.ids()).not.toContain('session-fork');
  });

  it('copies an expired session into a new session of the owner, without the images', async () => {
    const b = await start([[say('All quiet.')], [say('Still quiet.')]]);
    const id = await sessionOfJane(b);
    await expire(b, id);

    const forked = await as(
      'jane',
      request(b.app).post(`/expired-sessions/${id}/fork`),
    )
      .send({})
      .expect(201);
    expect(forked.body).toMatchObject({
      ownerRef: 'user:default/jane',
      agentId: 'default',
    });
    expect(forked.body.id).not.toBe(id);
    const copy = (
      await as('jane', request(b.app).get(`/sessions/${forked.body.id}`))
    ).body;
    expect(
      copy.items.map((item: { kind: string; text?: string }) => [
        item.kind,
        item.text,
      ]),
    ).toEqual([
      ['user_message', 'What is up?'],
      ['agent_message', 'All quiet.'],
    ]);
    expect(copy.items[0].attachments).toBeUndefined();
    expect(world.audit.events).toContainEqual(
      expect.objectContaining({
        eventId: 'session-fork',
        actorRef: 'user:default/jane',
        sourceSessionId: id,
        sessionId: forked.body.id,
        copiedItems: 2,
        copiedAttachments: 0,
        outcome: 'success',
      }),
    );
    // The conversation goes on in the copy.
    await as('jane', request(b.app).post(`/sessions/${forked.body.id}/runs`))
      .send({ text: 'And now?' })
      .expect(200);
    // The expired session stays as it was.
    await as('jane', request(b.app).get(`/expired-sessions/${id}`)).expect(200);
  });

  it('does not delete a session that the store did not take, and deletes it once the store takes it', async () => {
    const b = await start([[say('All quiet.')]]);
    const id = await sessionOfJane(b);
    s3.fail.add('PutObjectCommand');

    expect(await expire(b, id)).toBe(0);
    await as('jane', request(b.app).get(`/sessions/${id}`)).expect(200);
    expect(
      (await as('jane', request(b.app).get('/expired-sessions'))).body.items,
    ).toEqual([]);
    expect(
      world.audit.events.filter(e => e.eventId === 'session-expire'),
    ).toMatchObject([{ sessionId: id, outcome: 'fail' }]);

    s3.fail.clear();
    expect(await b.useCases.purgeExpiredSessions.execute()).toBe(1);
    await as('jane', request(b.app).get(`/sessions/${id}`)).expect(404);
    await as('jane', request(b.app).get(`/expired-sessions/${id}`)).expect(200);
  });

  it('answers 404 when the object is gone from the store', async () => {
    const b = await start([[say('All quiet.')]]);
    const id = await sessionOfJane(b);
    await expire(b, id);
    s3.objects.clear();
    const res = await as(
      'jane',
      request(b.app).get(`/expired-sessions/${id}`),
    ).expect(404);
    expect(res.body.error.name).toBe('ExpiredSessionNotFound');
  });

  it('keeps nothing and lists nothing without a store, and deletes as before', async () => {
    const b = await start([[say('All quiet.')]], { keep: false });
    const id = await sessionOfJane(b);

    expect(await expire(b, id)).toBe(1);
    await as('jane', request(b.app).get(`/sessions/${id}`)).expect(404);
    expect(s3.sent).toEqual([]);
    expect(await world.knex('expired_sessions')).toEqual([]);
    expect(world.audit.ids()).not.toContain('session-expire');
    expect(
      (await as('jane', request(b.app).get('/expired-sessions'))).body,
    ).toEqual({ enabled: false, items: [] });
    await as('jane', request(b.app).get(`/expired-sessions/${id}`)).expect(404);
  });

  it('answers 404 to the owner, and lists nothing, when the policy denies ai-chat.session.read', async () => {
    let deny = false;
    const base = new OwnerOrShareAccessControl();
    const b = await start([[say('All quiet.')]], {
      access: {
        canReadSession: async input => !deny && base.canReadSession(input),
        canCancelRun: input => base.canCancelRun(input),
        usableToolsets: input => base.usableToolsets(input),
      },
    });
    const id = await sessionOfJane(b);
    await expire(b, id);
    await as('jane', request(b.app).get(`/expired-sessions/${id}`)).expect(200);
    expect(
      (await as('jane', request(b.app).get('/expired-sessions'))).body.items,
    ).toHaveLength(1);

    deny = true;
    const read = await as(
      'jane',
      request(b.app).get(`/expired-sessions/${id}`),
    ).expect(404);
    expect(read.body.error.name).toBe('ExpiredSessionNotFound');
    await as('jane', request(b.app).post(`/expired-sessions/${id}/fork`))
      .send({})
      .expect(404);
    expect(
      (await as('jane', request(b.app).get('/expired-sessions'))).body,
    ).toEqual({ enabled: true, items: [] });
    expect(world.audit.ids()).not.toContain('session-fork');
  });
});
