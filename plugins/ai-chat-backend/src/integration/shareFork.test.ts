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
import express from 'express';
import request from 'supertest';
import { createRouter } from '../adapters/http';
import { IMAGES } from '../__testUtils__/images';
import type { Principal } from '../domain';
import {
  createWorld,
  FakeEntityReader,
  testInputConfig,
} from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;
type Backend = ReturnType<World['backend']> & { app: express.Express };

const HOUR = 3600;
const read = (name = 'x') => [callTool('m1', 'demo:read', { name })];

describe('forking a shared session and shared view metadata (P2-05)', () => {
  let world: World;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];
  const groups = new Map<string, string[]>();

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    groups.clear();
    await world.cleanup();
  });

  function principalOf(name: string): Principal {
    const userRef = `user:default/${name}`;
    return {
      userRef,
      ownershipRefs: [userRef, ...(groups.get(name) ?? [])],
      credentials: mockCredentials.user(userRef),
    };
  }

  async function start(
    script: Parameters<World['backend']>[0],
    options: Parameters<typeof createWorld>[0] = {},
    extra: Parameters<World['backend']>[1] = {},
  ): Promise<Backend> {
    world = await createWorld(options);
    const b = world.backend(script, extra);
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

  const as = (user: string, test: request.Test) => test.set('x-user', user);

  async function newSession(b: Backend) {
    return (await as('jane', request(b.app).post('/sessions')).expect(201)).body
      .id as string;
  }

  async function send(b: Backend, id: string, text: string, extra = {}) {
    await as('jane', request(b.app).post(`/sessions/${id}/runs`))
      .send({ text, ...extra })
      .expect(200);
  }

  async function upload(b: Backend, id: string, type: keyof typeof IMAGES) {
    const res = await as(
      'jane',
      request(b.app)
        .post(`/sessions/${id}/attachments`)
        .query({ name: 'pic' })
        .set('Content-Type', type),
    )
      .send(IMAGES[type])
      .expect(201);
    return res.body.id as string;
  }

  it('copies only visible messages and plans without tool calls, tool outputs, approvals, summaries, or notes (SH-04, section 5)', async () => {
    const b = await start([read('orders'), [say('Here is the answer.')]]);
    const id = await newSession(b);
    await send(b, id, 'Check orders');

    // Add a plan_update, a summary (contains tool output), and a note directly to the log.
    await world.sessions.seedItems!(id, [
      {
        kind: 'plan_update',
        plan: {
          items: [{ text: 'Inspect', status: 'completed' }],
        },
      },
      {
        kind: 'summary',
        coversUpToSeq: 4,
        text: 'SECRET_TOOL_OUTPUT_IN_SUMMARY',
      },
      { kind: 'note', text: 'internal note' },
    ]);

    // Share as snapshot up to here.
    await as('jane', request(b.app).post(`/sessions/${id}/shares`))
      .send({ subjectRef: 'user:default/bob', mode: 'snapshot' })
      .expect(201);

    // Add another message AFTER the snapshot (must not be copied).
    await world.sessions.seedItems!(id, [
      { kind: 'user_message', text: 'After snapshot secret' },
    ]);

    const forked = (
      await as('bob', request(b.app).post(`/sessions/${id}/fork`)).expect(201)
    ).body;
    expect(forked.ownerRef).toBe('user:default/bob');
    expect(forked.id).not.toBe(id);

    const detail = (
      await as('bob', request(b.app).get(`/sessions/${forked.id}`)).expect(200)
    ).body;
    expect(detail.shared).toBeUndefined();
    expect(detail.items.map((item: any) => item.kind)).toEqual([
      'user_message',
      'agent_message',
      'plan_update',
    ]);
    expect(detail.items[0].text).toBe('Check orders');
    expect(detail.items[1].text).toBe('Here is the answer.');
    expect(detail.items[2].plan.items[0].text).toBe('Inspect');
    expect(JSON.stringify(detail.items)).not.toContain(
      'SECRET_TOOL_OUTPUT_IN_SUMMARY',
    );
    expect(JSON.stringify(detail.items)).not.toContain('After snapshot secret');
    expect(detail.queue.items).toEqual([]);

    // Audit event recorded (SH-06).
    const forkEvents = world.audit.events.filter(
      e => e.eventId === 'session-fork',
    );
    expect(forkEvents).toHaveLength(1);
    expect(forkEvents[0]).toMatchObject({
      eventId: 'session-fork',
      actorRef: 'user:default/bob',
      sourceSessionId: id,
      sessionId: forked.id,
      copiedItems: 3,
      copiedAttachments: 0,
      outcome: 'success',
    });
  });

  it('copies a session of more messages than one insert takes (7-01)', async () => {
    const b = await start([]);
    const id = await newSession(b);
    const drafts = Array.from({ length: 650 }, (_, i) =>
      i % 2 === 0
        ? { kind: 'user_message' as const, text: `question ${i}` }
        : { kind: 'agent_message' as const, text: `answer ${i}` },
    );
    await world.sessions.seedItems!(id, drafts);

    const forked = (
      await as('jane', request(b.app).post(`/sessions/${id}/fork`)).expect(201)
    ).body;
    const detail = (
      await as('jane', request(b.app).get(`/sessions/${forked.id}`)).expect(200)
    ).body;
    expect(detail.items).toHaveLength(650);
    expect(detail.items.map((item: { seq: number }) => item.seq)).toEqual(
      Array.from({ length: 650 }, (_, i) => i + 1),
    );
    expect(detail.items[649]).toMatchObject({ text: 'answer 649' });
    expect(
      world.audit.events.filter(e => e.eventId === 'session-fork'),
    ).toMatchObject([{ copiedItems: 650, outcome: 'success' }]);
  });

  it('gives a copy the default agent when the agent of the source is gone, so the copy takes a message (6-02)', async () => {
    const b = await start([[say('Hello again.')]]);
    const id = await newSession(b);
    await world.sessions.seedItems!(id, [
      { kind: 'user_message', text: 'Before the agent went' },
    ]);
    await world.knex('sessions').where({ id }).update({ agent_id: 'removed' });

    const forked = (
      await as('jane', request(b.app).post(`/sessions/${id}/fork`)).expect(201)
    ).body;
    expect(forked.agentId).toBe('default');
    // The source keeps what it has.
    expect(
      (await as('jane', request(b.app).get(`/sessions/${id}`)).expect(200)).body
        .session.agentId,
    ).toBe('removed');
    await send(b, forked.id, 'And now?');
  });

  it('copies visible images as new isolated attachments owned by the forker and omits out-of-scope or unused images (IN-19, section 5)', async () => {
    const b = await start([
      [say('Got first image.')],
      [say('Got second image.')],
    ]);
    const id = await newSession(b);
    const inScopeId = await upload(b, id, 'image/png');
    await send(b, id, 'First with image', { attachmentIds: [inScopeId] });

    // Unused attachment in the same session (must not be copied).
    const unusedId = await upload(b, id, 'image/jpeg');

    // Share snapshot covering the first message only.
    const shareRes = await as(
      'jane',
      request(b.app).post(`/sessions/${id}/shares`),
    )
      .send({ subjectRef: 'user:default/bob', mode: 'snapshot' })
      .expect(201);

    // Second message with another image AFTER the snapshot (must not be copied).
    const afterScopeId = await upload(b, id, 'image/png');
    await send(b, id, 'Second after snapshot', {
      attachmentIds: [afterScopeId],
    });

    const forked = (
      await as('bob', request(b.app).post(`/sessions/${id}/fork`)).expect(201)
    ).body;

    const detail = (
      await as('bob', request(b.app).get(`/sessions/${forked.id}`)).expect(200)
    ).body;
    expect(detail.items).toHaveLength(2);
    const copiedAtts = detail.items[0].attachments;
    expect(copiedAtts).toHaveLength(1);
    const copiedId = copiedAtts[0].id as string;
    expect(copiedId).not.toBe(inScopeId);

    // Bob can read the copied attachment with identical bytes.
    const readCopied = await as(
      'bob',
      request(b.app).get(`/sessions/${forked.id}/attachments/${copiedId}`),
    ).expect(200);
    expect(Buffer.from(readCopied.body)).toEqual(IMAGES['image/png']);

    // Cross-session attachment isolation: old IDs do not work on the forked session,
    // and the new ID does not work on the source session.
    await as(
      'bob',
      request(b.app).get(`/sessions/${forked.id}/attachments/${inScopeId}`),
    ).expect(404);
    await as(
      'bob',
      request(b.app).get(`/sessions/${forked.id}/attachments/${unusedId}`),
    ).expect(404);
    await as(
      'bob',
      request(b.app).get(`/sessions/${forked.id}/attachments/${afterScopeId}`),
    ).expect(404);
    await as(
      'jane',
      request(b.app).get(`/sessions/${id}/attachments/${copiedId}`),
    ).expect(404);

    // Revoking the original share does not revoke Bob's forked session or its images.
    await as(
      'jane',
      request(b.app).delete(`/sessions/${id}/shares/${shareRes.body.id}`),
    ).expect(204);
    await as('bob', request(b.app).get(`/sessions/${id}`)).expect(404);
    await as('bob', request(b.app).get(`/sessions/${forked.id}`)).expect(200);
    await as(
      'bob',
      request(b.app).get(`/sessions/${forked.id}/attachments/${copiedId}`),
    ).expect(200);

    const forkEvents = world.audit.events.filter(
      e => e.eventId === 'session-fork',
    );
    expect(forkEvents[0]).toMatchObject({
      copiedItems: 2,
      copiedAttachments: 1,
      outcome: 'success',
    });
  });

  it('returns 404 and writes no audit when the caller cannot read the session (SH-04, SH-06)', async () => {
    const b = await start([[say('hi')]]);
    const id = await newSession(b);
    await send(b, id, 'hello');

    // Stranger cannot fork.
    await as('mallory', request(b.app).post(`/sessions/${id}/fork`)).expect(
      404,
    );

    // Group member who leaves the group cannot fork.
    groups.set('bob', ['group:default/team']);
    await as('jane', request(b.app).post(`/sessions/${id}/shares`))
      .send({ subjectRef: 'group:default/team', mode: 'snapshot' })
      .expect(201);
    groups.delete('bob');
    await as('bob', request(b.app).post(`/sessions/${id}/fork`)).expect(404);

    expect(
      world.audit.events.filter(e => e.eventId === 'session-fork'),
    ).toHaveLength(0);
  });

  it('reports shared mode metadata on GET /sessions/:id and advances snapshotAt on refresh (SH-12)', async () => {
    const b = await start([[say('hello')], [say('later reply')]]);
    const id = await newSession(b);
    await send(b, id, 'hi');

    // Owner has no `shared` field.
    const ownerDetail = (
      await as('jane', request(b.app).get(`/sessions/${id}`)).expect(200)
    ).body;
    expect(ownerDetail.shared).toBeUndefined();
    const firstLastCreatedAt =
      ownerDetail.items[ownerDetail.items.length - 1].createdAt;

    // Snapshot sharee sees mode: 'snapshot' with snapshotAt = last visible item createdAt.
    const snapShare = (
      await as('jane', request(b.app).post(`/sessions/${id}/shares`))
        .send({ subjectRef: 'user:default/bob', mode: 'snapshot' })
        .expect(201)
    ).body;
    const snapDetail = (
      await as('bob', request(b.app).get(`/sessions/${id}`)).expect(200)
    ).body;
    expect(snapDetail.shared).toEqual({
      mode: 'snapshot',
      snapshotAt: firstLastCreatedAt,
    });

    // Advance clock, send another message, and refresh snapshot: snapshotAt moves forward.
    world.clock.advance(5 * HOUR * 1000);
    await send(b, id, 'second turn');
    await as(
      'jane',
      request(b.app).patch(`/sessions/${id}/shares/${snapShare.id}`),
    )
      .send({ refresh: true })
      .expect(200);
    const refreshedOwner = (
      await as('jane', request(b.app).get(`/sessions/${id}`)).expect(200)
    ).body;
    const secondLastCreatedAt =
      refreshedOwner.items[refreshedOwner.items.length - 1].createdAt;
    expect(secondLastCreatedAt > firstLastCreatedAt).toBe(true);

    const refreshedSnap = (
      await as('bob', request(b.app).get(`/sessions/${id}`)).expect(200)
    ).body;
    expect(refreshedSnap.shared).toEqual({
      mode: 'snapshot',
      snapshotAt: secondLastCreatedAt,
    });

    // Polling with afterSeq at the tail returns no new items, yet snapshotAt
    // still reflects the last visible item (not share.createdAt).
    const lastSeq = refreshedSnap.items[refreshedSnap.items.length - 1].seq;
    const polledSnap = (
      await as(
        'bob',
        request(b.app).get(`/sessions/${id}?afterSeq=${lastSeq}`),
      ).expect(200)
    ).body;
    expect(polledSnap.items).toEqual([]);
    expect(polledSnap.shared).toEqual({
      mode: 'snapshot',
      snapshotAt: secondLastCreatedAt,
    });

    // Live sharee sees mode: 'live' with expiresAt; once expired, becomes mode: 'snapshot'.
    const liveShare = (
      await as('jane', request(b.app).post(`/sessions/${id}/shares`))
        .send({ subjectRef: 'user:default/carol', mode: 'live', hours: 2 })
        .expect(201)
    ).body;
    const liveDetail = (
      await as('carol', request(b.app).get(`/sessions/${id}`)).expect(200)
    ).body;
    expect(liveDetail.shared).toEqual({
      mode: 'live',
      expiresAt: liveShare.expiresAt,
    });

    world.clock.advance(3 * HOUR * 1000);
    const expiredDetail = (
      await as('carol', request(b.app).get(`/sessions/${id}`)).expect(200)
    ).body;
    expect(expiredDetail.shared).toEqual({
      mode: 'snapshot',
      snapshotAt: secondLastCreatedAt,
    });
  });

  it('returns 404 and writes no session-fork audit after a share is revoked (SH-06)', async () => {
    const b = await start([[say('hi')]]);
    const id = await newSession(b);
    await send(b, id, 'hello');

    const share = (
      await as('jane', request(b.app).post(`/sessions/${id}/shares`))
        .send({ subjectRef: 'user:default/bob', mode: 'snapshot' })
        .expect(201)
    ).body;
    await as(
      'jane',
      request(b.app).delete(`/sessions/${id}/shares/${share.id}`),
    ).expect(204);

    await as('bob', request(b.app).post(`/sessions/${id}/fork`)).expect(404);
    expect(
      world.audit.events.filter(e => e.eventId === 'session-fork'),
    ).toHaveLength(0);
  });

  it('returns 404 when access.canReadSession denies even the owner on fork (SH-05)', async () => {
    let deny = false;
    const b = await start([[say('hi')]], {
      access: {
        canReadSession: async () => !deny,
        canCancelRun: async () => false,
        usableToolsets: async ({ toolsetIds }) => [...toolsetIds],
      },
    });
    const id = await newSession(b);
    await send(b, id, 'hello');
    deny = true;

    await as('jane', request(b.app).post(`/sessions/${id}/fork`)).expect(404);
    expect(
      world.audit.events.filter(e => e.eventId === 'session-fork'),
    ).toHaveLength(0);
  });

  it('excludes messages sent after a live share expired when the recipient forks (SH-04, SH-06)', async () => {
    const b = await start([[say('before expiry')], [say('after expiry')]]);
    const id = await newSession(b);
    await send(b, id, 'first question');

    await as('jane', request(b.app).post(`/sessions/${id}/shares`))
      .send({ subjectRef: 'user:default/bob', mode: 'live', hours: 1 })
      .expect(201);

    // Expire the live share, then owner sends a new turn.
    world.clock.advance(2 * HOUR * 1000);
    await send(b, id, 'secret after expiry');

    const forked = (
      await as('bob', request(b.app).post(`/sessions/${id}/fork`)).expect(201)
    ).body;
    const forkedDetail = (
      await as('bob', request(b.app).get(`/sessions/${forked.id}`)).expect(200)
    ).body;
    const texts = forkedDetail.items
      .filter((i: { text?: string }) => typeof i.text === 'string')
      .map((i: { text: string }) => i.text);
    expect(texts).toContain('first question');
    expect(texts).toContain('before expiry');
    expect(texts).not.toContain('secret after expiry');
    expect(texts).not.toContain('after expiry');
  });

  it('truncates forked items and copied images when upToSeq is provided and rejects invalid upToSeq with 400', async () => {
    const b = await start([
      [say('Answer one')],
      [say('Answer two')],
      [say('Answer three')],
      [say('Answer four')],
    ]);
    const id = await newSession(b);
    const att1 = await upload(b, id, 'image/png');
    await send(b, id, 'Question one', { attachmentIds: [att1] });
    const att2 = await upload(b, id, 'image/png');
    await send(b, id, 'Question two', { attachmentIds: [att2] });
    await send(b, id, 'Question three');

    const sourceDetail = (
      await as('jane', request(b.app).get(`/sessions/${id}`)).expect(200)
    ).body;
    const answerOne = sourceDetail.items.find(
      (i: { kind: string; text?: string }) =>
        i.kind === 'agent_message' && i.text === 'Answer one',
    );
    expect(answerOne).toBeDefined();

    // Invalid upToSeq values return 400.
    for (const bad of [0, -2, 1.5, '2', null]) {
      await as('jane', request(b.app).post(`/sessions/${id}/fork`))
        .send({ upToSeq: bad })
        .expect(400);
    }

    // Truncated fork up to Answer one copies only turn 1 and its image.
    const forked = (
      await as('jane', request(b.app).post(`/sessions/${id}/fork`))
        .send({ upToSeq: answerOne.seq })
        .expect(201)
    ).body;
    const forkedDetail = (
      await as('jane', request(b.app).get(`/sessions/${forked.id}`)).expect(200)
    ).body;
    expect(
      forkedDetail.items.map((i: { kind: string; text?: string }) => [
        i.kind,
        i.text,
      ]),
    ).toEqual([
      ['user_message', 'Question one'],
      ['agent_message', 'Answer one'],
    ]);
    expect(forkedDetail.items[0].attachments).toHaveLength(1);
    expect(forkedDetail.items[0].attachments[0].id).not.toBe(att1);

    // Sharee cannot escape snapshot boundary even with a large upToSeq.
    await as('jane', request(b.app).post(`/sessions/${id}/shares`))
      .send({ subjectRef: 'user:default/bob', mode: 'snapshot' })
      .expect(201);
    await send(b, id, 'Question four after snapshot');

    const bobFork = (
      await as('bob', request(b.app).post(`/sessions/${id}/fork`))
        .send({ upToSeq: 9999 })
        .expect(201)
    ).body;
    const bobDetail = (
      await as('bob', request(b.app).get(`/sessions/${bobFork.id}`)).expect(200)
    ).body;
    expect(bobDetail.items.map((i: { text?: string }) => i.text)).not.toContain(
      'Question four after snapshot',
    );
  });

  it('masks user_message page and references past outputsUpToSeq over GET and live SSE, and re-checks Catalog permissions on non-owner fork', async () => {
    const entities = new FakeEntityReader([
      {
        ref: 'component:default/public-svc',
        facts: {
          title: 'Public Service',
          description: 'Publicly readable catalog description',
        },
      },
      {
        ref: 'component:default/secret-svc',
        facts: {
          title: 'Secret Service',
          description: 'Owner-only secret catalog description',
        },
        readers: ['user:default/jane'],
      },
    ]);

    let releaseTurn2!: () => void;
    let turn2StartedResolve!: () => void;
    const turn2Started = new Promise<void>(resolve => {
      turn2StartedResolve = resolve;
    });
    const turn2Gate = new Promise<void>(resolve => {
      releaseTurn2 = resolve;
    });

    const b = await start(
      [[say('Turn 1 answer')], read('secret-tool-arg'), [say('Turn 2 answer')]],
      { entities },
    );
    const originalInvoke = world.actions.invoke;
    world.actions.invoke = async options => {
      if (options.id === 'demo:read') {
        turn2StartedResolve();
        await turn2Gate;
        return { output: { secretToolData: 'never-shared-over-sse' } };
      }
      return originalInvoke(options);
    };
    const id = await newSession(b);

    // Turn 1: full page (snapshot, data, alerts, dialogs, entityRef) + entity & text references.
    await send(b, id, 'Turn 1 question', {
      page: {
        path: '/catalog/default/component/secret-svc',
        entityRef: 'component:default/secret-svc',
        title: 'Secret Service',
        alerts: ['Turn 1 secret alert'],
        dialogs: ['Turn 1 secret dialog'],
        snapshot: 'Turn 1 secret page snapshot',
        data: { token: 'turn1-secret-data' },
      },
      references: [
        { kind: 'entity', entityRef: 'component:default/public-svc' },
        { kind: 'entity', entityRef: 'component:default/secret-svc' },
        { kind: 'text', text: 'Turn 1 pasted confidential snippet' },
      ],
    });

    // Share A: snapshot with includeToolOutputs: false for cara -> Turn 1 is past outputsUpToSeq (0).
    await as('jane', request(b.app).post(`/sessions/${id}/shares`))
      .send({
        subjectRef: 'user:default/cara',
        mode: 'snapshot',
        includeToolOutputs: false,
      })
      .expect(201);

    const caraGet = (
      await as('cara', request(b.app).get(`/sessions/${id}`)).expect(200)
    ).body;
    const caraTurn1 = caraGet.items.find(
      (i: { kind: string; text?: string }) =>
        i.kind === 'user_message' && i.text === 'Turn 1 question',
    );
    expect(caraTurn1).toBeDefined();
    expect(caraTurn1.page).toBeUndefined();
    expect(caraTurn1.references).toEqual([
      {
        kind: 'entity',
        entityRef: 'component:default/public-svc',
        readable: false,
      },
      {
        kind: 'entity',
        entityRef: 'component:default/secret-svc',
        readable: false,
      },
    ]);
    const caraJson = JSON.stringify(caraGet);
    expect(caraJson).not.toContain('Turn 1 secret page snapshot');
    expect(caraJson).not.toContain('turn1-secret-data');
    expect(caraJson).not.toContain('Turn 1 secret alert');
    expect(caraJson).not.toContain('Turn 1 secret dialog');
    expect(caraJson).not.toContain('Owner-only secret catalog description');
    expect(caraJson).not.toContain('Turn 1 pasted confidential snippet');

    // Share B: live share for bob (outputsUpToSeq = Turn 1 end; Turn 2 is after cutoff).
    await as('jane', request(b.app).post(`/sessions/${id}/shares`))
      .send({
        subjectRef: 'user:default/bob',
        mode: 'live',
        includeToolOutputs: true,
        includeLaterToolOutputs: false,
      })
      .expect(201);

    // Start Turn 2 with sensitive page (snapshot + alerts + dialogs) + references after the live share cutoff.
    const turn2Done = new Promise<void>((resolve, reject) => {
      as('jane', request(b.app).post(`/sessions/${id}/runs`))
        .send({
          text: 'Turn 2 question',
          page: {
            path: '/catalog/default/component/secret-svc',
            entityRef: 'component:default/secret-svc',
            alerts: ['Turn 2 secret alert'],
            dialogs: ['Turn 2 secret dialog'],
            snapshot: 'Turn 2 secret page snapshot',
          },
          references: [
            { kind: 'entity', entityRef: 'component:default/secret-svc' },
            { kind: 'text', text: 'Turn 2 pasted confidential snippet' },
          ],
        })
        .expect(200)
        .end(err => (err ? reject(err) : resolve()));
    });
    await turn2Started;

    // Bob follows Turn 2 over SSE while it runs, then Turn 2 completes.
    const bobSsePromise = new Promise<request.Response>((resolve, reject) => {
      as('bob', request(b.app).get(`/sessions/${id}/stream`))
        .expect(200)
        .end((err, res) => (err ? reject(err) : resolve(res)));
    });
    // Wait briefly for SSE to subscribe and perform its initial poll before releasing Turn 2.
    await new Promise(r => setTimeout(r, 30));
    releaseTurn2();
    await turn2Done;
    const bobSse = await bobSsePromise;

    // SSE stream must NOT leak Turn 2's page content, entity snapshot, text reference, or tool output.
    expect(bobSse.text).toContain('Turn 2 answer');
    expect(bobSse.text).not.toContain('Turn 2 secret page snapshot');
    expect(bobSse.text).not.toContain('Turn 2 secret alert');
    expect(bobSse.text).not.toContain('Turn 2 secret dialog');
    expect(bobSse.text).not.toContain('Owner-only secret catalog description');
    expect(bobSse.text).not.toContain('Turn 2 pasted confidential snippet');
    expect(bobSse.text).not.toContain('never-shared-over-sse');

    // GET as bob: Turn 1 (before cutoff) keeps its data, Turn 2 (after cutoff) is redacted.
    const bobGet = (
      await as('bob', request(b.app).get(`/sessions/${id}`)).expect(200)
    ).body;
    const bobTurn1 = bobGet.items.find(
      (i: { kind: string; text?: string }) =>
        i.kind === 'user_message' && i.text === 'Turn 1 question',
    );
    const bobTurn2 = bobGet.items.find(
      (i: { kind: string; text?: string }) =>
        i.kind === 'user_message' && i.text === 'Turn 2 question',
    );
    expect(bobTurn1.page?.data).toEqual({ token: 'turn1-secret-data' });
    expect(bobTurn1.page?.alerts).toEqual(['Turn 1 secret alert']);
    expect(bobTurn1.page?.dialogs).toEqual(['Turn 1 secret dialog']);
    expect(bobTurn2.page).toBeUndefined();
    expect(bobTurn2.references).toEqual([
      {
        kind: 'entity',
        entityRef: 'component:default/secret-svc',
        readable: false,
      },
    ]);
    expect(JSON.stringify(bobTurn2)).not.toContain(
      'Turn 2 secret page snapshot',
    );
    expect(JSON.stringify(bobTurn2)).not.toContain(
      'Turn 2 pasted confidential snippet',
    );

    // Non-owner fork by bob from the includeToolOutputs: true Turn 1 scope:
    // bob can read public-svc (kept with entity snapshot) but NOT secret-svc
    // (downgraded to readable: false and secret-svc page stripped).
    const bobFork = (
      await as('bob', request(b.app).post(`/sessions/${id}/fork`)).expect(201)
    ).body;
    const bobForkDetail = (
      await as('bob', request(b.app).get(`/sessions/${bobFork.id}`)).expect(200)
    ).body;
    const forkedTurn1 = bobForkDetail.items.find(
      (i: { kind: string; text?: string }) =>
        i.kind === 'user_message' && i.text === 'Turn 1 question',
    );
    expect(forkedTurn1).toBeDefined();
    expect(forkedTurn1.page).toBeUndefined();
    expect(forkedTurn1.references).toEqual([
      expect.objectContaining({
        kind: 'entity',
        entityRef: 'component:default/public-svc',
        readable: true,
        entity: expect.objectContaining({
          description: 'Publicly readable catalog description',
        }),
      }),
      {
        kind: 'entity',
        entityRef: 'component:default/secret-svc',
        readable: false,
      },
      {
        kind: 'text',
        text: 'Turn 1 pasted confidential snippet',
      },
    ]);
    expect(JSON.stringify(forkedTurn1)).not.toContain(
      'Owner-only secret catalog description',
    );
    expect(JSON.stringify(forkedTurn1)).not.toContain(
      'Turn 1 secret page snapshot',
    );
  });
});
