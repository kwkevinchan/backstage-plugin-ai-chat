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
import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import type { AgentRuntime } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  ScriptedModel,
  say,
  waitForAbort,
} from '@kwkevinchan/ai-chat-harness/testing';
import express from 'express';
import request from 'supertest';
import { createRouter } from '../adapters/http';
import { principalFromRequest } from '../adapters/backstage/principalFromRequest';
import { IMAGES } from '../__testUtils__/images';
import {
  createWorld,
  drain,
  janeFresh,
  testInputConfig,
  until,
} from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;
type Backend = ReturnType<World['backend']> & { app: express.Express };

const JANE = mockCredentials.user.header('user:default/jane');

function makeExternalRuntime(id: string, images: boolean): AgentRuntime {
  return {
    id,
    capabilities: { images, cancel: true },
    async *runTurn() {
      yield { type: 'text.delta', text: `reply from ${id}` };
    },
  };
}

function makeBlockingExternalRuntime(
  id: string,
  images: boolean,
): { runtime: AgentRuntime; release: () => void; started: Promise<void> } {
  let resolveStart!: () => void;
  let releaseTurn!: () => void;
  const started = new Promise<void>(resolve => {
    resolveStart = resolve;
  });
  const gate = new Promise<void>(resolve => {
    releaseTurn = resolve;
  });
  const runtime: AgentRuntime = {
    id,
    capabilities: { images, cancel: true },
    async *runTurn(_req) {
      resolveStart();
      await gate;
      yield { type: 'text.delta', text: `reply from ${id}` };
    },
  };
  return { runtime, release: releaseTurn, started };
}

/**
 * Full 2D image-capability matrix from the HTTP boundary across all model /
 * runtime states and all 6 image entry points:
 *   1. Upload attachment (POST /sessions/:id/attachments)
 *   2. Direct send (POST /sessions/:id/runs)
 *   3. Queue message (POST /sessions/:id/queue)
 *   4. Update queued message (PATCH /sessions/:id/queue/:queuedId)
 *   5. Insert during running run (POST /sessions/:id/runs/:runId/messages and
 *      POST /sessions/:id/queue/:queuedId/insert)
 *   6. Start next queued (afterRun auto-start and POST /sessions/:id/queue/resume)
 */
