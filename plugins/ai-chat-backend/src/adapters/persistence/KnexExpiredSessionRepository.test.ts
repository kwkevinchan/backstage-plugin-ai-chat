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

import { createPersistence } from './__testUtils__';
import { KnexExpiredSessionRepository } from './KnexExpiredSessionRepository';

describe('KnexExpiredSessionRepository (SE-07)', () => {
  let p: Awaited<ReturnType<typeof createPersistence>>;
  let repo: KnexExpiredSessionRepository;

  beforeEach(async () => {
    p = await createPersistence();
    repo = new KnexExpiredSessionRepository(p.knex);
  });

  afterEach(async () => {
    await p.cleanup();
  });

  const row = (sessionId: string, ownerRef: string, expiredAt: string) => ({
    session_id: sessionId,
    owner_ref: ownerRef,
    agent_id: 'default',
    title: null,
    entity_ref: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-02T00:00:00.000Z',
    expired_at: expiredAt,
    object_key: `${sessionId}.json`,
  });

  it('lists the expired sessions of one owner, the most recently removed first', async () => {
    await p
      .knex('expired_sessions')
      .insert([
        row('s1', 'user:default/jane', '2026-04-01T00:00:00.000Z'),
        row('s2', 'user:default/jane', '2026-04-03T00:00:00.000Z'),
        row('s3', 'user:default/bob', '2026-04-04T00:00:00.000Z'),
        row('s4', 'user:default/jane', '2026-04-02T00:00:00.000Z'),
      ]);

    expect(
      (await repo.listByOwner('user:default/jane')).map(e => e.sessionId),
    ).toEqual(['s2', 's4', 's1']);
    expect(
      (await repo.listByOwner('user:default/jane', { limit: 2 })).map(
        e => e.sessionId,
      ),
    ).toEqual(['s2', 's4']);
    expect(await repo.listByOwner('user:default/mallory')).toEqual([]);
  });

  it('reads one by the id of the session, without the fields it does not have', async () => {
    await p
      .knex('expired_sessions')
      .insert(row('s1', 'user:default/jane', '2026-04-01T00:00:00.000Z'));
    expect(await repo.get('s1')).toEqual({
      sessionId: 's1',
      ownerRef: 'user:default/jane',
      agentId: 'default',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      expiredAt: '2026-04-01T00:00:00.000Z',
      objectKey: 's1.json',
    });
    expect(await repo.get('none')).toBeUndefined();
  });

  it('pages with a cursor, the most recently removed first and then by id, without a repeat or a gap', async () => {
    await p
      .knex('expired_sessions')
      .insert([
        row('s1', 'user:default/jane', '2026-04-01T00:00:00.000Z'),
        row('s2', 'user:default/jane', '2026-04-03T00:00:00.000Z'),
        row('s3', 'user:default/jane', '2026-04-03T00:00:00.000Z'),
        row('s4', 'user:default/jane', '2026-04-02T00:00:00.000Z'),
        row('s5', 'user:default/bob', '2026-04-02T12:00:00.000Z'),
        row('s6', 'user:default/jane', '2026-04-03T00:00:00.000Z'),
      ]);
    const all = await repo.listByOwner('user:default/jane');
    expect(all.map(e => e.sessionId)).toEqual(['s2', 's3', 's6', 's4', 's1']);

    const seen: string[] = [];
    let after: { expiredAt: string; sessionId: string } | undefined;
    for (;;) {
      const page = await repo.listByOwner('user:default/jane', {
        limit: 2,
        ...(after && { after }),
      });
      seen.push(...page.map(e => e.sessionId));
      if (page.length < 2) break;
      const last = page[page.length - 1];
      after = { expiredAt: last.expiredAt, sessionId: last.sessionId };
    }
    expect(seen).toEqual(['s2', 's3', 's6', 's4', 's1']);
  });
});
