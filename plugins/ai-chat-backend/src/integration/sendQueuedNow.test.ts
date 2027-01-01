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

import {
  say,
  waitForAbort,
  type ScriptedStep,
} from '@kwkevinchan/ai-chat-harness/testing';
import request from 'supertest';
import { until } from './__testUtils__';
import {
  httpRoutes,
  JANE,
  MALLORY,
  principal,
  type World,
  write,
} from './__testUtils__/httpRoutes';

describe('send now (POST /sessions/:id/queue/:queuedId/send-now)', () => {
  let world: World;
  const { as, backend, newSession } = httpRoutes(created => {
    world = created;
  });

  const status = async (runId: string) => (await world.runRow(runId))?.status;
  const userTexts = async (sessionId: string) =>
    (await world.items.read(sessionId))
      .filter(item => item.kind === 'user_message')
      .map(item => (item as { text: string }).text);
  const queuedTexts = async (sessionId: string) =>
    (await world.queue.list(sessionId)).map(message => message.text);

  /** A session with a run that goes on and two queued messages. */
  async function busy(script: ScriptedStep[]) {
    const b = backend(script);
    const id = await newSession(b);
    const handle = await b.useCases.sendMessage.execute({
      principal: await principal(JANE),
      sessionId: id,
      text: 'go',
    });
    const queue = async (text: string) =>
      (
        await as(JANE, request(b.app).post(`/sessions/${id}/queue`))
          .send({ text })
          .expect(201)
      ).body.id as string;
    return { b, id, runId: handle.runId, queue };
  }

  const sendNow = (
    b: ReturnType<typeof backend>,
    sessionId: string,
    queuedId: string,
    user = JANE,
  ) =>
    as(
      user,
      request(b.app).post(`/sessions/${sessionId}/queue/${queuedId}/send-now`),
    );

  it('stops the run that goes on and runs that message; the others stay queued', async () => {
    const { b, id, runId, queue } = await busy([waitForAbort, waitForAbort]);
    await queue('first');
    const second = await queue('second');

    const response = sendNow(b, id, second).then(res => res);
    await until(async () => (await userTexts(id)).includes('second'));

    expect(await status(runId)).toBe('cancelled');
    expect(await userTexts(id)).toEqual(['go', 'second']);
    expect(await queuedTexts(id)).toEqual(['first']);

    const next = await world.knex('runs').where({ status: 'running' }).first();
    await as(
      JANE,
      request(b.app).post(`/sessions/${id}/runs/${next.id}/cancel`),
    ).expect(202);
    expect((await response).status).toBe(200);
  });

  it('cancels a run that waits for an approval, and answers with the stream of the next one', async () => {
    const { b, id, runId, queue } = await busy([[write()], [say('Done')]]);
    const queued = await queue('instead');
    await until(async () => (await status(runId)) === 'waiting_approval');

    const res = await sendNow(b, id, queued).expect(200);

    expect(res.headers['x-vercel-ai-ui-message-stream']).toBe('v1');
    expect(res.text).toContain('Done');
    expect(await status(runId)).toBe('cancelled');
    expect(await userTexts(id)).toEqual(['go', 'instead']);
    expect(await queuedTexts(id)).toEqual([]);
  });

  it('starts the message of a paused queue', async () => {
    const { b, id, runId, queue } = await busy([waitForAbort, [say('Done')]]);
    await queue('first');
    const second = await queue('second');
    await as(
      JANE,
      request(b.app).post(`/sessions/${id}/runs/${runId}/cancel`),
    ).expect(202);
    await until(async () => (await status(runId)) === 'cancelled');

    await sendNow(b, id, second).expect(200);

    expect(await userTexts(id)).toContain('second');
  });

  it('refuses an unknown message, another user and a delegated caller, and leaves the run alone', async () => {
    const { b, id, runId, queue } = await busy([waitForAbort]);
    const first = await queue('first');

    const unknown = await sendNow(b, id, 'no-such-message').expect(404);
    expect(unknown.body.error.name).toBe('QueuedMessageNotFound');
    await sendNow(b, id, first, MALLORY).expect(404);
    await expect(
      b.useCases.sendQueuedNow.execute({
        principal: { ...(await principal(JANE)), delegated: true },
        sessionId: id,
        queuedId: first,
      }),
    ).rejects.toThrow('Delegated credentials');

    expect(await status(runId)).toBe('running');
    expect(await queuedTexts(id)).toEqual(['first']);
  });
});
