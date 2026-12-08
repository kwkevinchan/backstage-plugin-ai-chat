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

import type { ItemLog } from '@kwkevinchan/ai-chat-harness';
import { say } from '@kwkevinchan/ai-chat-harness/testing';
import { createWorld, jane } from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;

const SQL =
  'insert into "items" ("payload") values (\'{"kind":"user_message","text":"my private medical question"}\') - lock timeout';

/**
 * The reason of a failed audit event is the name of the error, never its
 * message: a database error carries the SQL with the text of the user in it
 * (D-14, D-37).
 */
describe('audit events of a failed write', () => {
  let world: World;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  beforeEach(async () => {
    world = await createWorld();
  });

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    await world.cleanup();
  });

  it('keeps the SQL and the message of the user out of run-start when the message cannot be stored', async () => {
    const b = world.backend([[say('never')]], {
      items: (inner: ItemLog): ItemLog => ({
        read: (...args) => inner.read(...args),
        latestPlanUpdate: (...args) => inner.latestPlanUpdate(...args),
        append: async () => {
          throw new Error(SQL);
        },
      }),
    });
    open.push(b.supervisor);
    const session = await world.newSession();

    await expect(
      b.useCases.sendMessage.execute({
        principal: jane,
        sessionId: session.id,
        text: 'my private medical question',
      }),
    ).rejects.toThrow('lock timeout');

    expect(world.audit.events).toMatchObject([
      { eventId: 'run-start', outcome: 'fail' },
    ]);
    expect(world.audit.failures).toEqual(['Error']);
    expect(JSON.stringify(world.audit.events)).not.toContain('medical');
  });
});
