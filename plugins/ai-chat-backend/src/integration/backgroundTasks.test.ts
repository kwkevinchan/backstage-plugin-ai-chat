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

import type { ActionsServiceAction } from '@backstage/backend-plugin-api/alpha';
import { callTool, say } from '@kwkevinchan/ai-chat-harness/testing';
import type { ExecutionPlan } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import request from 'supertest';
import { temporalAsyncTaskPreset } from '../config/asyncTaskPresets';
import { createWorld, drain, jane, mallory } from './__testUtils__';
import { createHarness, NOW_ISO, owner } from './__testUtils__/delegation';
import { httpRoutes, JANE } from './__testUtils__/httpRoutes';
import { ListBackgroundTasks } from '../application/backgroundTasks/ListBackgroundTasks';

type World = Awaited<ReturnType<typeof createWorld>>;

const SOURCE = {
  id: 'demo',
  ...temporalAsyncTaskPreset(),
  dispatchActions: ['demo:start'],
  statusAction: 'demo:status',
};

function register(world: World, status: () => Record<string, string>) {
  const action = (id: string, readOnly: boolean): ActionsServiceAction =>
    ({
      id,
      pluginId: 'demo',
      name: id.split(':')[1],
      title: id,
      description: id,
      schema: { input: { type: 'object' }, output: { type: 'object' } },
      attributes: { readOnly, destructive: !readOnly, idempotent: readOnly },
    } as ActionsServiceAction);
  world.actions.actions.push(
    action('demo:start', false),
    action('demo:status', true),
  );
  world.actions.invoke = async options => {
    if (options.id === 'demo:status') return { output: status() };
    return { output: { workflowId: 'wf-1', runId: 'run-1' } };
  };
}

describe('background tasks: async tasks', () => {
  let world: World;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  beforeEach(async () => {
    world = await createWorld();
  });

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    await world.cleanup();
  });

  it('indexes a task the model dispatched, follows its status, and only lists it for the owner', async () => {
    let status: Record<string, string> = { status: 'Running' };
    register(world, () => status);
    const a = world.backend(
      [
        [callTool('m1', 'demo:start', { workflowId: 'wf-1', args: {} })],
        [say('started')],
        [say('noted')],
      ],
      { asyncTasks: { sources: [SOURCE] } },
    );
    open.push(a.supervisor);
    const session = await world.newSession();
    const waiting = await drain(
      await a.useCases.sendMessage.execute({
        principal: jane,
        sessionId: session.id,
        text: 'Investigate the outage',
      }),
    );
    const callId = (
      waiting[waiting.length - 1] as {
        outcome: { pending: { callId: string }[] };
      }
    ).outcome.pending[0].callId;
    const decided = await a.useCases.decideApproval.execute({
      principal: jane,
      sessionId: session.id,
      callId,
      decision: 'allow',
    });
    await drain(decided.run!);

    const running = await a.useCases.listBackgroundTasks.execute({
      principal: jane,
    });
    expect(running.counts).toEqual({
      pendingConfirm: 0,
      running: 1,
      waitingApproval: 0,
      totalAttention: 1,
    });
    expect(running.items).toEqual([
      expect.objectContaining({
        kind: 'async_task',
        id: 'wf-1',
        sessionId: session.id,
        sessionTitle: expect.any(String),
        title: 'demo',
        status: 'running',
      }),
    ]);

    // The next turn writes a note about the task, which the index follows.
    status = { status: 'Running', summary: 'Halfway' };
    await drain(
      await a.useCases.sendMessage.execute({
        principal: jane,
        sessionId: session.id,
        text: 'And now?',
      }),
    );
    expect(
      (await a.useCases.listBackgroundTasks.execute({ principal: jane }))
        .items[0],
    ).toMatchObject({ asyncTask: { summary: 'Halfway' } });

    status = { status: 'Completed', summary: 'Done' };
    await a.useCases.readAsyncTask.execute({
      principal: jane,
      sessionId: session.id,
      taskId: 'wf-1',
    });
    const done = await a.useCases.listBackgroundTasks.execute({
      principal: jane,
      status: 'completed',
    });
    expect(done.items).toEqual([
      expect.objectContaining({
        status: 'completed',
        asyncTask: expect.objectContaining({ summary: 'Done' }),
      }),
    ]);
    // The counts do not follow the filter.
    expect(done.counts.totalAttention).toBe(0);
    expect(
      (
        await a.useCases.listBackgroundTasks.execute({
          principal: jane,
          status: 'running',
        })
      ).items,
    ).toEqual([]);

    const other = await a.useCases.listBackgroundTasks.execute({
      principal: mallory,
    });
    expect(other.items).toEqual([]);
    expect(other.counts.totalAttention).toBe(0);

    await world.knex('sessions').where({ id: session.id }).delete();
    expect(await world.knex('ai_chat_async_tasks')).toEqual([]);
  });
});