describe('image capability single-source matrix across all entry points', () => {
  let world: World;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    await world?.cleanup();
  });

  function mountApp(b: ReturnType<World['backend']>): Backend {
    open.push(b.supervisor);
    const httpAuth = mockServices.httpAuth({
      defaultCredentials: mockCredentials.none(),
    });
    const app = express()
      .use(
        createRouter({
          principal: req =>
            principalFromRequest(req, {
              httpAuth,
              userInfo: mockServices.userInfo(),
              auth: mockServices.auth(),
            }),
          useCases: b.useCases,
          inputConfig: testInputConfig,
          logger: b.logger,
        }),
      )
      .use(
        MiddlewareFactory.create({
          config: mockServices.rootConfig(),
          logger: mockServices.rootLogger(),
        }).error(),
      );
    return { ...b, app };
  }

  async function createSession(
    b: Backend,
    body: { agentId?: string; modelId?: string } = {},
  ): Promise<string> {
    const res = await request(b.app)
      .post('/sessions')
      .set('Authorization', JANE)
      .send(body)
      .expect(201);
    return res.body.id as string;
  }

  async function seedAttachment(sessionId: string): Promise<string> {
    const meta = await world.attachments.put({
      sessionId,
      ownerRef: janeFresh.userRef,
      mediaType: 'image/png',
      name: 'shot.png',
      bytes: IMAGES['image/png'],
      maxPending: 100,
    });
    return meta.id;
  }

  function uploadReq(b: Backend, sessionId: string) {
    return request(b.app)
      .post(`/sessions/${sessionId}/attachments`)
      .set('Authorization', JANE)
      .query({ name: 'shot.png' })
      .set('Content-Type', 'image/png')
      .send(IMAGES['image/png']);
  }

  async function setupMultiModelWorld(opts: { globalImages: boolean }) {
    const extNoImages = makeBlockingExternalRuntime('ext-no-images', false);
    const extWithImages = makeExternalRuntime('ext-with-images', true);
    world = await createWorld({
      images: { enabled: opts.globalImages },
      agentRuntimes: new Map<string, AgentRuntime>([
        ['ext-no-images', extNoImages.runtime],
        ['ext-with-images', extWithImages],
      ]),
      agents: {
        default: {
          title: 'Default',
          allowedModels: ['default', 'vision', 'text-only'],
        },
        'agent-text-override': {
          title: 'Agent Text Override',
          model: 'text-only',
          allowedModels: ['text-only', 'vision'],
        },
        'agent-vision-override': {
          title: 'Agent Vision Override',
          model: 'vision',
          allowedModels: ['vision', 'text-only'],
        },
        'agent-ext-no-images': {
          title: 'External No Images',
          runtime: 'ext-no-images',
        },
        'agent-ext-with-images': {
          title: 'External With Images',
          runtime: 'ext-with-images',
        },
      },
    });
    const visionModel = new ScriptedModel(
      [[say('vision-1')], [say('vision-2')], [say('vision-3')]],
      { images: true },
    );
    const textOnlyModel = new ScriptedModel(
      [[say('text-1')], [say('text-2')], [say('text-3')]],
      { images: false },
    );
    const b = mountApp(
      world.backend([[say('default-1')], [say('default-2')]], {
        models: new Map([
          ['vision', visionModel],
          ['text-only', textOnlyModel],
        ]),
        modelMetadata: new Map([
          ['vision', { id: 'vision', images: true, reasoning: false }],
          ['text-only', { id: 'text-only', images: false, reasoning: false }],
        ]),
      }),
    );
    return { b, extNoImages, visionModel, textOnlyModel };
  }

  it.each([
    {
      label: 'explicit text-only session model (global images=true)',
      globalImages: true,
      sessionBody: { agentId: 'default', modelId: 'text-only' },
    },
    {
      label:
        'agent.model override to text-only (global images=true, session.modelId unset)',
      globalImages: true,
      sessionBody: { agentId: 'agent-text-override' },
    },
    {
      label: 'global default images=false without override',
      globalImages: false,
      sessionBody: { agentId: 'default' },
    },
  ])(
    'consistently rejects all image entry points with 400 ImagesNotSupported for $label',
    async ({ globalImages, sessionBody }) => {
      const { b } = await setupMultiModelWorld({ globalImages });
      const sessionId = await createSession(b, sessionBody);
      // Pre-seed an attachment row directly to verify non-upload entry points
      // also enforce the same capability rule independently of upload.
      const attId = await seedAttachment(sessionId);

      // 1. Upload attachment
      const up = await uploadReq(b, sessionId).expect(400);
      expect(up.body.error.name).toBe('ImagesNotSupported');

      // 2. Direct send
      const sendRes = await request(b.app)
        .post(`/sessions/${sessionId}/runs`)
        .set('Authorization', JANE)
        .send({ text: 'inspect', attachmentIds: [attId] })
        .expect(400);
      expect(sendRes.body.error.name).toBe('ImagesNotSupported');

      // Start a blocking text-only run so queue & insert entry points can be tested.
      const blockingVision = new ScriptedModel([waitForAbort], {
        images: true,
      });
      const blockingText = new ScriptedModel([waitForAbort], { images: false });
      const blockingHost = mountApp(
        world.backend([waitForAbort], {
          models: new Map([
            ['vision', blockingVision],
            ['text-only', blockingText],
          ]),
          modelMetadata: new Map([
            ['vision', { id: 'vision', images: true, reasoning: false }],
            ['text-only', { id: 'text-only', images: false, reasoning: false }],
          ]),
        }),
      );
      const runHandle = await blockingHost.useCases.sendMessage.execute({
        principal: janeFresh,
        sessionId,
        text: 'hold run open',
      });
      const targetModel =
        sessionBody.agentId === 'default' && !sessionBody.modelId
          ? blockingHost.model
          : blockingText;
      await until(() => targetModel.inputs.length > 0);

      // 3. Queue message with image
      const queueRes = await request(blockingHost.app)
        .post(`/sessions/${sessionId}/queue`)
        .set('Authorization', JANE)
        .send({ text: 'queued with image', attachmentIds: [attId] })
        .expect(400);
      expect(queueRes.body.error.name).toBe('ImagesNotSupported');

      // 4. Update queued text-only message to attach an image
      const queuedText = await request(blockingHost.app)
        .post(`/sessions/${sessionId}/queue`)
        .set('Authorization', JANE)
        .send({ text: 'plain queued' })
        .expect(201);
      const updateRes = await request(blockingHost.app)
        .patch(`/sessions/${sessionId}/queue/${queuedText.body.id}`)
        .set('Authorization', JANE)
        .send({ attachmentIds: [attId] })
        .expect(400);
      expect(updateRes.body.error.name).toBe('ImagesNotSupported');

      // 5. Insert message with image into the running run
      const insertRes = await request(blockingHost.app)
        .post(`/sessions/${sessionId}/runs/${runHandle.runId}/messages`)
        .set('Authorization', JANE)
        .send({ text: 'insert with image', attachmentIds: [attId] })
        .expect(400);
      expect(insertRes.body.error.name).toBe('ImagesNotSupported');

      await blockingHost.supervisor.shutdown(0);
    },
  );

  it('rejects upload, send, queue, and queue update for external runtime with capabilities.images=false even when global images=true', async () => {
    const { b, extNoImages } = await setupMultiModelWorld({
      globalImages: true,
    });
    const sessionId = await createSession(b, {
      agentId: 'agent-ext-no-images',
    });
    const attId = await seedAttachment(sessionId);

    // 1. Upload
    const up = await uploadReq(b, sessionId).expect(400);
    expect(up.body.error.name).toBe('ImagesNotSupported');

    // 2. Direct send
    const sendRes = await request(b.app)
      .post(`/sessions/${sessionId}/runs`)
      .set('Authorization', JANE)
      .send({ text: 'send image', attachmentIds: [attId] })
      .expect(400);
    expect(sendRes.body.error.name).toBe('ImagesNotSupported');

    // Start a blocking external run to exercise queue and update-queue.
    const handle = await b.useCases.sendMessage.execute({
      principal: janeFresh,
      sessionId,
      text: 'start external run',
    });
    await extNoImages.started;

    // 3. Queue with image
    const queueRes = await request(b.app)
      .post(`/sessions/${sessionId}/queue`)
      .set('Authorization', JANE)
      .send({ text: 'queued image', attachmentIds: [attId] })
      .expect(400);
    expect(queueRes.body.error.name).toBe('ImagesNotSupported');

    // 4. Update queued message to attach image
    const queuedPlain = await request(b.app)
      .post(`/sessions/${sessionId}/queue`)
      .set('Authorization', JANE)
      .send({ text: 'queued plain' })
      .expect(201);
    const updateRes = await request(b.app)
      .patch(`/sessions/${sessionId}/queue/${queuedPlain.body.id}`)
      .set('Authorization', JANE)
      .send({ attachmentIds: [attId] })
      .expect(400);
    expect(updateRes.body.error.name).toBe('ImagesNotSupported');

    extNoImages.release();
    await drain(handle);
  });

  it('allows upload, send, queue, update, and insert for agent.model vision override and external runtime with capabilities.images=true even when global images=false', async () => {
    const { b } = await setupMultiModelWorld({ globalImages: false });

    // A. External runtime declaring capabilities.images: true
    const extSessionId = await createSession(b, {
      agentId: 'agent-ext-with-images',
    });
    const extUp = await uploadReq(b, extSessionId).expect(201);
    await request(b.app)
      .post(`/sessions/${extSessionId}/runs`)
      .set('Authorization', JANE)
      .send({ text: 'look at this', attachmentIds: [extUp.body.id] })
      .expect(200);

    // B. Native agent with agent.model = 'vision' override while global images=false
    const visionSessionId = await createSession(b, {
      agentId: 'agent-vision-override',
    });
    const up = await uploadReq(b, visionSessionId).expect(201);
    const attId = up.body.id as string;

    const blockingVision = new ScriptedModel([waitForAbort, [say('done')]], {
      images: true,
    });
    const blockingHost = mountApp(
      world.backend([waitForAbort], {
        models: new Map([
          ['vision', blockingVision],
          ['text-only', new ScriptedModel([[say('no')]], { images: false })],
        ]),
        modelMetadata: new Map([
          ['vision', { id: 'vision', images: true, reasoning: false }],
          ['text-only', { id: 'text-only', images: false, reasoning: false }],
        ]),
      }),
    );

    const handle = await blockingHost.useCases.sendMessage.execute({
      principal: janeFresh,
      sessionId: visionSessionId,
      text: 'start vision run',
      attachmentIds: [attId],
    });
    await until(() => blockingVision.inputs.length > 0);

    // Queue with image succeeds
    const queued = await request(blockingHost.app)
      .post(`/sessions/${visionSessionId}/queue`)
      .set('Authorization', JANE)
      .send({ text: 'queued vision', attachmentIds: [attId] })
      .expect(201);
    expect(queued.body.attachments).toHaveLength(1);

    // Update queued with image succeeds
    const updated = await request(blockingHost.app)
      .patch(`/sessions/${visionSessionId}/queue/${queued.body.id}`)
      .set('Authorization', JANE)
      .send({ text: 'queued vision edited', attachmentIds: [attId] })
      .expect(200);
    expect(updated.body.attachments).toHaveLength(1);

    // Insert with image succeeds
    const inserted = await request(blockingHost.app)
      .post(`/sessions/${visionSessionId}/runs/${handle.runId}/messages`)
      .set('Authorization', JANE)
      .send({ text: 'inserted vision', attachmentIds: [attId] })
      .expect(201);
    expect(inserted.body.attachments).toHaveLength(1);

    await blockingHost.supervisor.shutdown(0);
  });

  it('pauses queue cleanly without dropping images or crashing when switching to a text-only model after queuing an image, rejects resume with 400 ImagesNotSupported, and resumes cleanly after switching back or removing the image', async () => {
    world = await createWorld({
      images: { enabled: true },
      agents: {
        default: {
          title: 'Default',
          allowedModels: ['vision', 'text-only'],
          model: 'vision',
        },
      },
    });
    let releaseFirstRun!: () => void;
    const firstRunGate = new Promise<void>(resolve => {
      releaseFirstRun = resolve;
    });
    let firstRunStarted!: () => void;
    const startedPromise = new Promise<void>(resolve => {
      firstRunStarted = resolve;
    });
    const visionInputs: Array<{
      system?: string;
      messages: Array<{ role: string; content: string; images?: unknown[] }>;
    }> = [];
    let visionCallCount = 0;
    const visionModel = {
      capabilities: { images: true, reasoning: false },
      async *stream(input: {
        system?: string;
        messages: Array<{ role: string; content: string; images?: unknown[] }>;
      }) {
        if (input.system?.includes('Title')) {
          yield say('Session title');
          return;
        }
        visionInputs.push(input);
        visionCallCount += 1;
        if (visionCallCount === 1) {
          firstRunStarted();
          await firstRunGate;
          yield say('first done');
          return;
        }
        yield say('resumed with image');
      },
    };
    const textOnlyModel = new ScriptedModel([[say('text only reply')]], {
      images: false,
    });
    const b = mountApp(
      world.backend([[say('unused')]], {
        models: new Map<string, any>([
          ['vision', visionModel],
          ['text-only', textOnlyModel],
        ]),
        modelMetadata: new Map([
          ['vision', { id: 'vision', images: true, reasoning: false }],
          ['text-only', { id: 'text-only', images: false, reasoning: false }],
        ]),
      }),
    );

    const sessionId = await createSession(b, {
      agentId: 'default',
      modelId: 'vision',
    });
    const up = await uploadReq(b, sessionId).expect(201);
    const attId = up.body.id as string;

    // 1. Start a vision run and queue a follow-up message carrying the image.
    const firstHandle = await b.useCases.sendMessage.execute({
      principal: janeFresh,
      sessionId,
      text: 'first message',
    });
    await startedPromise;

    const queued = await request(b.app)
      .post(`/sessions/${sessionId}/queue`)
      .set('Authorization', JANE)
      .send({ text: 'follow-up with shot', attachmentIds: [attId] })
      .expect(201);

    // 2. Mid-conversation: switch session model to text-only while first run is active.
    await request(b.app)
      .patch(`/sessions/${sessionId}`)
      .set('Authorization', JANE)
      .send({ modelId: 'text-only' })
      .expect(200);

    // 3. Finish the first run normally -> afterRun must NOT pop the queued message,
    //    must NOT drop its image, must NOT start a run on text-only, and must NOT
    //    log an unexpected error; instead the queue transitions cleanly to paused.
    releaseFirstRun();
    const events = await drain(firstHandle);
    const queueEvent = events.find(event => event.type === 'queue.state');
    expect(queueEvent).toMatchObject({
      type: 'queue.state',
      paused: true,
    });
    expect(b.logger.error).not.toHaveBeenCalled();
    expect(textOnlyModel.inputs).toHaveLength(0);

    // Verify queued item and its image attachment remain intact in the paused queue.
    const queueView = await request(b.app)
      .get(`/sessions/${sessionId}/queue`)
      .set('Authorization', JANE)
      .expect(200);
    expect(queueView.body.paused).toBe(true);
    expect(queueView.body.items).toHaveLength(1);
    expect(queueView.body.items[0].id).toBe(queued.body.id);
    expect(queueView.body.items[0].attachments).toHaveLength(1);
    expect(queueView.body.items[0].attachments[0].id).toBe(attId);

    // 4. Manual resume while still on text-only returns 400 ImagesNotSupported
    //    and leaves the queued message untouched.
    const resumeBlocked = await request(b.app)
      .post(`/sessions/${sessionId}/queue/resume`)
      .set('Authorization', JANE)
      .expect(400);
    expect(resumeBlocked.body.error.name).toBe('ImagesNotSupported');
    expect(textOnlyModel.inputs).toHaveLength(0);

    // 5. Switch session back to vision -> manual resume succeeds with the original image!
    await request(b.app)
      .patch(`/sessions/${sessionId}`)
      .set('Authorization', JANE)
      .send({ modelId: 'vision' })
      .expect(200);

    await request(b.app)
      .post(`/sessions/${sessionId}/queue/resume`)
      .set('Authorization', JANE)
      .expect(200);

    await until(() =>
      visionInputs.some(input =>
        input.messages.some(m => m.content === 'follow-up with shot'),
      ),
    );
    const resumedInput = visionInputs.find(input =>
      input.messages.some(m => m.content === 'follow-up with shot'),
    )!;
    expect(resumedInput.messages.at(-1)).toMatchObject({
      role: 'user',
      content: 'follow-up with shot',
      images: [{ attachmentId: attId }],
    });

    // 6. Alternative recovery path: remove image from queued message via PATCH
    //    while on text-only model -> allowed, and resume succeeds on text-only!
    let releaseHold!: () => void;
    const holdGate = new Promise<void>(resolve => {
      releaseHold = resolve;
    });
    let holdStarted!: () => void;
    const holdStartedPromise = new Promise<void>(resolve => {
      holdStarted = resolve;
    });
    const holdVisionModel = {
      capabilities: { images: true, reasoning: false },
      async *stream(input: { system?: string }) {
        if (input.system?.includes('Title')) {
          yield say('Session title');
          return;
        }
        holdStarted();
        await holdGate;
        yield say('held done');
      },
    };
    const holdHost = mountApp(
      world.backend([[say('unused')]], {
        models: new Map<string, any>([
          ['vision', holdVisionModel],
          ['text-only', textOnlyModel],
        ]),
        modelMetadata: new Map([
          ['vision', { id: 'vision', images: true, reasoning: false }],
          ['text-only', { id: 'text-only', images: false, reasoning: false }],
        ]),
      }),
    );

    const holdHandle = await holdHost.useCases.sendMessage.execute({
      principal: janeFresh,
      sessionId,
      text: 'hold for patch-remove test',
    });
    await holdStartedPromise;

    const queued2 = await request(holdHost.app)
      .post(`/sessions/${sessionId}/queue`)
      .set('Authorization', JANE)
      .send({ text: 'remove image later', attachmentIds: [attId] })
      .expect(201);

    await request(holdHost.app)
      .patch(`/sessions/${sessionId}`)
      .set('Authorization', JANE)
      .send({ modelId: 'text-only' })
      .expect(200);

    releaseHold();
    await drain(holdHandle);

    // Clearing attachmentIds on text-only model is permitted so the user can unblock the queue.
    await request(holdHost.app)
      .patch(`/sessions/${sessionId}/queue/${queued2.body.id}`)
      .set('Authorization', JANE)
      .send({ attachmentIds: [] })
      .expect(200);

    await request(holdHost.app)
      .post(`/sessions/${sessionId}/queue/resume`)
      .set('Authorization', JANE)
      .expect(200);

    await until(() => textOnlyModel.inputs.length >= 1);
    expect(textOnlyModel.inputs[0].messages.at(-1)).toMatchObject({
      role: 'user',
      content: 'remove image later',
    });
  });

  it('rejects inserting a queued image message into a running text-only run with 400 ImagesNotSupported', async () => {
    world = await createWorld({
      images: { enabled: true },
      agents: {
        default: {
          title: 'Default',
          allowedModels: ['vision', 'text-only'],
          model: 'vision',
        },
      },
    });
    const textOnlyBlocking = new ScriptedModel([waitForAbort], {
      images: false,
    });
    const b = mountApp(
      world.backend([waitForAbort], {
        models: new Map([
          ['vision', new ScriptedModel([waitForAbort], { images: true })],
          ['text-only', textOnlyBlocking],
        ]),
        modelMetadata: new Map([
          ['vision', { id: 'vision', images: true, reasoning: false }],
          ['text-only', { id: 'text-only', images: false, reasoning: false }],
        ]),
      }),
    );

    const sessionId = await createSession(b, {
      agentId: 'default',
      modelId: 'vision',
    });
    const up = await uploadReq(b, sessionId).expect(201);
    const attId = up.body.id as string;

    // Start a run with per-message modelId override to text-only while session.modelId stays vision.
    const handle = await b.useCases.sendMessage.execute({
      principal: janeFresh,
      sessionId,
      text: 'run on text-only',
      modelId: 'text-only',
    });
    await until(() => textOnlyBlocking.inputs.length > 0);

    // Direct insert with image into the text-only run is rejected.
    const directInsert = await request(b.app)
      .post(`/sessions/${sessionId}/runs/${handle.runId}/messages`)
      .set('Authorization', JANE)
      .send({ text: 'direct insert image', attachmentIds: [attId] })
      .expect(400);
    expect(directInsert.body.error.name).toBe('ImagesNotSupported');

    // Queueing with image succeeds because the session's next-turn model is still vision,
    // but promoting that queued image message into the currently running text-only run is rejected.
    const queued = await request(b.app)
      .post(`/sessions/${sessionId}/queue`)
      .set('Authorization', JANE)
      .send({ text: 'queued for vision', attachmentIds: [attId] })
      .expect(201);

    const queueInsert = await request(b.app)
      .post(`/sessions/${sessionId}/queue/${queued.body.id}/insert`)
      .set('Authorization', JANE)
      .send({ runId: handle.runId })
      .expect(400);
    expect(queueInsert.body.error.name).toBe('ImagesNotSupported');

    // Verify the queued message is still safely in the queue.
    const q = await request(b.app)
      .get(`/sessions/${sessionId}/queue`)
      .set('Authorization', JANE)
      .expect(200);
    expect(q.body.items).toHaveLength(1);
    expect(q.body.items[0].id).toBe(queued.body.id);

    await b.supervisor.shutdown(0);
  });
});
