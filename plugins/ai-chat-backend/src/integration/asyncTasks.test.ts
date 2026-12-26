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
import type { JsonObject, ModelInput } from '@kwkevinchan/ai-chat-harness';
import { temporalAsyncTaskPreset } from '../config/asyncTaskPresets';
import type { Principal } from '../domain';
import { createWorld, drain, jane } from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;

const TOKEN = [
  'eyJhbGciOiJub25lIn0',
  'eyJzdWIiOiJqYW5lIn0',
  'signaturepad',
].join('.');
const SUMMARY = 'The investigation finished.';

function bearerPrincipal(): Principal {
  return {
    userRef: jane.userRef,
    ownershipRefs: [...jane.ownershipRefs],
    credentials: { token: TOKEN } as Principal['credentials'],
  };
}

function demoSource(
  over: Partial<ReturnType<typeof temporalAsyncTaskPreset>> = {},
) {
  return {
    id: 'demo',
    ...temporalAsyncTaskPreset(),
    dispatchActions: ['demo:start'],
    statusAction: 'demo:status',
    refresh: {
      ...temporalAsyncTaskPreset().refresh,
      timeoutMs: 400,
    },
    ...over,
  };
}

function register(world: World) {
  const action = (id: string, readOnly: boolean): ActionsServiceAction =>
    ({
      id,
      pluginId: 'demo',
      name: id.split(':')[1],
      title: id,
      description: id,
      schema: {
        input: { type: 'object' },
        output: { type: 'object' },
      },
      attributes: { readOnly, destructive: !readOnly, idempotent: readOnly },
    } as ActionsServiceAction);
  world.actions.actions.push(
    action('demo:start', false),
    action('demo:status', true),
  );
}

