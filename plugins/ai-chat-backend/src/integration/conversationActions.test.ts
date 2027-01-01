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

import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import { actionsRegistryServiceMock } from '@backstage/backend-test-utils/alpha';
import {
  callTool,
  say,
  waitForAbort,
} from '@kwkevinchan/ai-chat-harness/testing';
import type { JsonObject } from '@backstage/types';
import { registerConversationActions } from '../adapters/backstage/conversationActions';
import { BackstageConversations } from '../adapters/conversations/BackstageConversations';
import type { ConversationWaitSettings } from '../config/conversations';
import { createWorld, drain, janeFresh, mallory, until } from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;
type Backend = ReturnType<World['backend']>;

const write = callTool('w1', 'demo:write', { name: 'svc' });

describe('the actions on conversations', () => {
  let world: World;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  beforeEach(async () => {
    world = await createWorld();
  });

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    await world.cleanup();
  });

  /** A backend with the actions registered, called as Jane. */
  function setup(
    steps: Parameters<World['backend']>[0],
    settings: Partial<ConversationWaitSettings> = {},
  ) {
    const b = world.backend(steps);
    open.push(b.supervisor);
    const registry = actionsRegistryServiceMock();
    registerConversationActions({
      actionsRegistry: registry,
      auth: mockServices.auth(),
      conversations: new BackstageConversations({
        conversations: b.useCases.conversations,
        auth: mockServices.auth(),
        userInfo: mockServices.userInfo(),
      }),
      settings: {
        defaultWaitSeconds: 5,
        maxWaitSeconds: 10,
        chatPath: '/ai-chat',
        ...settings,
      },
      appBaseUrl: 'https://backstage.example.com',
    });
    const invoke = async (name: string, input: JsonObject) => {
      const { output } = await registry.invoke({
        id: `test:${name}`,
        input,
        credentials: mockCredentials.user(janeFresh.userRef),
      });
      return output as any;
    };
    return { b, registry, invoke };
  }

  async function approve(b: Backend, sessionId: string) {
    const items = await world.items.read(sessionId);
    const call = items.find(item => item.kind === 'tool_call');
    const result = await b.useCases.decideApproval.execute({
      principal: janeFresh,
      sessionId,
      callId: (call as { callId: string }).callId,
      decision: 'allow',
    });
    if (result.run) await drain(result.run);
  }

  const status = async (runId: string) => (await world.runRow(runId))?.status;

  it('registers five actions', async () => {
    const { registry } = setup([]);
    const { actions } = await registry.list();
    expect(actions.map(a => [a.name, a.attributes.readOnly])).toEqual([
      ['list-sessions', true],
      ['get-session', true],
      ['ask-session', false],
      ['get-run', true],
      ['cancel-run', false],
    ]);
  });

  it('lists and reads the own sessions and no others', async () => {
    const { b, invoke } = setup([]);
    const mine = await world.newSession();
    await world.sessions.update(mine.id, { title: 'Release plan' });
    await world.sessions.update((await world.newSession()).id, {
      title: 'Other',
    });
    await world.sessions.seedItems(
      mine.id,
      Array.from({ length: 25 }, (_, i) => ({
        kind: 'agent_message' as const,
        text: `report ${i + 1}`,
      })),
    );
    const theirs = await world.newSession(mallory);
    await b.useCases.shareSession.execute({
      principal: mallory,
      sessionId: theirs.id,
      audience: 'signed-in',
    });

    expect((await invoke('list-sessions', {})).sessions).toHaveLength(2);
    expect(await invoke('list-sessions', { query: 'release' })).toEqual({
      sessions: [
        {
          sessionId: mine.id,
          agentId: mine.agentId,
          title: 'Release plan',
          updatedAt: expect.any(String),
        },
      ],
    });
    const transcript = await invoke('get-session', { sessionId: mine.id });
    expect(transcript.messages).toHaveLength(20);
    expect(transcript).toMatchObject({ hasMore: true, nextBeforeSeq: 6 });
    expect(
      (await invoke('get-session', { sessionId: mine.id, beforeSeq: 6 }))
        .messages,
    ).toHaveLength(5);

    for (const sessionId of [theirs.id, 'no-such-session']) {
      for (const [name, input] of [
        ['get-session', { sessionId }],
        ['ask-session', { sessionId, message: 'Hello' }],
        ['get-run', { sessionId, runId: 'r' }],
        ['cancel-run', { sessionId, runId: 'r' }],
      ] as const) {
        await expect(invoke(name, input)).rejects.toMatchObject({
          name: 'NotFoundError',
        });
      }
    }
    await expect(invoke('ask-session', { message: 'Hi' })).rejects.toThrow(
      /Invalid input/,
    );
  });

  it('asks a session, points to the approval and reads the result', async () => {
    const { b, invoke } = setup([[write], [say('Written')]]);
    const session = await world.newSession();

    const asked = await invoke('ask-session', {
      sessionId: session.id,
      message: 'Write it',
    });
    expect(asked).toMatchObject({
      status: 'waiting_approval',
      approvalUrl: `https://backstage.example.com/ai-chat/${session.id}`,
      pendingApprovals: [{ toolId: 'demo:write' }],
    });
    // The tools and the memory of the session; no long tasks.
    expect(
      JSON.parse((await world.runRow(asked.runId))!.policy as string),
    ).toEqual({
      readOnly: false,
      longTasks: 'deny',
      personalMemory: 'allow',
    });
    const ids = { sessionId: session.id, runId: asked.runId };
    expect(await invoke('get-run', { ...ids, waitSeconds: 0 })).toMatchObject({
      status: 'waiting_approval',
      approvalUrl: expect.any(String),
    });

    await approve(b, session.id);
    expect(await invoke('get-run', ids)).toMatchObject({
      status: 'completed',
      finalText: 'Written',
    });
  });

  it('waits no longer than the caller asks and the server allows', async () => {
    const { invoke } = setup([waitForAbort], { maxWaitSeconds: 1 });
    const session = await world.newSession();

    const started = Date.now();
    const asked = await invoke('ask-session', {
      sessionId: session.id,
      message: 'Slow',
      waitSeconds: 0,
    });
    expect(asked).toMatchObject({ status: 'running' });
    const ids = { sessionId: session.id, runId: asked.runId };
    // Cut to one second.
    expect(await invoke('get-run', { ...ids, waitSeconds: 600 })).toMatchObject(
      { status: 'running' },
    );
    expect(Date.now() - started).toBeLessThan(5000);
    expect(await invoke('cancel-run', ids)).toEqual({ cancelled: true });
  });

  it('queues behind a busy session and follows the queued message', async () => {
    const { b, invoke } = setup([[write], [say('First')], [say('Second')]]);
    const session = await world.newSession();
    const first = await invoke('ask-session', {
      sessionId: session.id,
      message: 'Write it',
    });

    expect(
      await invoke('ask-session', {
        sessionId: session.id,
        message: 'Later',
        waitSeconds: 0,
      }),
    ).toMatchObject({
      status: 'queued',
      queuedId: expect.any(String),
      activeRunId: first.runId,
    });

    // The first run waits, so the queue is emptied and asked again.
    for (const message of await world.queue.list(session.id)) {
      await world.queue.remove(session.id, message.id);
    }
    const second = invoke('ask-session', {
      sessionId: session.id,
      message: 'Then this',
    });
    await until(async () => (await world.queue.list(session.id)).length === 1);
    await approve(b, session.id);
    const done = await second;
    expect(done).toMatchObject({ status: 'completed', finalText: 'Second' });
    expect(done.runId).not.toBe(first.runId);
    expect(await status(first.runId)).toBe('completed');
  });
});
