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
import {
  LeaseLost,
  type Item,
  type JsonObject,
} from '@kwkevinchan/ai-chat-harness';
import {
  ASYNC_TASK_CONTRACT_VERSION,
  ASYNC_TASK_KIND,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { say } from '@kwkevinchan/ai-chat-harness/testing';
import { AsyncTaskToolGateway } from '../adapters/asyncTasks/AsyncTaskToolGateway';
import { asyncTaskContextProvider } from '../adapters/asyncTasks/syncSessionTasks';
import { dispatchAuth } from '../adapters/tokenExchange/context';
import {
  encodeAsyncTaskNote,
  latestAsyncTask,
} from '../application/asyncTasks/asyncTaskNotes';
import { ReadAsyncTask } from '../application/asyncTasks/ReadAsyncTask';
import { ReauthAsyncTask } from '../application/asyncTasks/ReauthAsyncTask';
import { StartAsyncTask } from '../application/asyncTasks/StartAsyncTask';
import { withoutChatFields } from '../adapters/asyncTasks/dispatchInput';
import { temporalAsyncTaskPreset } from '../config/asyncTaskPresets';
import { DirectStartRejected } from '../domain';
import { createWorld, drain, jane } from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;

function makeDeepNestedObject(depth: number): Record<string, unknown> {
  let current: Record<string, unknown> = { leaf: 'ok' };
  for (let i = 0; i < depth; i += 1) {
    current = { nested: current };
  }
  return current;
}

function makeDirectSource(
  id: string,
  dispatchAction: string,
  statusAction: string,
) {
  return {
    id,
    ...temporalAsyncTaskPreset(),
    dispatchActions: [dispatchAction],
    statusAction,
    refresh: {
      ...temporalAsyncTaskPreset().refresh,
      timeoutMs: 400,
    },
    directStart: {
      title: `Run ${id}`,
      inputSchema: {
        type: 'object',
        properties: {
          workflowId: { type: 'string' },
          args: {},
          payload: {},
        },
      },
      dispatchAction,
    },
  };
}

function registerActions(world: World) {
  const mk = (id: string, readOnly: boolean): ActionsServiceAction =>
    ({
      id,
      pluginId: id.split(':')[0],
      name: id.split(':')[1],
      title: id,
      description: id,
      schema: { input: { type: 'object' }, output: { type: 'object' } },
      attributes: { readOnly, destructive: !readOnly, idempotent: readOnly },
    } as ActionsServiceAction);
  world.actions.actions.push(
    mk('demo:start', false),
    mk('demo:status', true),
    mk('other:start', false),
    mk('other:status', true),
  );
}

describe('async tasks full journey: lease heartbeat, audit coverage, state projection, reauth, and deep-nesting guard', () => {
  let world: World;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    await world?.cleanup();
  });

  function backend(...args: Parameters<World['backend']>) {
    const b = world.backend(...args);
    open.push(b.supervisor);
    return b;
  }

  describe('StartAsyncTask lease heartbeat, abort alignment, and audit coverage', () => {
    it('renews lease via periodic heartbeat past leaseSeconds, completes cleanly, and emits tool-call-invoke + async-task-dispatch audits once each', async () => {
      world = await createWorld({
        leaseSeconds: 2,
        limits: { toolTimeoutSeconds: 10 },
      });
      registerActions(world);

      const source = makeDirectSource('demo', 'demo:start', 'demo:status');
      let heartbeatCount = 0;
      world.actions.invoke = async opts => {
        if (opts.id === 'demo:start') {
          // Advance the fake clock past leaseSeconds (2s -> 3s -> 4s) while
          // real-time heartbeats fire every 25ms, proving lease renewal keeps
          // the lease alive past its initial TTL.
          await new Promise(resolve => setTimeout(resolve, 40));
          world.clock.advance(1500);
          await new Promise(resolve => setTimeout(resolve, 40));
          world.clock.advance(1500);
          await new Promise(resolve => setTimeout(resolve, 40));
          return {
            output: {
              workflowId: 'wf-long-lease',
              runId: 'run-long-1',
              namespace: 'default',
            },
          };
        }
        throw new Error(`unexpected ${opts.id}`);
      };

      const b = backend([], {
        heartbeatMs: 25,
        asyncTasks: { sources: [source] },
      });
      // Spy on runs.heartbeat via StartAsyncTask's host wiring by wrapping the
      // underlying KnexRunRepository heartbeat on the world? Instead, verify
      // directly on a real host AND count heartbeats via a StartAsyncTask wrapper.
      const session = await world.newSession();
      const origStart = b.useCases.startAsyncTask;
      const runsRef = (
        origStart as unknown as {
          deps: {
            runs: { heartbeat: (...args: unknown[]) => Promise<unknown> };
          };
        }
      ).deps.runs;
      const origHeartbeat = runsRef.heartbeat.bind(runsRef);
      runsRef.heartbeat = async (...args: unknown[]) => {
        heartbeatCount += 1;
        return origHeartbeat(...args);
      };

      const result = await b.useCases.startAsyncTask.execute({
        principal: jane,
        sessionId: session.id,
        sourceId: 'demo',
        input: { workflowId: 'wf-long-lease' },
      });

      expect(result.task?.taskId).toBe('wf-long-lease');
      expect(result.error).toBeUndefined();
      expect(heartbeatCount).toBeGreaterThanOrEqual(2);

      // Audit coverage: exactly 1 tool-call-invoke + 1 async-task-dispatch (both success).
      const toolInvokeAudits = world.audit.events.filter(
        e => e.eventId === 'tool-call-invoke',
      );
      const dispatchAudits = world.audit.events.filter(
        e => e.eventId === 'async-task-dispatch',
      );
      expect(toolInvokeAudits).toHaveLength(1);
      expect(toolInvokeAudits[0]).toMatchObject({
        eventId: 'tool-call-invoke',
        toolId: 'demo:start',
        readOnly: false,
        outcome: 'success',
      });
      expect(dispatchAudits).toHaveLength(1);
      expect(dispatchAudits[0]).toMatchObject({
        eventId: 'async-task-dispatch',
        toolId: 'demo:start',
        taskId: 'wf-long-lease',
        outcome: 'success',
      });
    });

    it('aborts dispatch when exceeding true toolTimeoutSeconds', async () => {
      world = await createWorld({
        leaseSeconds: 30,
        limits: { toolTimeoutSeconds: 1 },
      });
      registerActions(world);
      const source = makeDirectSource('demo', 'demo:start', 'demo:status');
      const b = backend([], {
        heartbeatMs: 200,
        asyncTasks: { sources: [source] },
      });
      const session = await world.newSession();

      let aborted = false;
      const slowGateway = {
        list: async () => [
          {
            id: 'demo:start',
            description: 'start',
            inputSchema: { type: 'object' },
            schemaHash: 'h1',
            readOnly: false,
          },
        ],
        validate: async () => ({ valid: true as const }),
        execute: async (
          _call: unknown,
          _ctx: unknown,
          opts: { signal: AbortSignal },
        ) => {
          await new Promise<void>((_resolve, reject) => {
            opts.signal.addEventListener('abort', () => {
              aborted = true;
              reject(new Error('tool timed out'));
            });
          });
          return { status: 'ok' as const, output: {} };
        },
      };

      const startUseCase = new StartAsyncTask({
        sessions: world.sessions,
        access: { canReadSession: async () => true },
        runs: (b.useCases.startAsyncTask as unknown as { deps: { runs: any } })
          .deps.runs,
        items: world.items,
        tools: slowGateway,
        agents: { policy: async () => ({}) } as never,
        sources: [source],
        dispatchAuth,
        cleanInput: withoutChatFields,
        clock: world.clock,
        ids: { next: () => `call-${Math.random().toString(36).slice(2, 8)}` },
        supervisor: b.supervisor,
        logger: b.logger,
        settings: {
          limits: {
            maxSteps: 5,
            maxToolCallsPerRun: 10,
            runTimeoutSeconds: 60,
            maxToolCallsPerStep: 4,
            readConcurrency: 2,
            toolTimeoutSeconds: 1,
          },
          budget: {
            tokenBudget: 10000,
            keepRecentSteps: 2,
            maxImageBytesPerInput: 1000,
            tokensPerImage: 100,
          },
        },
        heartbeatMs: 200,
      });

      await expect(
        startUseCase.execute({
          principal: jane,
          sessionId: session.id,
          sourceId: 'demo',
          input: { workflowId: 'wf-timeout' },
        }),
      ).rejects.toThrow('tool timed out');
      expect(aborted).toBe(true);
    });

    it('immediately aborts dispatch on heartbeat cancelRequested=true or LeaseLost', async () => {
      world = await createWorld({ limits: { toolTimeoutSeconds: 30 } });
      registerActions(world);
      const source = makeDirectSource('demo', 'demo:start', 'demo:status');
      const b = backend([], { asyncTasks: { sources: [source] } });

      // Case 1: cancelRequested -> abort signal fires & run transitions to cancelled
      const session1 = await world.newSession();
      const runs1 = (
        b.useCases.startAsyncTask as unknown as { deps: { runs: any } }
      ).deps.runs;
      let executeEntered1 = false;
      let signalAborted1 = false;
      const cancelRuns = {
        ...runs1,
        start: runs1.start.bind(runs1),
        transition: runs1.transition.bind(runs1),
        heartbeat: async () => ({ cancelRequested: executeEntered1 }),
      };
      const start1 = new StartAsyncTask({
        sessions: world.sessions,
        access: { canReadSession: async () => true },
        runs: cancelRuns,
        items: world.items,
        tools: {
          list: async () => [
            {
              id: 'demo:start',
              description: 'start',
              inputSchema: { type: 'object' },
              schemaHash: 'h1',
              readOnly: false,
            },
          ],
          validate: async () => ({ valid: true as const }),
          execute: async (_c, _ctx, opts) => {
            executeEntered1 = true;
            await new Promise<void>((_res, rej) => {
              if (opts.signal.aborted) {
                signalAborted1 = true;
                rej(new Error('aborted by cancel'));
                return;
              }
              opts.signal.addEventListener('abort', () => {
                signalAborted1 = true;
                rej(new Error('aborted by cancel'));
              });
            });
            return { status: 'ok' as const, output: {} };
          },
        },
        agents: { policy: async () => ({}) } as never,
        sources: [source],
        dispatchAuth,
        cleanInput: withoutChatFields,
        clock: world.clock,
        ids: { next: () => `call-${Math.random().toString(36).slice(2, 8)}` },
        supervisor: b.supervisor,
        logger: b.logger,
        settings: (
          b.useCases.startAsyncTask as unknown as { deps: { settings: any } }
        ).deps.settings,
        heartbeatMs: 15,
      });

      await expect(
        start1.execute({
          principal: jane,
          sessionId: session1.id,
          sourceId: 'demo',
          input: { workflowId: 'wf-cancel' },
        }),
      ).rejects.toThrow();
      expect(signalAborted1).toBe(true);
      const runRow1 = await world
        .knex('runs')
        .where({ session_id: session1.id })
        .first('status');
      expect(runRow1?.status).toBe('cancelled');

      // Case 2: LeaseLost during heartbeat -> abort signal fires & LeaseLost propagates without overwriting run
      const session2 = await world.newSession();
      let executeEntered2 = false;
      let signalAborted2 = false;
      const lostRuns = {
        ...runs1,
        start: runs1.start.bind(runs1),
        transition: jest.fn(runs1.transition.bind(runs1)),
        heartbeat: async () => {
          if (executeEntered2) {
            throw new LeaseLost('lost-lease-run');
          }
          return { cancelRequested: false };
        },
      };
      const start2 = new StartAsyncTask({
        sessions: world.sessions,
        access: { canReadSession: async () => true },
        runs: lostRuns,
        items: world.items,
        tools: {
          list: async () => [
            {
              id: 'demo:start',
              description: 'start',
              inputSchema: { type: 'object' },
              schemaHash: 'h1',
              readOnly: false,
            },
          ],
          validate: async () => ({ valid: true as const }),
          execute: async (_c, _ctx, opts) => {
            executeEntered2 = true;
            await new Promise<void>((_res, rej) => {
              if (opts.signal.aborted) {
                signalAborted2 = true;
                rej(new Error('aborted by lease loss'));
                return;
              }
              opts.signal.addEventListener('abort', () => {
                signalAborted2 = true;
                rej(new Error('aborted by lease loss'));
              });
            });
            return { status: 'ok' as const, output: {} };
          },
        },
        agents: { policy: async () => ({}) } as never,
        sources: [source],
        dispatchAuth,
        cleanInput: withoutChatFields,
        clock: world.clock,
        ids: { next: () => `call-${Math.random().toString(36).slice(2, 8)}` },
        supervisor: b.supervisor,
        logger: b.logger,
        settings: (
          b.useCases.startAsyncTask as unknown as { deps: { settings: any } }
        ).deps.settings,
        heartbeatMs: 15,
      });

      await expect(
        start2.execute({
          principal: jane,
          sessionId: session2.id,
          sourceId: 'demo',
          input: { workflowId: 'wf-lost' },
        }),
      ).rejects.toBeInstanceOf(LeaseLost);
      expect(signalAborted2).toBe(true);
      expect(lostRuns.transition).not.toHaveBeenCalled();
    });

    it('does not invoke tools.execute when heartbeat reports cancelRequested=true or LeaseLost before dispatch starts', async () => {
      world = await createWorld({ limits: { toolTimeoutSeconds: 30 } });
      registerActions(world);
      const source = makeDirectSource('demo', 'demo:start', 'demo:status');
      const b = backend([], { asyncTasks: { sources: [source] } });
      const baseRuns = (
        b.useCases.startAsyncTask as unknown as { deps: { runs: any } }
      ).deps.runs;
      const baseSettings = (
        b.useCases.startAsyncTask as unknown as { deps: { settings: any } }
      ).deps.settings;

      const delayedItems = {
        read: world.items.read.bind(world.items),
        latestPlanUpdate: world.items.latestPlanUpdate.bind(world.items),
        append: async (
          ...args: Parameters<typeof world.items.append>
        ): ReturnType<typeof world.items.append> => {
          await new Promise(resolve => setTimeout(resolve, 40));
          return world.items.append(...args);
        },
      };

      // Case 1: cancelRequested before tools.execute
      const session1 = await world.newSession();
      const execute1 = jest.fn(async () => ({
        status: 'ok' as const,
        output: {},
      }));
      const start1 = new StartAsyncTask({
        sessions: world.sessions,
        access: { canReadSession: async () => true },
        runs: {
          ...baseRuns,
          start: baseRuns.start.bind(baseRuns),
          transition: baseRuns.transition.bind(baseRuns),
          heartbeat: async () => ({ cancelRequested: true }),
        },
        items: delayedItems,
        tools: {
          list: async () => [
            {
              id: 'demo:start',
              description: 'start',
              inputSchema: { type: 'object' },
              schemaHash: 'h1',
              readOnly: false,
            },
          ],
          validate: async () => ({ valid: true as const }),
          execute: execute1,
        },
        agents: { policy: async () => ({}) } as never,
        sources: [source],
        dispatchAuth,
        cleanInput: withoutChatFields,
        clock: world.clock,
        ids: { next: () => `call-${Math.random().toString(36).slice(2, 8)}` },
        supervisor: b.supervisor,
        logger: b.logger,
        settings: baseSettings,
        heartbeatMs: 10,
      });

      await expect(
        start1.execute({
          principal: jane,
          sessionId: session1.id,
          sourceId: 'demo',
          input: { workflowId: 'wf-early-cancel' },
        }),
      ).rejects.toThrow('The run was cancelled.');
      expect(execute1).not.toHaveBeenCalled();
      const runRow1 = await world
        .knex('runs')
        .where({ session_id: session1.id })
        .first('status');
      expect(runRow1?.status).toBe('cancelled');

      // Case 2: LeaseLost before tools.execute
      const session2 = await world.newSession();
      const execute2 = jest.fn(async () => ({
        status: 'ok' as const,
        output: {},
      }));
      const transition2 = jest.fn(baseRuns.transition.bind(baseRuns));
      const start2 = new StartAsyncTask({
        sessions: world.sessions,
        access: { canReadSession: async () => true },
        runs: {
          ...baseRuns,
          start: baseRuns.start.bind(baseRuns),
          transition: transition2,
          heartbeat: async () => {
            throw new LeaseLost('early-lost-lease');
          },
        },
        items: delayedItems,
        tools: {
          list: async () => [
            {
              id: 'demo:start',
              description: 'start',
              inputSchema: { type: 'object' },
              schemaHash: 'h1',
              readOnly: false,
            },
          ],
          validate: async () => ({ valid: true as const }),
          execute: execute2,
        },
        agents: { policy: async () => ({}) } as never,
        sources: [source],
        dispatchAuth,
        cleanInput: withoutChatFields,
        clock: world.clock,
        ids: { next: () => `call-${Math.random().toString(36).slice(2, 8)}` },
        supervisor: b.supervisor,
        logger: b.logger,
        settings: baseSettings,
        heartbeatMs: 10,
      });

      await expect(
        start2.execute({
          principal: jane,
          sessionId: session2.id,
          sourceId: 'demo',
          input: { workflowId: 'wf-early-lost' },
        }),
      ).rejects.toBeInstanceOf(LeaseLost);
      expect(execute2).not.toHaveBeenCalled();
      expect(transition2).not.toHaveBeenCalled();
    });
  });

  describe('state projection invariants across ReadAsyncTask, ReauthAsyncTask, and syncSessionTasks', () => {
    it('ignores older completion notes after same-taskId re-dispatch, isolates cross-sourceId same taskId, and handles out-of-order notes consistently', async () => {
      const sourceA = makeDirectSource('demo', 'demo:start', 'demo:status');
      const sourceB = makeDirectSource('other', 'other:start', 'other:status');

      const items: Item[] = [
        // Dispatch #1 of (demo, task-1) at seq 1-2
        {
          seq: 1,
          kind: 'tool_call',
          sessionId: 's1',
          runId: 'r1',
          callId: 'c1',
          toolId: 'demo:start',
          input: {},
          schemaHash: 'h',
          policy: 'ask',
          readOnly: false,
          step: 0,
          position: 0,
          createdAt: '2026-01-01T00:00:01.000Z',
        },
        {
          seq: 2,
          kind: 'tool_result',
          sessionId: 's1',
          runId: 'r1',
          callId: 'c1',
          status: 'ok',
          output: {
            version: ASYNC_TASK_CONTRACT_VERSION,
            kind: ASYNC_TASK_KIND,
            sourceId: 'demo',
            taskId: 'task-1',
            status: 'working',
            sessionId: 's1',
            startedAt: '2026-01-01T00:00:01.000Z',
            updatedAt: '2026-01-01T00:00:01.000Z',
            requestedBy: jane.userRef,
            ids: {
              workflowId: 'task-1',
              runId: 'run-old',
              namespace: 'default',
            },
          },
          createdAt: '2026-01-01T00:00:02.000Z',
        },
        // Completion note for dispatch #1 at seq 3
        {
          seq: 3,
          kind: 'note',
          sessionId: 's1',
          runId: 'r1',
          text: encodeAsyncTaskNote({
            v: 1,
            sourceId: 'demo',
            taskId: 'task-1',
            status: 'completed',
            summary: 'old run finished',
            at: '2026-01-01T00:00:03.000Z',
          }),
          createdAt: '2026-01-01T00:00:03.000Z',
        },
        // Dispatch of (other, task-1) at seq 4-5 (SAME taskId, DIFFERENT sourceId!)
        {
          seq: 4,
          kind: 'tool_call',
          sessionId: 's1',
          runId: 'r2',
          callId: 'c2',
          toolId: 'other:start',
          input: {},
          schemaHash: 'h',
          policy: 'ask',
          readOnly: false,
          step: 0,
          position: 0,
          createdAt: '2026-01-01T00:00:04.000Z',
        },
        {
          seq: 5,
          kind: 'tool_result',
          sessionId: 's1',
          runId: 'r2',
          callId: 'c2',
          status: 'ok',
          output: {
            version: ASYNC_TASK_CONTRACT_VERSION,
            kind: ASYNC_TASK_KIND,
            sourceId: 'other',
            taskId: 'task-1',
            status: 'working',
            sessionId: 's1',
            startedAt: '2026-01-01T00:00:04.000Z',
            updatedAt: '2026-01-01T00:00:04.000Z',
            requestedBy: jane.userRef,
            ids: {
              workflowId: 'task-1',
              runId: 'run-other',
              namespace: 'other-ns',
            },
          },
          createdAt: '2026-01-01T00:00:05.000Z',
        },
        // Re-dispatch #2 of (demo, task-1) at seq 6-7 (status running, new runId)
        {
          seq: 6,
          kind: 'tool_call',
          sessionId: 's1',
          runId: 'r3',
          callId: 'c3',
          toolId: 'demo:start',
          input: {},
          schemaHash: 'h',
          policy: 'ask',
          readOnly: false,
          step: 0,
          position: 0,
          createdAt: '2026-01-01T00:00:06.000Z',
        },
        {
          seq: 7,
          kind: 'tool_result',
          sessionId: 's1',
          runId: 'r3',
          callId: 'c3',
          status: 'ok',
          output: {
            version: ASYNC_TASK_CONTRACT_VERSION,
            kind: ASYNC_TASK_KIND,
            sourceId: 'demo',
            taskId: 'task-1',
            status: 'working',
            sessionId: 's1',
            startedAt: '2026-01-01T00:00:06.000Z',
            updatedAt: '2026-01-01T00:00:06.000Z',
            requestedBy: jane.userRef,
            ids: {
              workflowId: 'task-1',
              runId: 'run-new',
              namespace: 'default',
            },
          },
          createdAt: '2026-01-01T00:00:07.000Z',
        },
        // Out-of-order notes for (other, task-1): seq 9 appears BEFORE seq 8 in array
        {
          seq: 9,
          kind: 'note',
          sessionId: 's1',
          runId: 'r3',
          text: encodeAsyncTaskNote({
            v: 1,
            sourceId: 'other',
            taskId: 'task-1',
            status: 'completed',
            summary: 'other final',
            at: '2026-01-01T00:00:09.000Z',
          }),
          createdAt: '2026-01-01T00:00:09.000Z',
        },
        {
          seq: 8,
          kind: 'note',
          sessionId: 's1',
          runId: 'r3',
          text: encodeAsyncTaskNote({
            v: 1,
            sourceId: 'other',
            taskId: 'task-1',
            status: 'working',
            summary: 'other stale',
            at: '2026-01-01T00:00:08.000Z',
          }),
          createdAt: '2026-01-01T00:00:08.000Z',
        },
      ];

      // 1. latestAsyncTask for task-1 selects latest snapshot (demo @ seq 7, status running)
      //    and ignores BOTH the old seq 3 demo note AND the seq 9 other-source note!
      const latestDefault = latestAsyncTask(items, 'task-1');
      expect(latestDefault?.sourceId).toBe('demo');
      expect(latestDefault?.status).toBe('working');
      expect(latestDefault?.ids?.runId).toBe('run-new');

      // Filtering by sourceId='other' gets other @ seq 5 with seq 9 note (NOT overwritten by out-of-order seq 8).
      const latestOther = latestAsyncTask(items, 'task-1', {
        sourceId: 'other',
      });
      expect(latestOther?.sourceId).toBe('other');
      expect(latestOther?.status).toBe('completed');
      expect(latestOther?.summary).toBe('other final');

      // 2. ReadAsyncTask sees the exact same view (demo, running, run-new).
      const readTask = new ReadAsyncTask({
        sessions: {
          get: async () => ({
            id: 's1',
            ownerRef: jane.userRef,
            agentId: 'default',
            enabledToolsets: [],
            createdAt: '',
            updatedAt: '',
          }),
        } as never,
        shares: { listBySession: async () => [] } as never,
        access: { canReadSession: async () => true } as never,
        items: { read: async () => items } as never,
        clock: { now: () => new Date('2026-01-01T00:00:10.000Z') },
      });
      const readRes = await readTask.execute({
        principal: jane,
        sessionId: 's1',
        taskId: 'task-1',
      });
      expect(readRes.sourceId).toBe('demo');
      expect(readRes.status).toBe('working');
      expect(readRes.ids?.runId).toBe('run-new');

      // 3. ReauthAsyncTask signals the NEW runId ('run-new'), NOT 'run-old' or 'run-other'.
      const signaled: Array<{ runId: string; namespace: string }> = [];
      const reauth = new ReauthAsyncTask({
        sessions: {
          get: async () => ({
            id: 's1',
            ownerRef: jane.userRef,
            agentId: 'default',
            enabledToolsets: [],
            createdAt: '',
            updatedAt: '',
          }),
        } as never,
        access: { canReadSession: async () => true },
        items: { read: async () => items } as never,
        dispatchAuth,
        tokenExchange: {
          enabled: true,
          encryptionKey: Buffer.alloc(32, 1),
          ticketTtlSeconds: 300,
        },
        exchange: {
          exchange: async () => ({ accessToken: 'fresh-access' }),
        },
        signaler: {
          signal: async input => {
            signaled.push({
              runId: input.runId,
              namespace: input.namespace,
            });
          },
        },
        encrypt: () => 'sealed-ticket',
        clock: { now: () => new Date('2026-01-01T00:00:10.000Z') },
        logger: { info() {}, warn() {}, error() {} },
      });
      await dispatchAuth.run(
        {
          idpToken: 'idp-token-1',
          trigger: 'user',
          sessionId: 's1',
          userRef: jane.userRef,
        },
        () =>
          reauth.execute({
            principal: jane,
            sessionId: 's1',
            taskId: 'task-1',
          }),
      );
      expect(signaled).toEqual([{ runId: 'run-new', namespace: 'default' }]);

      // 4. syncSessionTasks keeps BOTH (demo, task-1)=running AND (other, task-1)=completed independently,
      //    only refreshing the non-terminal demo task!
      const refreshedSnapshots: Array<{ sourceId: string; runId?: string }> =
        [];
      const provider = asyncTaskContextProvider({
        gateway: {
          refresh: async ({
            snapshot,
          }: {
            snapshot: { sourceId: string; ids?: { runId?: string } };
          }) => {
            refreshedSnapshots.push({
              sourceId: snapshot.sourceId,
              runId: snapshot.ids?.runId,
            });
            return snapshot;
          },
        } as never,
        items: { read: async () => items, append: async () => [] } as never,
        runs: { get: async () => ({ status: 'completed' }) } as never,
        sources: [sourceA, sourceB],
        logger: { info() {}, warn() {}, error() {} },
        now: () => new Date('2026-01-01T00:00:10.000Z'),
      });

      const contextText = await provider.provide({
        sessionId: 's1',
        runId: 'r4',
        step: 1,
        principal: jane,
        signal: new AbortController().signal,
      } as never);

      // Only the non-terminal re-dispatched (demo, task-1, run-new) is refreshed;
      // (other, task-1) is already completed at seq 9 so not refreshed.
      expect(refreshedSnapshots).toEqual([
        { sourceId: 'demo', runId: 'run-new' },
      ]);
      expect(contextText).toContain('"sourceId":"demo"');
      expect(contextText).toContain('"status":"working"');
      expect(contextText).toContain('"sourceId":"other"');
      expect(contextText).toContain('"status":"completed"');
      expect(contextText).toContain('other final');
    });

    it('runs full reauth -> status refresh -> result continuation into next model turn', async () => {
      world = await createWorld();
      registerActions(world);
      const source = makeDirectSource('demo', 'demo:start', 'demo:status');
      let remoteStatus: JsonObject = {
        status: 'Running',
        summary: 'Waiting for sign-in',
        awaited: 'reauth',
      };
      const signaled: string[] = [];
      world.actions.invoke = async opts => {
        if (opts.id === 'demo:start') {
          return {
            output: {
              workflowId: 'wf-reauth',
              runId: 'run-reauth-1',
              namespace: 'default',
            },
          };
        }
        if (opts.id === 'demo:status') {
          return { output: remoteStatus };
        }
        throw new Error(`unexpected ${opts.id}`);
      };

      const b = backend([[say('Task completed cleanly!')]], {
        asyncTasks: {
          sources: [source],
          tokenExchange: {
            enabled: true,
            tokenUrl: 'https://kc.test/token',
            clientId: 'chat',
            clientSecret: 'secret',
            audience: 'worker',
            encryptionKey: Buffer.alloc(32, 7),
            ticketTtlSeconds: 300,
            timeoutMs: 5000,
            temporalPluginId: 'temporal',
            reauthSignal: 'reauth',
          },
          exchange: {
            exchange: async () => ({
              accessToken: 'exchanged-access',
              refreshToken: 'exchanged-refresh',
            }),
          },
          signaler: {
            signal: async input => {
              signaled.push(`${input.workflowId}:${input.runId}`);
              remoteStatus = {
                status: 'Completed',
                summary: 'Reauth succeeded and workflow completed',
              };
            },
          },
        },
      });
      const session = await world.newSession();
      const started = await b.useCases.startAsyncTask.execute({
        principal: jane,
        sessionId: session.id,
        sourceId: 'demo',
        input: { workflowId: 'wf-reauth' },
      });
      expect(started.task?.taskId).toBe('wf-reauth');

      await dispatchAuth.run(
        {
          idpToken: 'user-idp-jwt',
          trigger: 'user',
          sessionId: session.id,
          userRef: jane.userRef,
        },
        () =>
          b.useCases.reauthAsyncTask.execute({
            principal: jane,
            sessionId: session.id,
            taskId: 'wf-reauth',
          }),
      );
      expect(signaled).toEqual(['wf-reauth:run-reauth-1']);

      // Next user message triggers syncSessionTasks -> refreshes Completed status & injects into model input.
      await drain(
        await b.useCases.sendMessage.execute({
          principal: jane,
          sessionId: session.id,
          text: 'Is the task done?',
        }),
      );

      const input = b.model.inputs[0];
      const allText = [
        input.system,
        ...input.messages.map(m =>
          typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
        ),
      ].join('\n');
      expect(allText).toContain('Reauth succeeded and workflow completed');
      expect(allText).toContain('"status":"completed"');
    });
  });

  describe('deeply nested args guard (no unhandled RangeError)', () => {
    it('rejects deeply nested sibling fields alongside JSON-stringified args in AsyncTaskToolGateway and StartAsyncTask without throwing RangeError', async () => {
      world = await createWorld();
      registerActions(world);
      const source = makeDirectSource('demo', 'demo:start', 'demo:status');
      const gateway = new AsyncTaskToolGateway({
        inner: {
          list: async () => [
            {
              id: 'demo:start',
              description: 'start',
              inputSchema: { type: 'object' },
              schemaHash: 'h1',
              readOnly: false,
            },
          ],
          validate: async () => ({ valid: true as const }),
          execute: async () => ({ status: 'ok' as const, output: {} }),
        },
        sources: [source],
        items: world.items,
        audit: world.audit,
        clock: world.clock,
        logger: { info() {}, warn() {}, error() {} },
        policy: async () => ({}),
      });

      const deepSibling = makeDeepNestedObject(3_000);
      const craftedInput = {
        workflowId: 'wf-deep',
        args: JSON.stringify({ task: 'hello' }),
        payload: deepSibling,
      } as unknown as JsonObject;

      const ctx = {
        sessionId: 's-deep',
        runId: 'r-deep',
        principal: jane,
      };

      // 1. validate returns explicit refusal instead of throwing RangeError
      const val = await gateway.validate('demo:start', craftedInput, ctx);
      expect(val).toEqual({
        valid: false,
        message: expect.stringContaining('nesting depth'),
      });

      // 2. execute returns explicit error ToolOutput instead of throwing RangeError
      const exec = await gateway.execute(
        {
          seq: 1,
          kind: 'tool_call',
          sessionId: 's-deep',
          runId: 'r-deep',
          callId: 'c-deep',
          toolId: 'demo:start',
          input: craftedInput,
          schemaHash: 'h1',
          policy: 'ask',
          readOnly: false,
          step: 0,
          position: 0,
          createdAt: world.clock.now().toISOString(),
        },
        ctx,
        { signal: new AbortController().signal },
      );
      expect(exec.status).toBe('error');
      expect(exec.message).toContain('nesting depth');

      // 3. Direct-start path (StartAsyncTask) also rejects cleanly with DirectStartRejected
      const b = backend([], { asyncTasks: { sources: [source] } });
      const session = await world.newSession();
      await expect(
        b.useCases.startAsyncTask.execute({
          principal: jane,
          sessionId: session.id,
          sourceId: 'demo',
          input: {
            workflowId: 'wf-deep-direct',
            args: JSON.stringify({ task: 'hello' }),
            payload: deepSibling,
          },
        }),
      ).rejects.toBeInstanceOf(DirectStartRejected);
    });
  });
});
