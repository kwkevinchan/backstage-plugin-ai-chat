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

import { mockCredentials } from '@backstage/backend-test-utils';
import {
  ConflictError,
  InputError,
  NotAllowedError,
  NotFoundError,
} from '@backstage/errors';
import express from 'express';
import request from 'supertest';
import { createMemoryRouter } from './router';
import { MemoryMemoryStore } from './store/MemoryMemoryStore';

describe('createMemoryRouter', () => {
  function buildApp(store: MemoryMemoryStore) {
    const app = express();
    app.use(
      '/memories',
      createMemoryRouter({
        store,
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
        err: Error,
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
          res.status(403).json({ error: err.message });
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
});
