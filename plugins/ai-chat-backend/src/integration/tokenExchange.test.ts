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

import { MiddlewareFactory } from '@backstage/backend-defaults/rootHttpRouter';
import type { ActionsServiceAction } from '@backstage/backend-plugin-api/alpha';
import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import {
  callTool,
  say,
  waitForAbort,
} from '@kwkevinchan/ai-chat-harness/testing';
import express from 'express';
import request from 'supertest';
import { temporalAsyncTaskPreset } from '../config/asyncTaskPresets';
import { createRouter } from '../adapters/http';
import { principalFromRequest } from '../adapters/backstage/principalFromRequest';
import {
  parseSse,
  readMessage,
} from '../adapters/http/__testUtils__/uiMessageStream';
import type { TokenExchanger } from '../adapters/tokenExchange/exchange';
import { TokenExchangeError } from '../adapters/tokenExchange/exchange';
import { decryptTicket } from '../adapters/tokenExchange/__testUtils__/decryptTicket';
import type { WorkflowSignaler } from '../adapters/tokenExchange/signal';
import type { TokenExchangeConfig } from '../config/tokenExchange';
import { createWorld, testInputConfig, until } from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;

const JANE = mockCredentials.user.header('user:default/jane');
const MALLORY = mockCredentials.user.header('user:default/mallory');
const KEY = Buffer.alloc(32, 11);
const ACCESS = 'exchanged-access-token-value';
const REFRESH = 'exchanged-refresh-token-value';
const IDP_SEND = 'idp-token-from-send';
const IDP_DECIDE = 'idp-token-from-decision';
const IDP_RESUME = 'idp-token-from-resume';
const IDP_QUEUE = 'idp-token-from-queue-resume';
const IDP_DIRECT = 'idp-token-from-direct-start';
const IDP_REAUTH = 'idp-token-from-reauth';

function settings(enabled: boolean): TokenExchangeConfig {
  return {
    enabled,
    tokenUrl: 'http://keycloak.test/token',
    clientId: 'exchange',
    clientSecret: 'exchange-client-secret',
    audience: 'orchestrator',
    encryptionKey: KEY,
    ticketTtlSeconds: 300,
    timeoutMs: 5000,
    temporalPluginId: 'temporal',
    reauthSignal: 'reauth',
  };
}

function demoSource(
  over: Partial<ReturnType<typeof temporalAsyncTaskPreset>> = {},
) {
  return {
    id: 'coding',
    ...temporalAsyncTaskPreset(),
    dispatchActions: ['demo:start'],
    statusAction: 'demo:status',
    envelopeKey: '/aiChat',
    grantKey: '/aiChatGrant',
    argumentsPointer: undefined,
    humanIdentity: {
      enabled: true,
      secret: 'human-identity-test-secret-value32',
      ttlSeconds: 60,
      audience: 'workers',
      taskIdPath: '/workflowId',
    },
    allowAutoApprove: false,
    reauthPointer: '/needsReauth',
    directStart: {
      title: 'Start coding task',
      inputSchema: {
        type: 'object',
        required: ['repo'],
        properties: { repo: { type: 'string' } },
      },
      defaults: { workflowId: 'wf-direct', lane: 'main' },
    },
    ...over,
  };
}

class RecordingExchange implements TokenExchanger {
  readonly subjects: string[] = [];
  fail = false;
  async exchange(subjectToken: string) {
    this.subjects.push(subjectToken);
    if (this.fail) throw new TokenExchangeError('Token exchange failed (400)');
    return { accessToken: ACCESS, refreshToken: REFRESH };
  }
}

class RecordingSignaler implements WorkflowSignaler {
  readonly calls: {
    workflowId: string;
    ticket: string;
    namespace: string;
    runId: string;
  }[] = [];
  fail = false;
  async signal(input: {
    namespace: string;
    workflowId: string;
    runId: string;
    ticket: string;
  }) {
    if (this.fail) throw new Error('The workflow signal was refused (403)');
    this.calls.push({
      namespace: input.namespace,
      workflowId: input.workflowId,
      runId: input.runId,
      ticket: input.ticket,
    });
  }
}

function register(world: World) {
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
}

function startOutput(workflowId: string) {
  return {
    output: {
      workflowId,
      runId: 'run-1',
      namespace: 'default',
      workflowUrl: 'https://temporal.example/wf',
    },
  };
}

