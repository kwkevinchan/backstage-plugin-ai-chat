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

import type { ItemBody } from '@kwkevinchan/ai-chat-harness';
import {
  DeferredRunItemsReader,
  KnexRunItemsReader,
} from './KnexRunItemsReader';
import { NEW_SESSION, createPersistence } from './__testUtils__';

const JANE = NEW_SESSION.ownerRef;
const BOB = 'user:default/bob';

const user = (text: string): ItemBody => ({ kind: 'user_message', text });
const agent = (text: string): ItemBody => ({ kind: 'agent_message', text });

describe('KnexRunItemsReader', () => {
  let p: Awaited<ReturnType<typeof createPersistence>>;
  let reader: KnexRunItemsReader;

  beforeEach(async () => {
    p = await createPersistence();
    reader = new KnexRunItemsReader(p.knex);
  });

  afterEach(async () => {
    await p.cleanup();
  });

  async function runWithItems(sessionId: string, bodies: ItemBody[]) {
    const run = await p.runs.start(sessionId);
    await p.items.append(sessionId, bodies, run.fence);
    await p.runs.transition(run.fence.runId, 'completed');
    return run.fence.runId;
  }

  it('returns the items of the run in seq order, with the session id', async () => {
    const session = await p.sessions.create(NEW_SESSION);
    const runId = await runWithItems(session.id, [
      user('hello'),
      agent('hi'),
      user('and more'),
    ]);

    const result = await reader.readRunItems({ runId, userRef: JANE });

    expect(result?.sessionId).toBe(session.id);
    expect(result?.runId).toBe(runId);
    expect(result?.items.map(item => item.kind)).toEqual([
      'user_message',
      'agent_message',
      'user_message',
    ]);
    expect(
      result?.items.map(item => ('text' in item ? item.text : undefined)),
    ).toEqual(['hello', 'hi', 'and more']);
    const seqs = result?.items.map(item => item.seq) ?? [];
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
    expect(result?.items.every(item => item.runId === runId)).toBe(true);
  });

  it('does not include the items of another run of the same session', async () => {
    const session = await p.sessions.create(NEW_SESSION);
    const first = await runWithItems(session.id, [user('first run')]);
    const second = await runWithItems(session.id, [user('second run')]);

    const a = await reader.readRunItems({ runId: first, userRef: JANE });
    const b = await reader.readRunItems({ runId: second, userRef: JANE });

    expect(a?.items.map(item => ('text' in item ? item.text : ''))).toEqual([
      'first run',
    ]);
    expect(b?.items.map(item => ('text' in item ? item.text : ''))).toEqual([
      'second run',
    ]);
  });

  it('returns an empty list for a run that wrote no items', async () => {
    const session = await p.sessions.create(NEW_SESSION);
    const runId = await runWithItems(session.id, []);
    const result = await reader.readRunItems({ runId, userRef: JANE });
    expect(result).toEqual({ sessionId: session.id, runId, items: [] });
  });

  it('reads a run that is still running', async () => {
    const session = await p.sessions.create(NEW_SESSION);
    const run = await p.runs.start(session.id);
    await p.items.append(session.id, [user('running')], run.fence);
    const result = await reader.readRunItems({
      runId: run.fence.runId,
      userRef: JANE,
    });
    expect(result?.items).toHaveLength(1);
  });

  it('returns undefined for another user, an unknown run and empty input', async () => {
    const session = await p.sessions.create(NEW_SESSION);
    const runId = await runWithItems(session.id, [user('secret')]);

    await expect(
      reader.readRunItems({ runId, userRef: BOB }),
    ).resolves.toBeUndefined();
    await expect(
      reader.readRunItems({ runId: 'no-such-run', userRef: JANE }),
    ).resolves.toBeUndefined();
    await expect(
      reader.readRunItems({ runId: '', userRef: JANE }),
    ).resolves.toBeUndefined();
    await expect(
      reader.readRunItems({ runId, userRef: '' }),
    ).resolves.toBeUndefined();
  });

  it('does not write anything', async () => {
    const session = await p.sessions.create(NEW_SESSION);
    const runId = await runWithItems(session.id, [user('hello'), agent('hi')]);
    const snapshot = async () =>
      JSON.stringify([
        await p.knex('sessions').orderBy('id'),
        await p.knex('runs').orderBy('id'),
        await p.knex('items').orderBy(['session_id', 'seq']),
      ]);
    const before = await snapshot();

    await reader.readRunItems({ runId, userRef: JANE });
    await reader.readRunItems({ runId, userRef: BOB });

    expect(await snapshot()).toBe(before);
  });
});

describe('DeferredRunItemsReader', () => {
  it('waits until the reader is connected', async () => {
    const deferred = new DeferredRunItemsReader();
    let settled = false;
    const pending = deferred
      .readRunItems({ runId: 'r', userRef: JANE })
      .then(result => {
        settled = true;
        return result;
      });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(settled).toBe(false);

    const calls: unknown[] = [];
    deferred.connect({
      async readRunItems(input) {
        calls.push(input);
        return { sessionId: 's', runId: input.runId, items: [] };
      },
    });

    await expect(pending).resolves.toEqual({
      sessionId: 's',
      runId: 'r',
      items: [],
    });
    await deferred.readRunItems({ runId: 'r2', userRef: JANE });
    expect(calls).toEqual([
      { runId: 'r', userRef: JANE },
      { runId: 'r2', userRef: JANE },
    ]);
  });
});
