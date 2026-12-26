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

import { createServiceFactory } from '@backstage/backend-plugin-api';
import { actionsServiceRef } from '@backstage/backend-plugin-api/alpha';
import { metricsServiceFactory } from '@backstage/backend-defaults/alpha';
import exampleModule from '@kwkevinchan/backstage-plugin-ai-chat-backend-module-example';
import {
  mockCredentials,
  mockServices,
  startTestBackend,
} from '@backstage/backend-test-utils';
import { AuthorizeResult } from '@backstage/plugin-permission-common';
import knex from 'knex';
import request from 'supertest';
import { RunSupervisor, TITLE_PROMPT_MARK } from './application';
import {
  parseSse,
  readMessage,
} from './adapters/http/__testUtils__/uiMessageStream';
import { createDb, FakeActions, LlmServer } from './__testUtils__';
import { aiChatPlugin } from './plugin';
import {
  alice,
  bob,
  call,
  type ChatBackendArgs,
  startChatBackend,
  text,
} from './__testUtils__/aiChatPlugin';

describe('aiChatPlugin', () => {
  let llm: LlmServer;
  let answers: string[];
  let actions: FakeActions;
  let auditEvents: string[];
  let stopBackend: () => Promise<void>;

  afterEach(async () => {
    await llm?.close();
  });

  async function startBackend(...args: ChatBackendArgs) {
    answers = [];
    const started = await startChatBackend(() => answers, ...args);
    llm = started.llm;
    actions = started.actions;
    auditEvents = started.auditEvents;
    stopBackend = started.stop;
    return started.server;
  }

  it('does not start when the SQLite pool allows more than one connection', async () => {
    const db = knex({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      pool: { min: 1, max: 2 },
      useNullAsDefault: true,
    });
    try {
      await expect(
        startTestBackend({
          features: [
            aiChatPlugin,
            mockServices.rootConfig.factory({
              data: {
                aiChat: {
                  llm: { baseUrl: 'http://127.0.0.1:9', model: 'test-model' },
                },
              },
            }),
            mockServices.database.factory({ knex: db }),
            mockServices.auditor.mock().factory,
            mockServices.httpAuth.factory({
              defaultCredentials: mockCredentials.none(),
            }),
            createServiceFactory({
              service: actionsServiceRef,
              deps: {},
              factory: () => new FakeActions([]),
            }),
          ],
        }),
      ).rejects.toThrow(/one SQLite connection/);
    } finally {
      await db.destroy();
    }
  });

  it('schedules session retention every hour, and a retention of 0 deletes nothing', async () => {
    const scheduler = mockServices.scheduler.mock();
    const db = await createDb();
    try {
      await startTestBackend({
        features: [
          aiChatPlugin,
          mockServices.rootConfig.factory({
            data: {
              aiChat: {
                llm: { baseUrl: 'http://127.0.0.1:9', model: 'test-model' },
                retention: { days: 0 },
              },
            },
          }),
          mockServices.database.factory({ knex: db }),
          mockServices.auditor.mock().factory,
          mockServices.httpAuth.factory({
            defaultCredentials: mockCredentials.none(),
          }),
          scheduler.factory,
          createServiceFactory({
            service: actionsServiceRef,
            deps: {},
            factory: () => new FakeActions([]),
          }),
        ],
      });
      const task = scheduler.scheduleTask.mock.calls
        .map(scheduled => scheduled[0])
        .find(options => options.id === 'ai-chat-purge-expired-sessions');
      expect(task).toMatchObject({
        frequency: { hours: 1 },
        timeout: { minutes: 5 },
      });
      if (!task) throw new Error('retention task was not scheduled');
      await db('sessions').insert({
        id: 'old-session',
        owner_ref: 'user:default/alice',
        agent_id: 'default',
        enabled_toolsets: '[]',
        pinned: false,
        created_at: '2020-01-01T00:00:00.000Z',
        updated_at: '2020-01-01T00:00:00.000Z',
      });
      await task.fn(new AbortController().signal);
      expect(await db('sessions').where({ id: 'old-session' })).toHaveLength(1);
    } finally {
      await db.destroy();
    }
  });

  it('registers the session read permission and its rules', async () => {
    const server = await startBackend();
    const metadata = await request(server)
      .get('/api/ai-chat/.well-known/backstage/permissions/metadata')
      .set('Authorization', alice);
    expect(metadata.status).toBe(200);
    expect(metadata.body.permissions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'ai-chat.session.read' }),
      ]),
    );
    expect(
      metadata.body.rules
        .filter(
          (rule: { resourceType: string }) =>
            rule.resourceType === 'ai-chat-session',
        )
        .map((rule: { name: string }) => rule.name)
        .sort(),
    ).toEqual([
      'IS_SESSION_OWNER',
      'IS_SHARED_WITH',
      'IS_SHARED_WITH_SIGNED_IN_USERS',
    ]);
  });

  it('registers the run cancel permission on the session resource (D-38)', async () => {
    const server = await startBackend();
    const metadata = await request(server)
      .get('/api/ai-chat/.well-known/backstage/permissions/metadata')
      .set('Authorization', alice);
    expect(metadata.status).toBe(200);
    expect(metadata.body.permissions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'ai-chat.run.cancel',
          resourceType: 'ai-chat-session',
        }),
      ]),
    );
  });

  it.each([
    [false, 404],
    [true, 202],
  ])(
    'with permission.enabled %s and a policy that allows everything, a sharee who stops the run gets %s (D-38)',
    async (enabled, status) => {
      // A policy that allows everything: ALLOW to every request.
      const allowAll = async (requests: unknown[]) =>
        requests.map(() => ({ result: AuthorizeResult.ALLOW } as const));
      const server = await startBackend(
        undefined,
        [
          mockServices.permissions.mock({
            authorize: allowAll,
            authorizeConditional: allowAll,
          }).factory,
        ],
        { permission: { enabled } },
      );
      answers = [call('demo_change-thing', { name: 'x' })];
      const { body } = await request(server)
        .post('/api/ai-chat/sessions')
        .set('Authorization', alice);
      const base = `/api/ai-chat/sessions/${body.id}`;
      const sent = await request(server)
        .post(`${base}/runs`)
        .set('Authorization', alice)
        .send({ text: 'change x' });
      await parseSse(sent.text);
      await request(server)
        .post(`${base}/shares`)
        .set('Authorization', alice)
        .send({ subjectRef: 'user:default/bob' })
        .expect(201);
      const view = await request(server)
        .get(base)
        .set('Authorization', alice)
        .expect(200);
      expect(view.body.run.status).toBe('waiting_approval');
      const runId = view.body.run.id;
      await request(server)
        .post(`${base}/runs/${runId}/cancel`)
        .set('Authorization', bob)
        .expect(status);
      const after = await request(server)
        .get(base)
        .set('Authorization', alice)
        .expect(200);
      expect(
        after.body.runs.find((run: { id: string }) => run.id === runId).status,
      ).toBe(enabled ? 'cancelled' : 'waiting_approval');
    },
  );

  it('registers the toolset use permission and its rule (T-08)', async () => {
    const server = await startBackend();
    const metadata = await request(server)
      .get('/api/ai-chat/.well-known/backstage/permissions/metadata')
      .set('Authorization', alice);
    expect(metadata.status).toBe(200);
    expect(metadata.body.permissions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'ai-chat.toolset.use',
          resourceType: 'ai-chat-toolset',
        }),
      ]),
    );
    expect(
      metadata.body.rules
        .filter(
          (rule: { resourceType: string }) =>
            rule.resourceType === 'ai-chat-toolset',
        )
        .map((rule: { name: string }) => rule.name),
    ).toEqual(['IS_TOOLSET']);
  });
  it('refuses a request without credentials (401) and a service token (403)', async () => {
    const server = await startBackend();
    const none = await request(server).get('/api/ai-chat/sessions');
    const service = await request(server)
      .get('/api/ai-chat/sessions')
      .set('Authorization', mockCredentials.service.header());
    expect([none.status, service.status]).toEqual([401, 403]);
  });

  it('refuses a signed-in share without credentials (401) and with a service token (403)', async () => {
    const server = await startBackend();
    const created = await request(server)
      .post('/api/ai-chat/sessions')
      .set('Authorization', alice)
      .expect(201);
    await request(server)
      .post(`/api/ai-chat/sessions/${created.body.id}/shares`)
      .set('Authorization', alice)
      .send({ audience: 'signed-in' })
      .expect(201);
    const path = `/api/ai-chat/sessions/${created.body.id}`;
    const none = await request(server).get(path);
    const service = await request(server)
      .get(path)
      .set('Authorization', mockCredentials.service.header());
    expect([none.status, service.status]).toEqual([401, 403]);
    await request(server).get(path).set('Authorization', bob).expect(200);
  });

  it('tells GET /input-config whether signed-in shares are enabled', async () => {
    const server = await startBackend();
    const res = await request(server)
      .get('/api/ai-chat/input-config')
      .set('Authorization', alice)
      .expect(200);
    expect(res.body.sharing).toEqual({ signedInUsers: true });
  });

  it('creates, lists, reads and deletes sessions of the user only', async () => {
    const server = await startBackend();
    const created = await request(server)
      .post('/api/ai-chat/sessions')
      .set('Authorization', alice)
      .expect(201);
    expect(created.body).toMatchObject({
      id: expect.any(String),
      ownerRef: 'user:default/alice',
      enabledToolsets: ['default'],
    });
    const id = created.body.id;

    const list = await request(server)
      .get('/api/ai-chat/sessions')
      .set('Authorization', alice)
      .expect(200);
    expect(list.body.items.map((s: any) => s.id)).toEqual([id]);
    const bobList = await request(server)
      .get('/api/ai-chat/sessions')
      .set('Authorization', bob)
      .expect(200);
    expect(bobList.body.items).toEqual([]);

    await request(server)
      .get(`/api/ai-chat/sessions/${id}`)
      .set('Authorization', bob)
      .expect(404);
    await request(server)
      .delete(`/api/ai-chat/sessions/${id}`)
      .set('Authorization', bob)
      .expect(404);
    const detail = await request(server)
      .get(`/api/ai-chat/sessions/${id}`)
      .set('Authorization', alice)
      .expect(200);
    expect(detail.body).toMatchObject({
      session: { id },
      items: [],
      awaitingDecision: [],
      resumable: false,
    });
    await request(server)
      .delete(`/api/ai-chat/sessions/${id}`)
      .set('Authorization', alice)
      .expect(204);
    await request(server)
      .get(`/api/ai-chat/sessions/${id}`)
      .set('Authorization', alice)
      .expect(404);
  });

  it('ends its runs before the plugins stop taking requests, once (H-11, H-04a)', async () => {
    const statuses: number[] = [];
    let server: Awaited<ReturnType<typeof startBackend>> | undefined;
    const shutdown = jest
      .spyOn(RunSupervisor.prototype, 'shutdown')
      .mockImplementation(async () => {
        // A notice sent now goes through the HTTP router of another plugin;
        // the router of this plugin tells whether the routers still answer.
        const res = await request(server!)
          .get('/api/ai-chat/sessions')
          .set('Authorization', alice);
        statuses.push(res.status);
      });
    try {
      server = await startBackend();
      await stopBackend();
      expect(shutdown).toHaveBeenCalledTimes(1);
      expect(statuses).toEqual([200]);
    } finally {
      shutdown.mockRestore();
    }
  });

  it('streams the answer of a message', async () => {
    const server = await startBackend();
    answers = [text('Hello there')];
    const { body } = await request(server)
      .post('/api/ai-chat/sessions')
      .set('Authorization', alice);
    const res = await request(server)
      .post(`/api/ai-chat/sessions/${body.id}/runs`)
      .set('Authorization', alice)
      .send({ text: 'hi' })
      .expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/event-stream/);
    expect(res.headers['x-vercel-ai-ui-message-stream']).toBe('v1');
    const message = await readMessage(await parseSse(res.text));
    expect(message.parts).toEqual([
      { type: 'step-start' },
      { type: 'text', text: 'Hello there', state: 'done' },
    ]);
    expect(llm.requests[0].body).toMatchObject({
      model: 'test-model',
      stream: true,
    });
  });

  it('answers a refused request with an error status, not a stream', async () => {
    const server = await startBackend();
    const { body } = await request(server)
      .post('/api/ai-chat/sessions')
      .set('Authorization', alice);
    const url = `/api/ai-chat/sessions/${body.id}/runs`;
    await request(server)
      .post(url)
      .set('Authorization', alice)
      .send({ text: '' })
      .expect(400);
    const missing = await request(server)
      .post('/api/ai-chat/sessions/nope/runs')
      .set('Authorization', alice)
      .send({ text: 'hi' })
      .expect(404);
    expect(missing.headers['content-type']).toMatch(/json/);
    await request(server)
      .post(url)
      .set('Authorization', bob)
      .send({ text: 'hi' })
      .expect(404);
  });

  it('runs a read-only action at once, and waits for approval of another', async () => {
    const server = await startBackend();
    answers = [
      call('demo_list-things', {}),
      text('One thing.'),
      call('demo_change-thing', { name: 'x' }),
      text('Changed.'),
    ];
    const { body } = await request(server)
      .post('/api/ai-chat/sessions')
      .set('Authorization', alice);
    const base = `/api/ai-chat/sessions/${body.id}`;

    const first = await request(server)
      .post(`${base}/runs`)
      .set('Authorization', alice)
      .send({ text: 'list' });
    await readMessage(await parseSse(first.text));
    expect(actions.invocations.map(i => i.id)).toEqual(['demo:list-things']);

    const second = await request(server)
      .post(`${base}/runs`)
      .set('Authorization', alice)
      .send({ text: 'change x' });
    const chunks = await parseSse(second.text);
    const request1 = chunks.find(
      c => c.type === 'tool-approval-request',
    ) as any;
    expect(request1).toBeDefined();
    expect(actions.invocations).toHaveLength(1);
    const callId = request1.approvalId;

    // Someone else cannot decide.
    await request(server)
      .post(`${base}/tool-calls/${callId}/decision`)
      .set('Authorization', bob)
      .send({ approved: true })
      .expect(404);
    expect(actions.invocations).toHaveLength(1);

    const approved = await request(server)
      .post(`${base}/tool-calls/${callId}/decision`)
      .set('Authorization', alice)
      .send({ approved: true })
      .expect(200);
    const after = await parseSse(approved.text);
    expect(after.map(c => c.type)).toContain('tool-output-available');
    expect(after[after.length - 1]).toMatchObject({ type: 'finish' });
    expect(actions.invocations.map(i => [i.id, i.input])).toEqual([
      ['demo:list-things', {}],
      ['demo:change-thing', { name: 'x' }],
    ]);

    // Only once.
    const again = await request(server)
      .post(`${base}/tool-calls/${callId}/decision`)
      .set('Authorization', alice)
      .send({ approved: true })
      .expect(200);
    expect(again.body).toEqual({ approved: true });
    expect(actions.invocations).toHaveLength(2);
    expect(auditEvents).toEqual([
      'run-start',
      'run-start',
      'tool-call-approve',
      'tool-call-invoke',
    ]);
  });

  it('measures the runs on the metrics service of Backstage with no OpenTelemetry SDK installed, and the chat works as before (O-01)', async () => {
    const logger = mockServices.logger.mock();
    const server = await startBackend(undefined, [
      // The default of Backstage, named here: without an SDK its meter does nothing.
      metricsServiceFactory,
      logger.factory,
    ]);
    answers = [call('demo_list-things', {}), text('One thing.')];
    const { body } = await request(server)
      .post('/api/ai-chat/sessions')
      .set('Authorization', alice);
    const res = await request(server)
      .post(`/api/ai-chat/sessions/${body.id}/runs`)
      .set('Authorization', alice)
      .send({ text: 'list' });
    const chunks = await parseSse(res.text);
    expect(chunks[chunks.length - 1]).toMatchObject({ type: 'finish' });
    expect(actions.invocations.map(i => i.id)).toEqual(['demo:list-things']);

    const messages = (logger.info as jest.Mock).mock.calls.map(c => c[0]);
    expect(messages).toEqual(
      expect.arrayContaining(['Model call', 'Tool call', 'Run ended']),
    );
    const warnings = [
      ...(logger.warn as jest.Mock).mock.calls,
      ...(logger.error as jest.Mock).mock.calls,
    ].map(c => c[0]);
    expect(warnings).not.toContain(
      'Could not record a measurement of the AI chat',
    );
  });

  it('offers only update_plan in the first step of an agent with planning: required, then every tool, and streams the plan (X-06, X-07)', async () => {
    const server = await startBackend(undefined, [exampleModule]);
    const plan = {
      items: [
        { text: 'Find the documentation', status: 'in_progress' },
        { text: 'Answer with the link', status: 'pending' },
      ],
    };
    answers = [
      call('update_plan', plan),
      call('demo_list-things', {}),
      text('Done.'),
    ];
    const toolNames = () =>
      llm.requests
        .map(r => r.body)
        .filter(
          body =>
            !String(
              body.messages?.find(
                (message: { role?: string }) => message.role === 'system',
              )?.content,
            ).startsWith(TITLE_PROMPT_MARK),
        )
        .map(body =>
          (body.tools ?? []).map(
            (t: { function: { name: string } }) => t.function.name,
          ),
        );

    const created = await request(server)
      .post('/api/ai-chat/sessions')
      .set('Authorization', alice)
      .send({ agentId: 'guide' })
      .expect(201);
    const base = `/api/ai-chat/sessions/${created.body.id}`;
    const res = await request(server)
      .post(`${base}/runs`)
      .set('Authorization', alice)
      .send({ text: 'how do I start?' })
      .expect(200);
    const message = await readMessage(await parseSse(res.text));

    const [first, second] = toolNames();
    expect(first).toEqual(['update_plan']);
    expect(second).toEqual(
      expect.arrayContaining(['load_skill', 'load_tools', 'update_plan']),
    );
    expect(actions.invocations.map(i => i.id)).toEqual(['demo:list-things']);
    expect(message.parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'data-plan', data: plan }),
        expect.objectContaining({
          type: 'tool-update_plan',
          state: 'output-available',
          input: plan,
          output: 'Plan updated.',
        }),
      ]),
    );

    const tools = await request(server)
      .get(`${base}/tools`)
      .set('Authorization', alice)
      .expect(200);
    expect(tools.body.items.map((t: { id: string }) => t.id)).toContain(
      'update_plan',
    );

    // An agent without planning gets every tool in its first step.
    const plain = await request(server)
      .post('/api/ai-chat/sessions')
      .set('Authorization', alice)
      .expect(201);
    answers = [text('Hi.')];
    const before = toolNames().length;
    await request(server)
      .post(`/api/ai-chat/sessions/${plain.body.id}/runs`)
      .set('Authorization', alice)
      .send({ text: 'hi' })
      .expect(200);
    expect(toolNames()[before]).toEqual(
      expect.arrayContaining(['load_skill', 'load_tools', 'update_plan']),
    );
  });

  it('denies through the route', async () => {
    const server = await startBackend();
    answers = [call('demo_change-thing', { name: 'x' }), text('Not done.')];
    const { body } = await request(server)
      .post('/api/ai-chat/sessions')
      .set('Authorization', alice);
    const base = `/api/ai-chat/sessions/${body.id}`;
    const first = await request(server)
      .post(`${base}/runs`)
      .set('Authorization', alice)
      .send({ text: 'change x' });
    const callId = (
      (await parseSse(first.text)).find(
        c => c.type === 'tool-approval-request',
      ) as any
    ).approvalId;
    const res = await request(server)
      .post(`${base}/tool-calls/${callId}/decision`)
      .set('Authorization', alice)
      .send({ approved: false })
      .expect(200);
    expect((await parseSse(res.text)).map(c => c.type)).toContain(
      'tool-output-denied',
    );
    expect(actions.invocations).toEqual([]);
  });

  it('shows the user a fixed text, not the answer of the model server, when the model fails', async () => {
    const server = await startBackend(() => ({
      status: 500,
      type: 'application/json',
      body: '{"error":"down: key sk-live-12345 rejected"}',
    }));
    const { body } = await request(server)
      .post('/api/ai-chat/sessions')
      .set('Authorization', alice);
    const res = await request(server)
      .post(`/api/ai-chat/sessions/${body.id}/runs`)
      .set('Authorization', alice)
      .send({ text: 'hi' })
      .expect(200);
    const chunks = await parseSse(res.text);
    expect(chunks.map(c => c.type).slice(-2)).toEqual(['data-run', 'error']);
    expect(chunks[chunks.length - 2]).toMatchObject({
      type: 'data-run',
      data: { status: 'failed', endReason: 'model_server_error' },
    });
    expect(chunks[chunks.length - 1]).toEqual({
      type: 'error',
      errorText: 'The model server had an error.',
    });
    expect(res.text).not.toContain('sk-live');
    expect(res.text).not.toContain('down');
  });
});