describe('GET /background-tasks', () => {
  const { backend } = httpRoutes();

  it('answers the signed-in user and refuses a bad query', async () => {
    const { app } = backend([]);
    const get = (query: string) =>
      request(app).get(`/background-tasks${query}`).set('Authorization', JANE);
    expect((await get('').expect(200)).body).toEqual({
      counts: {
        pendingConfirm: 0,
        running: 0,
        waitingApproval: 0,
        totalAttention: 0,
      },
      items: [],
    });
    await get('?status=waiting_approval&limit=100').expect(200);
    await get('?limit=101').expect(400);
    await get('?status=queued').expect(400);
  });
});

describe('background tasks: delegations', () => {
  const plan: ExecutionPlan = {
    goal: 'Inspect cluster',
    steps: [{ id: 'step-1', title: 'Check', dod: 'Checked', kind: 'agent' }],
    allowedTools: [],
    directWriteTools: [],
    budget: {
      maxTotalTokens: 1000,
      maxToolCalls: 5,
      maxSteps: 1,
      maxWallClockSeconds: 600,
    },
    ttlSeconds: 600,
  };

  it('lists drafts and delegations of the owner with live state, filtered and counted', async () => {
    const h = await createHarness();
    const { store, sessions, items, clock, service, wf } = h;
    const record = (
      id: string,
      ownerRef: string,
      status: 'running' | 'failed',
    ) =>
      store.createRecord({
        id,
        sessionId: 'sess-1',
        ownerRef,
        workflowId: `wf-${id}`,
        goal: id,
        approvalMode: 'manual',
        planJson: JSON.stringify(plan),
        status,
        usedTokens: 0,
        maxTotalTokens: 1000,
        toolCalls: 0,
        maxToolCalls: 5,
        executionMs: 0,
        circuitBreakerTripped: false,
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      });
    await record('waiting', owner.userRef, 'running');
    await record('failed', owner.userRef, 'failed');
    await record('foreign', 'user:default/mallory', 'running');
    wf.statuses.set('wf-waiting', {
      delegationId: 'waiting',
      owner: owner.userRef,
      status: 'waiting_approval',
      waitingForApproval: {
        stepId: 'step-1',
        title: 'Check',
        requestedAt: Date.parse(NOW_ISO),
        expiresAt: Date.parse(NOW_ISO) + 3600_000,
      },
      queuedForQuota: false,
      currentStepIndex: 0,
      totalSteps: 1,
      completedSteps: 0,
      failedSteps: 0,
      consecutiveFailures: 0,
      circuitBreakerTripped: false,
      usedTokens: 0,
      toolCalls: 0,
      executionMs: 0,
      planExpiresAt: Date.parse(NOW_ISO) + 600_000,
      appendedMessages: [],
      resultFinalized: false,
    });
    const draft = (id: string, ownerRef: string, expiresAt: string) =>
      store.createDraft({
        id,
        rootSessionId: 'sess-1',
        ownerRef,
        origin: 'user',
        planJson: JSON.stringify(plan),
        planHash: 'hash',
        status: 'awaiting_confirm',
        expiresAt,
        createdAt: NOW_ISO,
      });
    const later = new Date(clock.now().getTime() + 3600_000).toISOString();
    await draft('open', owner.userRef, later);
    await draft('expired', owner.userRef, '2000-01-01T00:00:00.000Z');
    await draft('foreign', 'user:default/mallory', later);

    const list = new ListBackgroundTasks({
      sessions,
      access: { canReadSession: async () => true } as never,
      items,
      clock,
      delegations: service,
    });
    const all = await list.execute({ principal: owner });
    expect(all.items.map(item => [item.id, item.status])).toEqual([
      ['waiting', 'waiting_approval'],
      ['open', 'pending_confirm'],
      ['failed', 'failed'],
    ]);
    expect(all.counts).toEqual({
      pendingConfirm: 1,
      running: 0,
      waitingApproval: 1,
      totalAttention: 2,
    });
    expect(all.items[0]).toMatchObject({
      delegation: { waitingForApproval: { stepId: 'step-1' } },
    });

    const failed = await list.execute({ principal: owner, status: 'failed' });
    expect(failed.items.map(item => item.id)).toEqual(['failed']);
    expect(failed.counts).toEqual(all.counts);
    expect(
      (await list.execute({ principal: owner, limit: 1 })).items,
    ).toHaveLength(1);

    const denied = new ListBackgroundTasks({
      sessions,
      access: { canReadSession: async () => false } as never,
      items,
      clock,
      delegations: service,
    });
    expect((await denied.execute({ principal: owner })).items).toEqual([]);
    await h.db.destroy();
  });
});
