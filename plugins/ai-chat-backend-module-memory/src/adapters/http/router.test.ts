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

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mockCredentials } from '@backstage/backend-test-utils';
import {
  ConflictError,
  InputError,
  NotAllowedError,
  NotFoundError,
} from '@backstage/errors';
import express from 'express';
import request from 'supertest';
import {
  LlmMemoryOrganizer,
  MemoryOrganizeUnavailableError,
  type MemoryOrganizer,
} from '../../application/organizeMemories';
import { createMemoryRouter } from './router';
import { MemoryMemoryStore } from '../inMemory/MemoryMemoryStore';
import { computeMemoryRevision } from '../../domain/memory';
import type { MemoryStore } from '../../application/ports';

describe('createMemoryRouter', () => {
  function buildApp(
    store: MemoryStore,
    options?: {
      organizer?: MemoryOrganizer;
      maxMemoriesPerUser?: number;
      coreMaxChars?: number;
      logger?: { warn: jest.Mock };
      requireOwnershipClaim?: boolean;
    },
  ) {
    const app = express();
    app.use(
      '/memories',
      createMemoryRouter({
        store,
        organizer: options?.organizer,
        maxMemoriesPerUser: options?.maxMemoriesPerUser,
        coreMaxChars: options?.coreMaxChars,
        logger: options?.logger,
        requireOwnershipClaim: options?.requireOwnershipClaim,
        httpAuth: {
          credentials: async req => {
            const header = req.header('x-test-user');
            if (header === 'service') {
              throw new NotAllowedError('Service principal not allowed');
            }
            if (!header) {
              throw new NotAllowedError('Unauthenticated');
            }
            return mockCredentials.user(header) as any;
          },
        },
      }),
    );
    app.use(
      (
        err: Error & { status?: number; statusCode?: number },
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction,
      ) => {
        if (err instanceof InputError) {
          res.status(400).json({ error: err.message });
          return;
        }
        if (err instanceof NotFoundError) {
          res.status(404).json({ error: err.message });
          return;
        }
        if (err instanceof ConflictError) {
          res.status(409).json({ error: err.message });
          return;
        }
        if (err instanceof NotAllowedError) {
          res.status(403).json({ error: err.message, name: err.name });
          return;
        }
        if (err.status === 413 || err.statusCode === 413) {
          res.status(413).json({ error: err.message });
          return;
        }
        res.status(500).json({ error: err.message });
      },
    );
    return app;
  }

  it('lists and deletes only the caller user memories and returns 404 for others', async () => {
    const store = new MemoryMemoryStore();
    const aliceMem = await store.upsert('user:default/alice', {
      content: 'Alice prefers Go',
      source: 'stated',
    });
    const bobMem = await store.upsert('user:default/bob', {
      content: 'Bob prefers Rust',
      source: 'stated',
    });
    if (aliceMem.status !== 'stored' || bobMem.status !== 'stored') {
      throw new Error('expected stored');
    }

    const app = buildApp(store);

    // Service principal rejected.
    await request(app)
      .get('/memories')
      .set('x-test-user', 'service')
      .expect(403);

    // Alice lists only her own memories.
    const listRes = await request(app)
      .get('/memories')
      .set('x-test-user', 'user:default/alice')
      .expect(200);
    expect(listRes.body.memories).toHaveLength(1);
    expect(listRes.body.memories[0].id).toBe(aliceMem.memory.id);

    // Alice trying to delete Bob's memory gets 404 and Bob's memory stays intact.
    await request(app)
      .delete(`/memories/${bobMem.memory.id}`)
      .set('x-test-user', 'user:default/alice')
      .expect(404);
    expect(await store.list('user:default/bob')).toHaveLength(1);

    // Alice deletes her own memory -> 204, then list is empty.
    await request(app)
      .delete(`/memories/${aliceMem.memory.id}`)
      .set('x-test-user', 'user:default/alice')
      .expect(204);
    expect(await store.list('user:default/alice')).toHaveLength(0);
  });

  it('creates and updates user-scoped memories via POST and PATCH with validation and isolation', async () => {
    const store = new MemoryMemoryStore({ maxMemoriesPerUser: 2 });
    const app = buildApp(store);

    // Unauthenticated & service principals rejected.
    await request(app).post('/memories').send({ content: 'x' }).expect(403);
    await request(app)
      .post('/memories')
      .set('x-test-user', 'service')
      .send({ content: 'x' })
      .expect(403);

    // Invalid payloads rejected with 400.
    await request(app)
      .post('/memories')
      .set('x-test-user', 'user:default/alice')
      .send({ content: '   ' })
      .expect(400);
    await request(app)
      .post('/memories')
      .set('x-test-user', 'user:default/alice')
      .send({ content: 'x'.repeat(501) })
      .expect(400);
    await request(app)
      .post('/memories')
      .set('x-test-user', 'user:default/alice')
      .send({ content: 'valid', kind: 'invalid' })
      .expect(400);

    // Create stated short_term memory -> 201 with expiresAt.
    const createRes = await request(app)
      .post('/memories')
      .set('x-test-user', 'user:default/alice')
      .send({ content: '我偏好用繁體中文回覆', kind: 'short_term' })
      .expect(201);
    expect(createRes.body.memory).toMatchObject({
      content: '我偏好用繁體中文回覆',
      source: 'stated',
      kind: 'short_term',
    });
    expect(createRes.body.memory.expiresAt).toBeDefined();
    const aliceId = createRes.body.memory.id;

    // Bob cannot patch Alice's memory -> 404.
    await request(app)
      .patch(`/memories/${aliceId}`)
      .set('x-test-user', 'user:default/bob')
      .send({ content: 'Bob hijack' })
      .expect(404);

    // Service principal cannot patch -> 403.
    await request(app)
      .patch(`/memories/${aliceId}`)
      .set('x-test-user', 'service')
      .send({ content: 'Service hijack' })
      .expect(403);

    // Empty patch rejected -> 400.
    await request(app)
      .patch(`/memories/${aliceId}`)
      .set('x-test-user', 'user:default/alice')
      .send({})
      .expect(400);

    // Alice updates content and promotes to long_term -> 200, expiresAt cleared.
    const patchRes = await request(app)
      .patch(`/memories/${aliceId}`)
      .set('x-test-user', 'user:default/alice')
      .send({ content: '一律以繁體中文和 TypeScript 回答', kind: 'long_term' })
      .expect(200);
    expect(patchRes.body.memory).toMatchObject({
      id: aliceId,
      content: '一律以繁體中文和 TypeScript 回答',
      kind: 'long_term',
    });
    expect(patchRes.body.memory.expiresAt).toBeUndefined();

    // Non-existent id -> 404.
    await request(app)
      .patch('/memories/missing-id')
      .set('x-test-user', 'user:default/alice')
      .send({ content: 'Updated' })
      .expect(404);

    // Filling maxMemoriesPerUser with long_term memories -> 409 Conflict.
    await request(app)
      .post('/memories')
      .set('x-test-user', 'user:default/alice')
      .send({ content: 'Second long-term memory' })
      .expect(201);
    await request(app)
      .post('/memories')
      .set('x-test-user', 'user:default/alice')
      .send({ content: 'Third overflows cap' })
      .expect(409);
  });

  it('returns usage metadata and organizeEnabled flag on GET /memories and supports preview + apply flow', async () => {
    const store = new MemoryMemoryStore({ maxMemoriesPerUser: 10 });
    const m1 = await store.upsert('user:default/alice', {
      id: 'mem-1',
      content: 'Owns payments service',
      source: 'stated',
      kind: 'long_term',
      pinned: true,
    });
    const m2 = await store.upsert('user:default/alice', {
      id: 'mem-2',
      content: 'Also owns billing service',
      source: 'inferred',
      kind: 'short_term',
    });
    const m3 = await store.upsert('user:default/alice', {
      id: 'mem-3',
      content: 'A'.repeat(80),
      source: 'stated',
      kind: 'long_term',
      pinned: true,
    });
    if (
      m1.status !== 'stored' ||
      m2.status !== 'stored' ||
      m3.status !== 'stored'
    ) {
      throw new Error('expected stored');
    }

    // 1. Without organizer -> organizeEnabled is false, preview/apply return 503.
    const appNoOrganize = buildApp(store, {
      maxMemoriesPerUser: 10,
      coreMaxChars: 50, // Only m1 fits (`- Owns payments service\n` = 24 chars), m3 (83 chars) does not!
    });
    const noOrgList = await request(appNoOrganize)
      .get('/memories')
      .set('x-test-user', 'user:default/alice')
      .expect(200);
    expect(noOrgList.body).toMatchObject({
      limit: 10,
      longTermCount: 2,
      longTermInjectedCount: 1,
      pinnedCount: 2,
      coreUsedChars: 24,
      coreMaxChars: 50,
      organizeEnabled: false,
    });
    await request(appNoOrganize)
      .post('/memories/organize/preview')
      .set('x-test-user', 'user:default/alice')
      .expect(503);
    await request(appNoOrganize)
      .post('/memories/organize/apply')
      .set('x-test-user', 'user:default/alice')
      .send({ changes: [] })
      .expect(503);

    // 2. With organizer, preview returns proposed changes without mutating DB,
    //    and apply succeeds even after useCount/lastUsedAt change!
    const organizer = new LlmMemoryOrganizer({
      textGenerator: {
        generateText: jest.fn(async () =>
          JSON.stringify({
            changes: [
              {
                type: 'merge',
                sources: [1, 2],
                content: 'Owns payments and billing services',
                reason: 'Combined ownership notes',
              },
            ],
          }),
        ),
      },
    });
    const app = buildApp(store, {
      organizer,
      maxMemoriesPerUser: 10,
      coreMaxChars: 4000,
    });

    const listRes = await request(app)
      .get('/memories')
      .set('x-test-user', 'user:default/alice')
      .expect(200);
    expect(listRes.body.organizeEnabled).toBe(true);
    expect(listRes.body.longTermCount).toBe(2);
    expect(listRes.body.longTermInjectedCount).toBe(2);

    const previewRes = await request(app)
      .post('/memories/organize/preview')
      .set('x-test-user', 'user:default/alice')
      .expect(200);
    expect(previewRes.body.considered).toBe(3);
    expect(previewRes.body.total).toBe(3);
    expect(previewRes.body.changes).toHaveLength(1);
    const proposed = previewRes.body.changes[0];

    // Usage count and lastUsedAt change while user reviews preview -> NOT a conflict!
    await store.recordUsage('user:default/alice', [m1.memory.id, m2.memory.id]);

    // Apply returns 200 with full list + usage metadata (same shape as GET /memories).
    const applyRes = await request(app)
      .post('/memories/organize/apply')
      .set('x-test-user', 'user:default/alice')
      .send({
        changes: [
          {
            type: 'merge',
            content: 'Owns payments and billing services (edited)',
            sources: proposed.sources.map(
              (s: { id: string; revision: string }) => ({
                id: s.id,
                revision: s.revision,
              }),
            ),
            // Client-supplied source/kind must be ignored by backend.
            source: 'stated',
            kind: 'short_term',
          },
        ],
      })
      .expect(200);
    expect(applyRes.body.limit).toBe(10);
    expect(applyRes.body.organizeEnabled).toBe(true);
    expect(applyRes.body.memories).toHaveLength(2);
    const merged = applyRes.body.memories.find(
      (x: { content: string }) =>
        x.content === 'Owns payments and billing services (edited)',
    );
    expect(merged).toBeDefined();
    expect(merged.source).toBe('inferred');
    expect(merged.kind).toBe('long_term');
  });

  it('returns 400 on invalid apply payloads, 409 with conflictIndices on stale revisions, 503 on truncated model JSON, and accepts >64KB apply payloads', async () => {
    const store = new MemoryMemoryStore({ maxMemoriesPerUser: 300 });
    const alice = 'user:default/alice';

    const failingOrganizer: MemoryOrganizer = {
      preview: async () => {
        throw new MemoryOrganizeUnavailableError();
      },
    };
    const app = buildApp(store, {
      organizer: failingOrganizer,
      maxMemoriesPerUser: 300,
    });

    // 503 when organizer throws MemoryOrganizeUnavailableError.
    const err503 = await request(app)
      .post('/memories/organize/preview')
      .set('x-test-user', alice)
      .expect(503);
    expect(err503.body.error).toBe(
      'The model could not organize your memories. Nothing was changed.',
    );

    // 400 on malformed body, duplicate id, empty content, >500-char content.
    const a = await store.upsert(alice, { content: 'Alpha', source: 'stated' });
    const b = await store.upsert(alice, { content: 'Beta', source: 'stated' });
    if (a.status !== 'stored' || b.status !== 'stored') {
      throw new Error('expected stored');
    }
    const revA = computeMemoryRevision(a.memory.content);
    const revB = computeMemoryRevision(b.memory.content);

    await request(app)
      .post('/memories/organize/apply')
      .set('x-test-user', alice)
      .send({ changes: 'not-array' })
      .expect(400);

    await request(app)
      .post('/memories/organize/apply')
      .set('x-test-user', alice)
      .send({
        changes: [
          { type: 'delete', sources: [{ id: a.memory.id, revision: revA }] },
          {
            type: 'rewrite',
            content: 'Duplicate id',
            sources: [{ id: a.memory.id, revision: revA }],
          },
        ],
      })
      .expect(400);

    await request(app)
      .post('/memories/organize/apply')
      .set('x-test-user', alice)
      .send({
        changes: [
          {
            type: 'rewrite',
            content: '   ',
            sources: [{ id: a.memory.id, revision: revA }],
          },
        ],
      })
      .expect(400);

    await request(app)
      .post('/memories/organize/apply')
      .set('x-test-user', alice)
      .send({
        changes: [
          {
            type: 'rewrite',
            content: 'x'.repeat(501),
            sources: [{ id: a.memory.id, revision: revA }],
          },
        ],
      })
      .expect(400);

    // 409 returns conflictIndices without mutating other items.
    await store.update(alice, b.memory.id, { content: 'Beta edited' });
    const conflictRes = await request(app)
      .post('/memories/organize/apply')
      .set('x-test-user', alice)
      .send({
        changes: [
          { type: 'delete', sources: [{ id: a.memory.id, revision: revA }] },
          { type: 'delete', sources: [{ id: b.memory.id, revision: revB }] },
        ],
      })
      .expect(409);
    expect(conflictRes.body.conflictIndices).toEqual([1]);

    // > 64 KB payload on /organize/apply succeeds (100 rewrites × ~450 CJK chars ≈ 140 KB UTF-8).
    const bulkChanges = [];
    for (let i = 0; i < 100; i++) {
      const created = await store.upsert(alice, {
        content: `原始記憶編號 ${i}`,
        source: 'stated',
      });
      if (created.status !== 'stored') throw new Error('expected stored');
      bulkChanges.push({
        type: 'rewrite',
        content: `整理後記憶 ${i}：${'繁'.repeat(450)}`,
        sources: [
          {
            id: created.memory.id,
            revision: computeMemoryRevision(created.memory.content),
          },
        ],
      });
    }
    const payloadBytes = Buffer.byteLength(
      JSON.stringify({ changes: bulkChanges }),
      'utf8',
    );
    expect(payloadBytes).toBeGreaterThan(64 * 1024);

    await request(app)
      .post('/memories/organize/apply')
      .set('x-test-user', alice)
      .send({ changes: bulkChanges })
      .expect(200);

    // Non-apply routes still enforce the 64 KB cap.
    await request(app)
      .post('/memories')
      .set('x-test-user', alice)
      .send({ content: 'ok', padding: 'p'.repeat(70 * 1024) })
      .expect(413);
  });

  it('keeps AbortSignal unaborted on JSON POST /organize/preview and aborts when the client disconnects', async () => {
    const store = new MemoryMemoryStore();
    const alice = 'user:default/alice';
    await store.upsert(alice, {
      id: 'sig-1',
      content: 'Prefers Rust',
      source: 'stated',
    });

    // 1. Normal POST with Content-Type: application/json and `{}` must NOT abort signal.
    let observedAbortedOnNormal: boolean | undefined;
    const normalOrganizer: MemoryOrganizer = {
      preview: async (_memories, opts) => {
        await new Promise(resolve => setTimeout(resolve, 25));
        observedAbortedOnNormal = opts?.signal?.aborted;
        if (opts?.signal?.aborted) {
          throw new MemoryOrganizeUnavailableError();
        }
        return { considered: 1, total: 1, changes: [] };
      },
    };
    const normalApp = buildApp(store, { organizer: normalOrganizer });
    const okRes = await request(normalApp)
      .post('/memories/organize/preview')
      .set('x-test-user', alice)
      .set('Content-Type', 'application/json')
      .send('{}')
      .expect(200);
    expect(observedAbortedOnNormal).toBe(false);
    expect(okRes.body).toEqual({ considered: 1, total: 1, changes: [] });

    // 2. Client actively disconnecting mid-preview must abort the signal.
    let previewStartedResolve!: () => void;
    const previewStarted = new Promise<void>(resolve => {
      previewStartedResolve = resolve;
    });
    let abortedResolve!: () => void;
    const abortedPromise = new Promise<void>(resolve => {
      abortedResolve = resolve;
    });
    let observedSignal: AbortSignal | undefined;

    const hangingOrganizer: MemoryOrganizer = {
      preview: async (_memories, opts) => {
        observedSignal = opts?.signal;
        previewStartedResolve();
        await new Promise<void>(resolve => {
          if (opts?.signal?.aborted) {
            abortedResolve();
            resolve();
            return;
          }
          opts?.signal?.addEventListener(
            'abort',
            () => {
              abortedResolve();
              resolve();
            },
            { once: true },
          );
        });
        throw new MemoryOrganizeUnavailableError();
      },
    };

    const server = http.createServer(
      buildApp(store, { organizer: hangingOrganizer }),
    );
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const clientReq = http.request({
        host: '127.0.0.1',
        port,
        path: '/memories/organize/preview',
        method: 'POST',
        headers: {
          'x-test-user': alice,
          'Content-Type': 'application/json',
          'Content-Length': '2',
        },
      });
      clientReq.on('error', () => {
        // Expected ECONNRESET when destroying the socket.
      });
      clientReq.end('{}');

      await previewStarted;
      expect(observedSignal?.aborted).toBe(false);

      clientReq.destroy();
      await abortedPromise;
      expect(observedSignal?.aborted).toBe(true);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('supports pinned flag on POST and PATCH, rejects pinning short_term with 400, clears pinned on demotion, and logs structured 503 warnings without memory text', async () => {
    const store = new MemoryMemoryStore();
    const warn = jest.fn();
    const failingOrganizer: MemoryOrganizer = {
      preview: async () => {
        throw new MemoryOrganizeUnavailableError(undefined, {
          reason: 'model_error',
          cause: new TypeError('connection refused'),
        });
      },
    };
    const app = buildApp(store, {
      organizer: failingOrganizer,
      logger: { warn },
    });

    // POST with pinned: true on long_term succeeds.
    const created = await request(app)
      .post('/memories')
      .set('x-test-user', 'user:default/alice')
      .send({ content: 'Top secret user memory', pinned: true })
      .expect(201);
    expect(created.body.memory.pinned).toBe(true);
    const id = created.body.memory.id;

    // POST with pinned: true on short_term returns 400.
    await request(app)
      .post('/memories')
      .set('x-test-user', 'user:default/alice')
      .send({ content: 'Temp memory', kind: 'short_term', pinned: true })
      .expect(400);

    // PATCH toggling pinned to false works.
    const unpinned = await request(app)
      .patch(`/memories/${id}`)
      .set('x-test-user', 'user:default/alice')
      .send({ pinned: false })
      .expect(200);
    expect(unpinned.body.memory.pinned).toBe(false);

    // Pin again, then demote to short_term -> pinned automatically cleared.
    await request(app)
      .patch(`/memories/${id}`)
      .set('x-test-user', 'user:default/alice')
      .send({ pinned: true })
      .expect(200);
    const demoted = await request(app)
      .patch(`/memories/${id}`)
      .set('x-test-user', 'user:default/alice')
      .send({ kind: 'short_term' })
      .expect(200);
    expect(demoted.body.memory.pinned).toBe(false);

    // Pinning a short_term memory via PATCH returns 400.
    await request(app)
      .patch(`/memories/${id}`)
      .set('x-test-user', 'user:default/alice')
      .send({ pinned: true })
      .expect(400);

    // Organize preview 503 logs structured reason & errorName, never memory content.
    await request(app)
      .post('/memories/organize/preview')
      .set('x-test-user', 'user:default/alice')
      .send({})
      .expect(503);
    expect(warn).toHaveBeenCalledWith(
      'Memory organization preview unavailable',
      { reason: 'model_error', errorName: 'TypeError' },
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain(
      'Top secret user memory',
    );
  });

  it('lets a delegated credential read only', async () => {
    const jwt = (payload: object) =>
      `Bearer ${[{ typ: 'vnd.backstage.user', alg: 'ES256' }, payload]
        .map(part => Buffer.from(JSON.stringify(part)).toString('base64url'))
        .join('.')}.sig`;
    const sub = 'user:default/alice';
    const store = new MemoryMemoryStore();
    const app = buildApp(store, { requireOwnershipClaim: true });
    const stored = await store.upsert(sub, {
      content: 'Alice prefers Go',
      source: 'stated',
    });
    if (stored.status !== 'stored') throw new Error('not stored');
    const { memory } = stored;
    const as = (token: string, call: request.Test) =>
      call.set('x-test-user', sub).set('Authorization', token);

    const delegated = [
      jwt({ sub, ent: [sub], delegated: true }),
      // A DCR or CIMD token: no `ent` claim.
      jwt({ sub }),
    ];
    for (const token of delegated) {
      for (const call of [
        request(app).post('/memories').send({ content: 'x' }),
        request(app).patch(`/memories/${memory.id}`).send({ pinned: true }),
        request(app).delete(`/memories/${memory.id}`),
        request(app).post('/memories/organize/preview').send({}),
        request(app).post('/memories/organize/apply').send({ changes: [] }),
      ]) {
        const res = await as(token, call).expect(403);
        expect(res.body.name).toBe('DelegatedApprovalForbidden');
      }
      await as(token, request(app).get('/memories')).expect(200);
    }

    const interactive = jwt({ sub, ent: [sub] });
    await as(interactive, request(app).post('/memories'))
      .send({ content: 'Alice owns billing' })
      .expect(201);
    await as(interactive, request(app).patch(`/memories/${memory.id}`))
      .send({ pinned: true })
      .expect(200);
  });
});