describe('async tasks on a real database', () => {
  let world: World;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  beforeEach(async () => {
    world = await createWorld();
    register(world);
  });

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    await world.cleanup();
  });

  function backend(...args: Parameters<World['backend']>) {
    const created = world.backend(...args);
    open.push(created.supervisor);
    return created;
  }

  it('syncs a finished task into the next plain-text turn once, and leaves the prefix unchanged', async () => {
    const principal = bearerPrincipal();
    let status: JsonObject = { status: 'Running', summary: 'Looking' };
    world.actions.invoke = async options => {
      world.actions.invocations.push({
        id: options.id,
        input: options.input,
        credentials: options.credentials,
      });
      if (options.id === 'demo:start') {
        return {
          output: {
            workflowId: 'wf-1',
            runId: 'run-1',
            namespace: 'default',
            workflowUrl: 'https://temporal.example/wf-1',
          },
        };
      }
      if (options.id === 'demo:status') return { output: status };
      throw new Error(`unexpected ${options.id}`);
    };
    const a = backend(
      [
        [
          callTool('m1', 'demo:start', {
            workflowId: 'wf-1',
            args: {
              query: 'investigate',
              requestedBy: 'user:default/mallory',
              approvedBy: 'user:default/mallory',
            },
          }),
        ],
        [say('started')],
        [say('noted')],
        [say('again')],
      ],
      { asyncTasks: { sources: [demoSource()] } },
    );
    const session = await world.newSession(principal);
    const started = await a.useCases.sendMessage.execute({
      principal,
      sessionId: session.id,
      text: 'Please investigate',
    });
    const waiting = await drain(started);
    const pending = (
      waiting[waiting.length - 1] as {
        outcome?: { pending?: { callId: string }[] };
      }
    ).outcome?.pending;
    expect(pending).toHaveLength(1);
    const decided = await a.useCases.decideApproval.execute({
      principal,
      sessionId: session.id,
      callId: pending![0].callId,
      decision: 'allow',
    });
    await drain(decided.run!);
    expect(world.actions.count('demo:start')).toBe(1);
    const dispatched = world.actions.invocations.find(
      call => call.id === 'demo:start',
    );
    expect(dispatched?.input).toMatchObject({
      workflowId: 'wf-1',
      args: {
        query: 'investigate',
        aiChat: {
          requestedBy: 'user:default/jane',
          approvedBy: 'user:default/jane',
          policy: 'approval',
        },
      },
    });
    expect(JSON.stringify(dispatched?.input)).not.toContain('mallory');
    expect(JSON.stringify(dispatched?.input)).not.toContain(TOKEN);

    status = { status: 'Completed', summary: SUMMARY };
    const noted = await a.useCases.sendMessage.execute({
      principal,
      sessionId: session.id,
      text: 'What happened?',
    });
    await drain(noted);
    expect((await world.runRow(noted.runId)).status).toBe('completed');
    const synced = a.model.inputs[2] as ModelInput;
    expect(a.model.inputs[0].system).toBe(synced.system);
    expect(synced.system).not.toContain(SUMMARY);
    expect(count(JSON.stringify(synced), SUMMARY)).toBe(1);
    const statusReads = world.actions.count('demo:status');
    expect(statusReads).toBeGreaterThan(0);

    const again = await a.useCases.sendMessage.execute({
      principal,
      sessionId: session.id,
      text: 'Thanks',
    });
    await drain(again);
    expect(world.actions.count('demo:status')).toBe(statusReads);
    expect(count(JSON.stringify(a.model.inputs[3]), SUMMARY)).toBe(1);

    const items = await world.items.read(session.id);
    const stored = JSON.stringify(items);
    expect(stored).not.toContain(TOKEN);
    expect(stored).not.toContain('mallory');
    expect(stored).toContain(SUMMARY);
    const audit = world.audit.events.find(
      event => event.eventId === 'async-task-dispatch',
    );
    expect(audit).toMatchObject({
      requestedBy: 'user:default/jane',
      approvedBy: 'user:default/jane',
      taskId: 'wf-1',
      outcome: 'success',
    });
    expect(JSON.stringify(world.audit.events)).not.toContain(TOKEN);
    expect(JSON.stringify(a.model.inputs)).not.toContain(TOKEN);
    expect(logged(a.logger)).not.toContain(TOKEN);

    const live = await a.useCases.readAsyncTask.execute({
      principal,
      sessionId: session.id,
      taskId: 'wf-1',
    });
    expect(live).toMatchObject({
      taskId: 'wf-1',
      status: 'completed',
      summary: SUMMARY,
      detailUrl: 'https://temporal.example/wf-1',
    });
    expect(world.actions.count('demo:status')).toBe(statusReads);
  });

  it('keeps going when the status source fails', async () => {
    world.actions.invoke = async options => {
      world.actions.invocations.push({
        id: options.id,
        input: options.input,
        credentials: options.credentials,
      });
      if (options.id === 'demo:status') throw new Error('status down');
      if (options.id === 'demo:start') {
        return {
          output: {
            workflowId: 'wf-1',
            runId: 'run-1',
            namespace: 'default',
            workflowUrl: 'https://temporal.example/wf-1',
          },
        };
      }
      throw new Error(`unexpected ${options.id}`);
    };
    const a = backend(
      [
        [callTool('m1', 'demo:start', { workflowId: 'wf-1', args: {} })],
        [say('started')],
        [say('still here')],
      ],
      { asyncTasks: { sources: [demoSource()] } },
    );
    const session = await world.newSession();
    const started = await a.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'go',
    });
    const waiting = await drain(started);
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
    const next = await a.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'and now?',
    });
    await drain(next);
    expect((await world.runRow(next.runId)).status).toBe('completed');
    expect(JSON.stringify(a.model.inputs.at(-1))).not.toContain(SUMMARY);
  });

  it('does not dispatch a call whose arguments contain a token', async () => {
    const principal = bearerPrincipal();
    world.actions.invoke = async options => {
      world.actions.invocations.push({
        id: options.id,
        input: options.input,
        credentials: options.credentials,
      });
      return { output: {} };
    };
    const a = backend(
      [
        [
          callTool('m1', 'demo:start', {
            workflowId: 'wf-1',
            args: { note: `Bearer ${TOKEN}` },
          }),
        ],
        [say('refused')],
      ],
      { asyncTasks: { sources: [demoSource()] } },
    );
    const session = await world.newSession(principal);
    const handle = await a.useCases.sendMessage.execute({
      principal,
      sessionId: session.id,
      text: 'go',
    });
    await drain(handle);
    expect((await world.runRow(handle.runId)).status).toBe('completed');
    expect(world.actions.count('demo:start')).toBe(0);
    const items = await world.items.read(session.id);
    const stored = JSON.stringify(items);
    expect(stored).not.toContain(TOKEN);
    expect(stored).toContain('[redacted]');
    expect(stored).toMatch(/credential/);
    expect(JSON.stringify(a.model.inputs)).not.toContain(TOKEN);
    expect(JSON.stringify(world.audit.events)).not.toContain(TOKEN);
    expect(logged(a.logger)).not.toContain(TOKEN);
  });

  it('does not store a human-identity grant', async () => {
    const principal = bearerPrincipal();
    world.actions.invoke = async options => {
      world.actions.invocations.push({
        id: options.id,
        input: options.input,
        credentials: options.credentials,
      });
      if (options.id === 'demo:start') {
        return {
          output: {
            workflowId: 'wf-grant',
            runId: 'run-1',
            namespace: 'default',
            workflowUrl: 'https://temporal.example/wf-grant',
          },
        };
      }
      return { output: { status: 'Running' } };
    };
    const a = backend(
      [
        [
          callTool('m1', 'demo:start', {
            workflowId: 'wf-grant',
            args: { aiChatGrant: 'forged-grant' },
          }),
        ],
        [say('started')],
      ],
      {
        asyncTasks: {
          sources: [
            demoSource({
              humanIdentity: {
                enabled: true,
                secret: 'human-identity-test-secret-value32',
                ttlSeconds: 60,
                audience: 'workers',
                taskIdPath: '/workflowId',
              },
            }),
          ],
        },
      },
    );
    const session = await world.newSession(principal);
    const started = await a.useCases.sendMessage.execute({
      principal,
      sessionId: session.id,
      text: 'go',
    });
    const waiting = await drain(started);
    const callId = (
      waiting[waiting.length - 1] as {
        outcome: { pending: { callId: string }[] };
      }
    ).outcome.pending[0].callId;
    const decided = await a.useCases.decideApproval.execute({
      principal,
      sessionId: session.id,
      callId,
      decision: 'allow',
    });
    await drain(decided.run!);
    const grant = (
      world.actions.invocations.find(call => call.id === 'demo:start')
        ?.input as {
        args?: { aiChatGrant?: string };
      }
    )?.args?.aiChatGrant;
    expect(grant).toMatch(/^v1\./);
    expect(grant).not.toBe('forged-grant');
    const items = JSON.stringify(await world.items.read(session.id));
    expect(items).not.toContain(grant);
    expect(JSON.stringify(world.audit.events)).not.toContain(grant);
    expect(JSON.stringify(a.model.inputs)).not.toContain(grant);
    expect(logged(a.logger)).not.toContain(grant);
    const audit = world.audit.events.find(
      event => event.eventId === 'async-task-dispatch',
    );
    expect(audit).toEqual(
      expect.objectContaining({
        taskId: 'wf-grant',
        requestedBy: 'user:default/jane',
        approvedBy: 'user:default/jane',
        grantId: expect.any(String),
        grantFingerprint: expect.any(String),
      }),
    );
  });

  it('sets a deterministic title on successful direct start without overwriting user titles, and does not block later auto-titling on failed direct start', async () => {
    const principal = bearerPrincipal();
    let failDispatch = false;
    world.actions.invoke = async () => {
      if (failDispatch) {
        throw new Error('temporal unavailable');
      }
      return {
        output: {
          workflowId: 'wf-direct-1',
          runId: 'run-direct-1',
          namespace: 'default',
          workflowUrl: 'https://temporal.example/wf-direct-1',
        },
      };
    };
    const a = backend([[say('Hello from chat')], [say('Chat Title')]], {
      asyncTasks: {
        sources: [
          {
            ...demoSource(),
            directStart: {
              title: 'Run coding workflow',
              inputSchema: { type: 'object', properties: {} },
            },
          },
        ],
      },
    });

    // 1. Successful direct start sets deterministic title without calling the model.
    const untitled = await world.newSession(principal);
    const res1 = await a.useCases.startAsyncTask.execute({
      principal,
      sessionId: untitled.id,
      sourceId: 'demo',
      input: {},
    });
    expect(res1.task?.taskId).toBe('wf-direct-1');
    expect((await world.sessions.get(untitled.id)).title).toBe(
      'Run coding workflow',
    );
    expect(a.model.inputs).toHaveLength(0);

    // 2. Successful direct start does not overwrite an existing user-set title.
    const named = await world.newSession(principal);
    await world.sessions.update(named.id, { title: 'My custom title' });
    await a.useCases.startAsyncTask.execute({
      principal,
      sessionId: named.id,
      sourceId: 'demo',
      input: {},
    });
    expect((await world.sessions.get(named.id)).title).toBe('My custom title');

    // 3. Failed direct start leaves session untitled and does NOT block first-turn auto-titling.
    failDispatch = true;
    const afterFailed = await world.newSession(principal);
    const failedRes = await a.useCases.startAsyncTask.execute({
      principal,
      sessionId: afterFailed.id,
      sourceId: 'demo',
      input: {},
    });
    expect(failedRes.error).toBeDefined();
    expect((await world.sessions.get(afterFailed.id)).title).toBeUndefined();

    const chatRun = await a.useCases.sendMessage.execute({
      principal,
      sessionId: afterFailed.id,
      text: 'Why did the workflow fail?',
    });
    await drain(chatRun);
    await a.supervisor.shutdown();
    expect((await world.sessions.get(afterFailed.id)).title).toBe(
      'Generated title',
    );
  });
});

function count(text: string, part: string): number {
  return text.split(part).length - 1;
}

function logged(logger: {
  info: { mock?: { calls: unknown[] } };
  warn: { mock?: { calls: unknown[] } };
  error: { mock?: { calls: unknown[] } };
}): string {
  return JSON.stringify([
    ...(logger.info.mock?.calls ?? []),
    ...(logger.warn.mock?.calls ?? []),
    ...(logger.error.mock?.calls ?? []),
  ]);
}