describe('token exchange for async task dispatch', () => {
  const worlds: World[] = [];
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    for (const world of worlds.splice(0)) await world.cleanup();
  });

  async function setup(
    options: Parameters<typeof createWorld>[0] = {},
    source = demoSource(),
  ) {
    const world = await createWorld(options);
    worlds.push(world);
    register(world);
    world.actions.invoke = async invokeOptions => {
      world.actions.invocations.push({
        id: invokeOptions.id,
        input: invokeOptions.input,
        credentials: invokeOptions.credentials,
      });
      if (invokeOptions.id === 'demo:start') {
        const input = invokeOptions.input as { workflowId?: string };
        return startOutput(input.workflowId ?? 'wf-1');
      }
      if (invokeOptions.id === 'demo:status') {
        return { output: { status: 'Running', needsReauth: true } };
      }
      if (
        invokeOptions.id === 'demo:write' ||
        invokeOptions.id === 'demo:write2'
      ) {
        return { output: { changed: true } };
      }
      throw new Error(`unexpected ${invokeOptions.id}`);
    };
    const exchange = new RecordingExchange();
    const signaler = new RecordingSignaler();
    function backend(
      script: Parameters<World['backend']>[0],
      extra: { enabled?: boolean; source?: ReturnType<typeof demoSource> } = {},
    ) {
      const created = world.backend(script, {
        asyncTasks: {
          sources: [extra.source ?? source],
          tokenExchange: settings(extra.enabled !== false),
          exchange,
          signaler,
        },
      });
      open.push(created.supervisor);
      const httpAuth = mockServices.httpAuth();
      const userInfo = mockServices.userInfo();
      const auth = mockServices.auth();
      const application = express()
        .use(
          createRouter({
            principal: req =>
              principalFromRequest(req, { httpAuth, userInfo, auth }),
            useCases: created.useCases,
            inputConfig: testInputConfig,
            logger: created.logger,
          }),
        )
        .use(
          MiddlewareFactory.create({
            config: mockServices.rootConfig(),
            logger: mockServices.rootLogger(),
          }).error(),
        );
      return { ...created, app: application, exchange, signaler };
    }
    return { world, backend, exchange, signaler };
  }

  const as = (user: string, test: request.Test) =>
    test.set('Authorization', user);
  const token = (user: string, test: request.Test, value?: string) => {
    const withUser = as(user, test);
    return value ? withUser.set('AI-Chat-IdP-Token', value) : withUser;
  };

  function ticketOf(world: World): string {
    const input = world.actions.invocations.find(
      call => call.id === 'demo:start',
    )?.input as
      | { aiChatTicket?: string; args?: { aiChatTicket?: string } }
      | undefined;
    const compact = input?.aiChatTicket ?? input?.args?.aiChatTicket;
    expect(typeof compact).toBe('string');
    return String(compact);
  }

  async function assertNoSecrets(
    world: World,
    host: { logger: unknown },
    secrets: string[],
  ) {
    const stored = JSON.stringify(await world.knex('items').select());
    const audits = JSON.stringify(world.audit.events);
    const logs = JSON.stringify([
      ...(host.logger as { warn: { mock: { calls: unknown[] } } }).warn.mock
        .calls,
      ...(host.logger as { info: { mock: { calls: unknown[] } } }).info.mock
        .calls,
      ...(host.logger as { error: { mock: { calls: unknown[] } } }).error.mock
        .calls,
    ]);
    const sessions = JSON.stringify(await world.knex('sessions').select());
    for (const secret of secrets) {
      expect(stored).not.toContain(secret);
      expect(audits).not.toContain(secret);
      expect(logs).not.toContain(secret);
      expect(sessions).not.toContain(secret);
    }
  }

  it('dispatches without a ticket when the switch is off and strips a model ticket', async () => {
    const { world, backend } = await setup();
    const b = backend(
      [
        [
          callTool('m1', 'demo:start', {
            workflowId: 'wf-off',
            aiChatTicket: 'forged-ticket',
            args: { query: 'go' },
          }),
        ],
        [say('started')],
      ],
      { enabled: false },
    );
    const id = (await as(JANE, request(b.app).post('/sessions')).expect(201))
      .body.id;
    const waiting = await token(
      JANE,
      request(b.app).post(`/sessions/${id}/runs`),
      IDP_SEND,
    )
      .send({ text: 'go' })
      .expect(200);
    const callId = (await parseSse(waiting.text)).find(
      chunk => chunk.type === 'tool-approval-request',
    ) as { approvalId: string };
    expect(b.exchange.subjects).toEqual([]);
    await token(
      JANE,
      request(b.app).post(
        `/sessions/${id}/tool-calls/${callId.approvalId}/decision`,
      ),
      IDP_DECIDE,
    )
      .send({ approved: true })
      .expect(200);
    expect(b.exchange.subjects).toEqual([]);
    const forwarded = JSON.stringify(
      world.actions.invocations.find(call => call.id === 'demo:start')?.input,
    );
    expect(forwarded).not.toContain('aiChatTicket');
    expect(forwarded).not.toContain('forged-ticket');
    expect(forwarded).not.toContain(IDP_SEND);
    expect(forwarded).not.toContain(IDP_DECIDE);
    await assertNoSecrets(world, b, [IDP_SEND, IDP_DECIDE, 'forged-ticket']);
  });

  it('exchanges the token of the request that runs the dispatch, not an earlier one', async () => {
    const { world, backend } = await setup();
    const b = backend([
      [
        callTool('m1', 'demo:start', {
          workflowId: 'wf-1',
          args: { query: 'investigate' },
        }),
      ],
      [say('started')],
    ]);
    const id = (await as(JANE, request(b.app).post('/sessions')).expect(201))
      .body.id;
    const waiting = await token(
      JANE,
      request(b.app).post(`/sessions/${id}/runs`),
      IDP_SEND,
    )
      .send({ text: 'go' })
      .expect(200);
    expect(b.exchange.subjects).toEqual([]);
    const callId = (await parseSse(waiting.text)).find(
      chunk => chunk.type === 'tool-approval-request',
    ) as { approvalId: string };
    await token(
      JANE,
      request(b.app).post(
        `/sessions/${id}/tool-calls/${callId.approvalId}/decision`,
      ),
      IDP_DECIDE,
    )
      .send({ approved: true })
      .expect(200);
    expect(b.exchange.subjects).toEqual([IDP_DECIDE]);
    const opened = decryptTicket(ticketOf(world), KEY);
    expect(opened.header).toMatchObject({
      alg: 'dir',
      enc: 'A256GCM',
      workflowId: 'wf-1',
      requestedBy: 'user:default/jane',
      trigger: 'model',
    });
    expect(opened.accessToken).toBe(ACCESS);
    expect(opened.refreshToken).toBe(REFRESH);
    const forwarded = JSON.stringify(world.actions.invocations[0].input);
    expect(forwarded).not.toContain(ACCESS);
    expect(forwarded).not.toContain(REFRESH);
    expect(forwarded).not.toContain(IDP_DECIDE);
    await assertNoSecrets(world, b, [IDP_SEND, IDP_DECIDE, ACCESS, REFRESH]);
  });

  it('uses the resume request token when the approval was stored earlier', async () => {
    const { world, backend } = await setup();
    const b = backend([
      [callTool('m1', 'demo:start', { workflowId: 'wf-r', args: {} })],
      [say('resumed')],
    ]);
    const id = (await as(JANE, request(b.app).post('/sessions')).expect(201))
      .body.id;
    const waiting = await as(JANE, request(b.app).post(`/sessions/${id}/runs`))
      .send({ text: 'go' })
      .expect(200);
    const callId = (
      (await parseSse(waiting.text)).find(
        chunk => chunk.type === 'tool-approval-request',
      ) as { approvalId: string }
    ).approvalId;
    const runId = (await world.knex('runs').where({ session_id: id }).first())
      .id;
    await world.items.append(
      id,
      [
        {
          kind: 'approval',
          callId,
          decision: 'allow',
          decidedBy: 'user:default/jane',
        },
      ],
      { runId, leaseOwner: '' },
    );
    expect(b.exchange.subjects).toEqual([]);
    await token(JANE, request(b.app).post(`/sessions/${id}/resume`), IDP_RESUME)
      .send({})
      .expect(200);
    expect(b.exchange.subjects).toEqual([IDP_RESUME]);
    expect(decryptTicket(ticketOf(world), KEY).header.trigger).toBe('model');
    await assertNoSecrets(world, b, [IDP_RESUME, ACCESS, REFRESH]);
  });

  it('exchanges on queue resume with that request token', async () => {
    const { world, backend } = await setup(
      {},
      demoSource({ allowAutoApprove: true }),
    );
    const b = backend([
      waitForAbort,
      [callTool('m1', 'demo:start', { workflowId: 'wf-q', args: {} })],
      [say('from the queue')],
    ]);
    const id = (await as(JANE, request(b.app).post('/sessions')).expect(201))
      .body.id;
    await as(JANE, request(b.app).patch(`/sessions/${id}`))
      .send({ autoApproveTasks: true })
      .expect(200);
    const pending = as(JANE, request(b.app).post(`/sessions/${id}/runs`))
      .send({ text: 'hold' })
      .then(res => res);
    await until(() => b.model.inputs.length === 1);
    const runId = (await world.knex('runs').where({ session_id: id }).first())
      .id;
    await as(JANE, request(b.app).post(`/sessions/${id}/queue`))
      .send({ text: 'later' })
      .expect(201);
    await as(
      JANE,
      request(b.app).post(`/sessions/${id}/runs/${runId}/cancel`),
    ).expect(202);
    await pending;
    expect(b.exchange.subjects).toEqual([]);
    await token(
      JANE,
      request(b.app).post(`/sessions/${id}/queue/resume`),
      IDP_QUEUE,
    )
      .send({})
      .expect(200);
    expect(b.exchange.subjects).toEqual([IDP_QUEUE]);
    expect(decryptTicket(ticketOf(world), KEY).accessToken).toBe(ACCESS);
    await assertNoSecrets(world, b, [IDP_QUEUE, ACCESS, REFRESH]);
  });

  it('dispatches without a ticket when the header is missing or the exchange fails', async () => {
    const { world, backend, exchange } = await setup();
    const b = backend([
      [callTool('m1', 'demo:start', { workflowId: 'wf-miss', args: {} })],
      [say('started')],
    ]);
    const id = (await as(JANE, request(b.app).post('/sessions')).expect(201))
      .body.id;
    const waiting = await as(JANE, request(b.app).post(`/sessions/${id}/runs`))
      .send({ text: 'go' })
      .expect(200);
    const waitingChunks = await parseSse(waiting.text);
    const first = await readMessage(waitingChunks);
    const callId = (
      waitingChunks.find(chunk => chunk.type === 'tool-approval-request') as {
        approvalId: string;
      }
    ).approvalId;
    const decided = await as(
      JANE,
      request(b.app).post(`/sessions/${id}/tool-calls/${callId}/decision`),
    )
      .send({ approved: true })
      .expect(200);
    const message = await readMessage(await parseSse(decided.text), first);
    const part = message.parts.find(
      item => item.type === 'tool-demo:start',
    ) as {
      output?: { note?: string; aiChatTicket?: string };
    };
    expect(part.output?.note).toBe(
      'Dispatched without user authorization for upstream services.',
    );
    expect(JSON.stringify(world.actions.invocations[0].input)).not.toContain(
      'aiChatTicket',
    );
    expect(world.actions.count('demo:start')).toBe(1);

    exchange.fail = true;
    const again = backend([
      [callTool('m1', 'demo:start', { workflowId: 'wf-fail', args: {} })],
      [say('started')],
    ]);
    const second = (
      await as(JANE, request(again.app).post('/sessions')).expect(201)
    ).body.id;
    const waitingAgain = await token(
      JANE,
      request(again.app).post(`/sessions/${second}/runs`),
      IDP_SEND,
    )
      .send({ text: 'go' })
      .expect(200);
    const callAgain = (
      (await parseSse(waitingAgain.text)).find(
        chunk => chunk.type === 'tool-approval-request',
      ) as { approvalId: string }
    ).approvalId;
    await token(
      JANE,
      request(again.app).post(
        `/sessions/${second}/tool-calls/${callAgain}/decision`,
      ),
      IDP_DECIDE,
    )
      .send({ approved: true })
      .expect(200);
    const failed = world.actions.invocations.filter(
      call => call.id === 'demo:start',
    );
    expect(JSON.stringify(failed[1].input)).not.toContain('aiChatTicket');
    expect(JSON.stringify(failed[1].input)).not.toContain(IDP_DECIDE);
    await assertNoSecrets(world, again, [IDP_SEND, IDP_DECIDE, ACCESS]);
  });

  it('starts a task from the button without an approval prompt', async () => {
    const { world, backend } = await setup();
    const b = backend([]);
    const id = (await as(JANE, request(b.app).post('/sessions')).expect(201))
      .body.id;
    await token(
      MALLORY,
      request(b.app).post(`/sessions/${id}/async-tasks`),
      IDP_DIRECT,
    )
      .send({ sourceId: 'coding', input: { repo: 'payments' } })
      .expect(404);
    const started = await token(
      JANE,
      request(b.app).post(`/sessions/${id}/async-tasks`),
      IDP_DIRECT,
    )
      .send({ sourceId: 'coding', input: { repo: 'payments' } })
      .expect(201);
    expect(started.body.task).toMatchObject({
      taskId: 'wf-direct',
      dispatchTrigger: 'user',
      requestedBy: 'user:default/jane',
    });
    expect(b.exchange.subjects).toEqual([IDP_DIRECT]);
    expect(decryptTicket(ticketOf(world), KEY).header.trigger).toBe('user');
    const input = world.actions.invocations[0].input as {
      repo?: string;
      lane?: string;
      workflowId?: string;
    };
    expect(input).toMatchObject({
      repo: 'payments',
      lane: 'main',
      workflowId: 'wf-direct',
    });
    const items = await world.items.read(id);
    expect(items.filter(item => item.kind === 'tool_call')).toHaveLength(1);
    expect(items.filter(item => item.kind === 'approval')).toEqual([
      expect.objectContaining({
        decision: 'allow',
        decidedBy: 'user:default/jane',
      }),
    ]);
    expect(
      (await world.knex('runs').where({ session_id: id }).first()).status,
    ).toBe('completed');
    await assertNoSecrets(world, b, [IDP_DIRECT, ACCESS, REFRESH]);
  });

  it('generates a task id for a direct start that leaves it empty and keeps one the user typed', async () => {
    const { world, backend } = await setup();
    const source = demoSource({
      directStart: {
        title: 'Start coding task',
        inputSchema: {
          type: 'object',
          required: ['repo'],
          properties: {
            repo: { type: 'string' },
            workflowId: { type: 'string' },
          },
        },
        defaults: { lane: 'main' },
      },
    });
    const b = backend([], { source });
    const id = (await as(JANE, request(b.app).post('/sessions')).expect(201))
      .body.id;
    const generated = await token(
      JANE,
      request(b.app).post(`/sessions/${id}/async-tasks`),
      IDP_DIRECT,
    )
      .send({ sourceId: 'coding', input: { repo: 'payments' } })
      .expect(201);
    const taskId = generated.body.task.taskId as string;
    expect(taskId.startsWith(`${id}-`)).toBe(true);
    expect(taskId).toMatch(/-[0-9a-f]{8}$/);
    expect(decryptTicket(ticketOf(world), KEY).header.workflowId).toBe(taskId);
    await until(
      async () =>
        (await world.knex('runs').where({ session_id: id }).first()).status ===
        'completed',
    );

    const typedId = (
      await as(JANE, request(b.app).post('/sessions')).expect(201)
    ).body.id;
    const typed = await token(
      JANE,
      request(b.app).post(`/sessions/${typedId}/async-tasks`),
      IDP_DIRECT,
    )
      .send({
        sourceId: 'coding',
        input: { repo: 'payments', workflowId: 'wf-typed' },
      })
      .expect(201);
    expect(typed.body.task.taskId).toBe('wf-typed');
  });

  it('refuses a direct start that policy denies and counts a start against the write quota', async () => {
    const denied = await setup({ policy: { 'demo:start': 'deny' } });
    const denyHost = denied.backend([]);
    const denyId = (
      await as(JANE, request(denyHost.app).post('/sessions')).expect(201)
    ).body.id;
    const refused = await as(
      JANE,
      request(denyHost.app).post(`/sessions/${denyId}/async-tasks`),
    )
      .send({ sourceId: 'coding', input: { repo: 'payments' } })
      .expect(403);
    expect(refused.body.error.name).toBe('DirectStartRejected');
    expect(denied.world.actions.count('demo:start')).toBe(0);
    expect(
      await denied.world.knex('runs').where({ session_id: denyId }),
    ).toEqual([]);

    const limited = await setup({ writesPerMinute: 0 });
    const host = limited.backend([]);
    const id = (await as(JANE, request(host.app).post('/sessions')).expect(201))
      .body.id;
    const result = await as(
      JANE,
      request(host.app).post(`/sessions/${id}/async-tasks`),
    )
      .send({ sourceId: 'coding', input: { repo: 'payments' } })
      .expect(201);
    expect(result.body.error).toMatch(/limit/);
    expect(limited.world.actions.count('demo:start')).toBe(0);
  });

  it('refuses a direct start whose input holds a credential before writing it', async () => {
    const { world, backend } = await setup();
    const b = backend([]);
    const id = (await as(JANE, request(b.app).post('/sessions')).expect(201))
      .body.id;
    const jwt = [
      'eyJhbGciOiJIUzI1NiJ9',
      'eyJzdWIiOiJqYW5lIn0',
      'c2lnbmF0dXJlLXZhbHVl',
    ].join('.');
    await token(
      JANE,
      request(b.app).post(`/sessions/${id}/async-tasks`),
      IDP_DIRECT,
    )
      .send({ sourceId: 'coding', input: { repo: `Bearer ${jwt}` } })
      .expect(400);
    expect(world.actions.count('demo:start')).toBe(0);
    expect(b.exchange.subjects).toEqual([]);
    const items = await world.items.read(id);
    expect(items.filter(item => item.kind === 'tool_call')).toEqual([]);
    expect(JSON.stringify(items)).not.toContain(jwt);
    expect(await world.knex('runs').where({ session_id: id })).toEqual([]);
  });

  it('auto-approves only an allowed dispatch, does not inherit the flag on fork, and keeps other tools asking', async () => {
    const { world, backend } = await setup(
      {},
      demoSource({ allowAutoApprove: true }),
    );
    const b = backend([
      [callTool('m1', 'demo:start', { workflowId: 'wf-auto', args: {} })],
      [say('auto done')],
    ]);
    const created = await as(JANE, request(b.app).post('/sessions')).expect(
      201,
    );
    expect(created.body.autoApproveTasks).toBe(false);
    await as(MALLORY, request(b.app).patch(`/sessions/${created.body.id}`))
      .send({ autoApproveTasks: true })
      .expect(404);
    const id = created.body.id;
    const updated = await as(JANE, request(b.app).patch(`/sessions/${id}`))
      .send({ autoApproveTasks: true })
      .expect(200);
    expect(updated.body.autoApproveTasks).toBe(true);
    const forked = await as(
      JANE,
      request(b.app).post(`/sessions/${id}/fork`),
    ).expect(201);
    expect(forked.body.autoApproveTasks).toBe(false);

    const sent = await token(
      JANE,
      request(b.app).post(`/sessions/${id}/runs`),
      IDP_SEND,
    )
      .send({ text: 'go' })
      .expect(200);
    const chunks = await parseSse(sent.text);
    expect(chunks.some(chunk => chunk.type === 'tool-approval-request')).toBe(
      false,
    );
    expect(b.exchange.subjects).toEqual([IDP_SEND]);
    const items = await world.items.read(id);
    const approval = items.find(item => item.kind === 'approval');
    expect(approval).toMatchObject({
      decision: 'allow',
      decidedBy: 'auto:user:default/jane',
    });
    const forwarded = world.actions.invocations[0].input as {
      aiChat?: { approvedBy?: string };
      args?: { aiChat?: { approvedBy?: string } };
    };
    expect(
      forwarded.aiChat?.approvedBy ?? forwarded.args?.aiChat?.approvedBy,
    ).toBe('auto:user:default/jane');

    b.exchange.subjects.length = 0;
    const mixed = backend(
      [
        [
          callTool('m1', 'demo:start', { workflowId: 'wf-mix', args: {} }),
          callTool('m2', 'demo:write', { name: 'other' }),
        ],
        [say('both')],
      ],
      { source: demoSource({ allowAutoApprove: true }) },
    );
    const mixedId = (
      await as(JANE, request(mixed.app).post('/sessions')).expect(201)
    ).body.id;
    await as(JANE, request(mixed.app).patch(`/sessions/${mixedId}`))
      .send({ autoApproveTasks: true })
      .expect(200);
    const paused = await token(
      JANE,
      request(mixed.app).post(`/sessions/${mixedId}/runs`),
      'idp-token-mixed-send',
    )
      .send({ text: 'both' })
      .expect(200);
    const pausedChunks = await parseSse(paused.text);
    const approvals = pausedChunks.filter(
      chunk => chunk.type === 'tool-approval-request',
    );
    expect(approvals).toHaveLength(1);
    expect(mixed.exchange.subjects).toEqual([]);
    const writeId = (approvals[0] as { approvalId: string }).approvalId;
    await token(
      JANE,
      request(mixed.app).post(
        `/sessions/${mixedId}/tool-calls/${writeId}/decision`,
      ),
      'idp-token-mixed-decide',
    )
      .send({ approved: true })
      .expect(200);
    expect(mixed.exchange.subjects).toEqual(['idp-token-mixed-decide']);
    expect(world.actions.count('demo:write')).toBe(1);
    expect(world.actions.count('demo:start')).toBe(2);
  });

  it('signals reauth for the requester and sends nothing when exchange fails', async () => {
    const { world, backend, exchange, signaler } = await setup();
    const b = backend([
      [callTool('m1', 'demo:start', { workflowId: 'wf-auth', args: {} })],
      [say('started')],
    ]);
    const id = (await as(JANE, request(b.app).post('/sessions')).expect(201))
      .body.id;
    const waiting = await as(JANE, request(b.app).post(`/sessions/${id}/runs`))
      .send({ text: 'go' })
      .expect(200);
    const callId = (
      (await parseSse(waiting.text)).find(
        chunk => chunk.type === 'tool-approval-request',
      ) as { approvalId: string }
    ).approvalId;
    await as(
      JANE,
      request(b.app).post(`/sessions/${id}/tool-calls/${callId}/decision`),
    )
      .send({ approved: true })
      .expect(200);
    const live = await as(
      JANE,
      request(b.app).get(`/sessions/${id}/async-tasks/wf-auth`),
    ).expect(200);
    expect(live.body.reauthRequired).toBe(true);
    await token(
      MALLORY,
      request(b.app).post(`/sessions/${id}/async-tasks/wf-auth/reauth`),
      IDP_REAUTH,
    ).expect(404);
    exchange.subjects.length = 0;
    exchange.fail = true;
    const failed = await token(
      JANE,
      request(b.app).post(`/sessions/${id}/async-tasks/wf-auth/reauth`),
      IDP_REAUTH,
    ).expect(400);
    expect(failed.body.error.message).toMatch(/authorization/);
    expect(signaler.calls).toEqual([]);
    expect(JSON.stringify(failed.body)).not.toContain(IDP_REAUTH);
    exchange.fail = false;
    exchange.subjects.length = 0;
    await token(
      JANE,
      request(b.app).post(`/sessions/${id}/async-tasks/wf-auth/reauth`),
      IDP_REAUTH,
    ).expect(202);
    expect(exchange.subjects).toEqual([IDP_REAUTH]);
    expect(signaler.calls).toHaveLength(1);
    expect(signaler.calls[0]).toMatchObject({
      namespace: 'default',
      workflowId: 'wf-auth',
      runId: 'run-1',
    });
    const opened = decryptTicket(signaler.calls[0].ticket, KEY);
    expect(opened.header).toMatchObject({
      workflowId: 'wf-auth',
      requestedBy: 'user:default/jane',
      trigger: 'model',
    });
    expect(opened.accessToken).toBe(ACCESS);
    signaler.fail = true;
    const refused = await token(
      JANE,
      request(b.app).post(`/sessions/${id}/async-tasks/wf-auth/reauth`),
      IDP_REAUTH,
    ).expect(502);
    expect(refused.body.error.message).toMatch(/signal/);
    expect(JSON.stringify(refused.body)).not.toContain(ACCESS);
    expect(signaler.calls).toHaveLength(1);
    await assertNoSecrets(world, b, [
      IDP_REAUTH,
      ACCESS,
      REFRESH,
      signaler.calls[0].ticket,
    ]);
  });
});
