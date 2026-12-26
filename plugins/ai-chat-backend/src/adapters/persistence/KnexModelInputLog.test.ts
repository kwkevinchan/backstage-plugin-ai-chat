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

import { LeaseLost, type StepModelInput } from '@kwkevinchan/ai-chat-harness';
import { NEW_SESSION, createPersistence } from './__testUtils__';

const tool = {
  id: 'catalog:read',
  description: 'Reads an entity',
  inputSchema: { type: 'object' },
  schemaHash: 'hash',
  readOnly: true,
};

const input = (step: number, partial: Partial<StepModelInput> = {}) =>
  ({
    step,
    system: 'You are a helpful agent.',
    instructions: [],
    tools: [tool],
    layout: {
      items: [[1, step]],
      omitted: [],
      earlierOmitted: false,
      shortened: [],
      imagesLeftOut: [],
      images: false,
    },
    ...partial,
  } as StepModelInput);

describe('KnexModelInputLog', () => {
  let p: Awaited<ReturnType<typeof createPersistence>>;

  beforeEach(async () => {
    p = await createPersistence();
  });

  afterEach(async () => {
    await p.cleanup();
  });

  async function running() {
    const session = await p.sessions.create(NEW_SESSION);
    const run = await p.runs.start(session.id);
    return { session, run, fence: run.fence };
  }

  it('reads back the records of a run by step, with their parts', async () => {
    const { session, run, fence } = await running();
    await p.modelInputs.record(
      session.id,
      input(2, { provided: 'Context from "user": jane' }),
      fence,
    );
    await p.modelInputs.record(
      session.id,
      input(1, { instructions: ['Skills: none'] }),
      fence,
    );

    expect(await p.modelInputs.listOfRun(session.id, run.id)).toEqual([
      {
        ...input(1, { instructions: ['Skills: none'] }),
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        ...input(2, { provided: 'Context from "user": jane' }),
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
  });

  it('stores a system prompt, the instructions and the tools once per session', async () => {
    const { session, fence } = await running();
    await p.modelInputs.record(session.id, input(1), fence);
    await p.modelInputs.record(session.id, input(2), fence);
    await p.modelInputs.record(
      session.id,
      input(3, { instructions: ['Write the plan first.'] }),
      fence,
    );
    const parts = await p.knex('model_input_parts').where({
      session_id: session.id,
    });
    expect(parts.map(part => part.kind).sort()).toEqual([
      'instructions',
      'instructions',
      'system',
      'tools',
    ]);
    expect(
      await p.knex('model_inputs').where({ session_id: session.id }),
    ).toHaveLength(3);

    // Another session keeps its own copy.
    const other = await running();
    await p.modelInputs.record(other.session.id, input(1), other.fence);
    expect(
      await p.knex('model_input_parts').where({ session_id: other.session.id }),
    ).toHaveLength(3);
  });

  it('keeps the last record of a step that is written again', async () => {
    const { session, run, fence } = await running();
    await p.modelInputs.record(session.id, input(1), fence);
    await p.modelInputs.record(
      session.id,
      input(1, { provided: 'the second time' }),
      fence,
    );
    const records = await p.modelInputs.listOfRun(session.id, run.id);
    expect(records.map(record => record.provided)).toEqual(['the second time']);
  });

  it('refuses a fence that does not hold the lease, or a run of another session, and writes nothing', async () => {
    const { session, run, fence } = await running();
    await expect(
      p.modelInputs.record(session.id, input(1), {
        ...fence,
        leaseOwner: 'another backend',
      }),
    ).rejects.toBeInstanceOf(LeaseLost);
    const other = await p.sessions.create(NEW_SESSION);
    await expect(
      p.modelInputs.record(other.id, input(1), fence),
    ).rejects.toBeInstanceOf(LeaseLost);
    await p.runs.transition(run.id, 'completed', {
      leaseOwner: fence.leaseOwner,
    });
    await expect(
      p.modelInputs.record(session.id, input(1), fence),
    ).rejects.toBeInstanceOf(LeaseLost);
    expect(await p.knex('model_inputs')).toEqual([]);
    expect(await p.knex('model_input_parts')).toEqual([]);
  });

  it('reads no record of a run through another session', async () => {
    const { session, run, fence } = await running();
    await p.modelInputs.record(session.id, input(1), fence);
    const other = await p.sessions.create(NEW_SESSION);
    expect(await p.modelInputs.listOfRun(other.id, run.id)).toEqual([]);
  });

  it('deletes the records and their parts with the session, and with an expired one', async () => {
    const deleted = await running();
    await p.modelInputs.record(deleted.session.id, input(1), deleted.fence);
    await p.runs.transition(deleted.run.id, 'completed', {
      leaseOwner: deleted.fence.leaseOwner,
    });
    const expired = await running();
    await p.modelInputs.record(expired.session.id, input(1), expired.fence);
    await p.runs.transition(expired.run.id, 'completed', {
      leaseOwner: expired.fence.leaseOwner,
    });
    const kept = await running();
    await p.modelInputs.record(kept.session.id, input(1), kept.fence);

    await p.sessions.delete(deleted.session.id);
    await p
      .knex('sessions')
      .where({ id: expired.session.id })
      .update({ updated_at: '2020-01-01T00:00:00.000Z' });
    expect(
      await p.sessions.purgeExpired(new Date('2025-01-01T00:00:00.000Z')),
    ).toBe(1);

    for (const gone of [deleted, expired]) {
      expect(
        await p.knex('model_inputs').where({ session_id: gone.session.id }),
      ).toEqual([]);
      expect(
        await p
          .knex('model_input_parts')
          .where({ session_id: gone.session.id }),
      ).toEqual([]);
    }
    expect(
      await p.modelInputs.listOfRun(kept.session.id, kept.run.id),
    ).toHaveLength(1);
  });

  it('persists and restores optional boundaryNonce while keeping records without it compatible', async () => {
    const { session, run, fence } = await running();
    await p.modelInputs.record(
      session.id,
      input(1, { boundaryNonce: 'nonce-1234' }),
      fence,
    );
    await p.modelInputs.record(session.id, input(2), fence);

    const stored = await p.modelInputs.listOfRun(session.id, run.id);
    expect(stored).toHaveLength(2);
    expect(stored[0].boundaryNonce).toBe('nonce-1234');
    expect(stored[0].layout).not.toHaveProperty('boundaryNonce');
    expect(stored[1].boundaryNonce).toBeUndefined();
    expect(stored[1]).not.toHaveProperty('boundaryNonce');
  });
});
