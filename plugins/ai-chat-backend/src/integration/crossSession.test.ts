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
  callTool,
  say,
  think,
  type ScriptedStep,
} from '@kwkevinchan/ai-chat-harness/testing';
import type { ModelInput } from '@kwkevinchan/ai-chat-harness';
import { CROSS_SESSION_TOOL_IDS } from '../application';
import { createWorld, drain, janeFresh, mallory, until } from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;
type Backend = ReturnType<World['backend']>;

const settings = {
  maxDepth: 2,
  defaultWaitSeconds: 20,
  maxWaitSeconds: 50,
  chatPath: '/ai-chat',
  appBaseUrl: 'http://localhost:3000',
};

const offered = (input: ModelInput) =>
  (input.tools ?? [])
    .map(tool => tool.id)
    .filter(id => CROSS_SESSION_TOOL_IDS.includes(id));

describe('the tools on the other sessions of a user', () => {
  let world: World;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  beforeEach(async () => {
    world = await createWorld();
  });

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    await world.cleanup();
  });

  function backend(
    script: ScriptedStep[],
    crossSession: typeof settings | null = settings,
  ) {
    const b = world.backend(script, crossSession ? { crossSession } : {});
    open.push(b.supervisor);
    return b;
  }

  async function session(title: string, owner = janeFresh) {
    const { id } = await world.newSession(owner);
    await world.sessions.update(id, { title });
    return id;
  }

  async function send(
    b: Backend,
    sessionId: string,
    text: string,
    principal = janeFresh,
  ) {
    const handle = await b.useCases.sendMessage.execute({
      principal,
      sessionId,
      text,
    });
    await drain(handle);
    return handle.runId;
  }

  /** The decision of the user in the chat page, on the last tool call. */
  async function decide(b: Backend, sessionId: string) {
    const log = await world.items.read(sessionId);
    const call = log.filter(item => item.kind === 'tool_call').at(-1)!;
    const result = await b.useCases.decideApproval.execute({
      principal: janeFresh,
      sessionId,
      callId: (call as { callId: string }).callId,
      decision: 'allow',
    });
    if (result.run) await drain(result.run);
  }

  async function results(sessionId: string) {
    const log = await world.items.read(sessionId);
    return log.filter(item => item.kind === 'tool_result');
  }

  const status = async (runId: string) => (await world.runRow(runId))?.status;

  const answered = async (sessionId: string) =>
    (await results(sessionId)).length;

  it('offers the tools only when they are on, reading ones as read-only', async () => {
    const off = backend([[say('No')]], null);
    await send(off, await session('Off'), 'Hi');
    expect(offered(off.model.inputs[0])).toEqual([]);

    const on = backend([[say('Yes')]]);
    await send(on, await session('On'), 'Hi');
    expect(offered(on.model.inputs[0]).sort()).toEqual(
      [...CROSS_SESSION_TOOL_IDS].sort(),
    );
    expect(
      on.model.inputs[0].tools
        ?.filter(tool => CROSS_SESSION_TOOL_IDS.includes(tool.id))
        .map(tool => [tool.id, tool.readOnly])
        .sort(),
    ).toEqual([
      ['ask_session', false],
      ['cancel_session_run', false],
      ['get_session_run', true],
      ['list_sessions', true],
      ['read_session', true],
    ]);
  });

  it('lists the other sessions of the user, and by title', async () => {
    const other = await session('Release notes');
    const more = await session('Incident');
    await session('Theirs', mallory);
    const here = await session('Release plan');
    const b = backend([
      [callTool('l1', 'list_sessions', {})],
      [callTool('l2', 'list_sessions', { query: 'release' })],
      [say('Done')],
    ]);
    await send(b, here, 'What else is there?');

    const [all, filtered] = (await results(here)).map(
      item =>
        (item as unknown as { output: { sessions: { sessionId: string }[] } })
          .output.sessions,
    );
    expect(all.map(s => s.sessionId).sort()).toEqual([other, more].sort());
    expect(filtered.map(s => s.sessionId)).toEqual([other]);
  });

  it('reads an own session or a fork, never itself, a foreign or a shared one', async () => {
    const theirs = await session('Theirs', mallory);
    const mine = await session('Mine');
    await world.sessions.seedItems(mine, [
      { kind: 'agent_message' as const, text: 'Report from a task' },
    ]);
    const here = await session('Here');
    let forkId = '';
    const b = backend([
      [callTool('r0', 'demo:read', { name: 'svc' }), think('secret thought')],
      [say('Their answer')],
      [callTool('a', 'read_session', { sessionId: here })],
      [callTool('b', 'read_session', { sessionId: theirs })],
      [callTool('c', 'read_session', { sessionId: mine })],
      () => [callTool('d', 'read_session', { sessionId: forkId })],
      [say('Done')],
    ]);
    await send(b, theirs, 'Shared question', mallory);
    await b.useCases.shareSession.execute({
      principal: mallory,
      sessionId: theirs,
      audience: 'signed-in',
    });
    forkId = (
      await b.useCases.forkSession.execute({
        principal: janeFresh,
        sessionId: theirs,
      })
    ).id;
    await send(b, here, 'Read them');

    const [self, foreign, own, forked] = (await results(here)).map(item =>
      JSON.stringify(item),
    );
    expect(self).toContain('This is the session you are in');
    expect(foreign).toContain('Not found.');
    expect(own).toContain('Report from a task');
    expect(own).toContain('"role":"agent"');
    expect(forked).toContain('Their answer');
    expect(forked).not.toContain('secret thought');
    expect(forked).not.toContain('things');
  });

  it('asks another session after an approval, and returns its answer', async () => {
    const other = await session('Other');
    const here = await session('Here');
    const b = backend([
      [callTool('a', 'ask_session', { sessionId: other, message: 'Ping' })],
      [say('Pong')],
      [say('It says Pong')],
    ]);
    await send(b, here, 'Ask it');
    expect(await answered(here)).toBe(0);
    await decide(b, here);

    const [result] = await results(here);
    expect(result).toMatchObject({
      status: 'ok',
      output: { sessionId: other, status: 'completed', finalText: 'Pong' },
    });
    // The other run goes no further than one step of the chain.
    expect(offered(b.model.inputs[1])).not.toContain('ask_session');
    const asked = (result as unknown as { output: { runId: string } }).output;
    const row = await world.runRow(asked.runId);
    expect(JSON.parse(row!.policy!)).toMatchObject({
      longTasks: 'deny',
      callChain: [here, other],
    });
  });

  it('says where to approve what the other run is waiting on, and cancels it', async () => {
    const other = await session('Other');
    const here = await session('Here');
    let runId = '';
    const b = backend([
      [callTool('a', 'ask_session', { sessionId: other, message: 'Write' })],
      [callTool('w', 'demo:write', { name: 'svc' })],
      [
        callTool('q', 'ask_session', {
          sessionId: other,
          message: 'Again',
          waitSeconds: 0,
        }),
      ],
      () => [callTool('c', 'cancel_session_run', { sessionId: other, runId })],
      [say('Done')],
    ]);
    await send(b, here, 'Ask it');
    await decide(b, here);
    const [first] = (await results(here)) as unknown as {
      output: { runId: string; status: string; approvalUrl: string };
    }[];
    expect(first.output).toMatchObject({
      status: 'waiting_approval',
      approvalUrl: `http://localhost:3000/ai-chat/${other}`,
    });
    runId = first.output.runId;

    // A busy session takes the message in its queue.
    await decide(b, here);
    expect((await results(here))[1]).toMatchObject({
      output: { status: 'queued', activeRunId: runId },
    });
    await decide(b, here);
    expect((await results(here))[2]).toMatchObject({
      output: { cancelled: true },
    });
    await until(async () => (await status(runId)) === 'cancelled');
  });

  it('never calls back into a session of the chain, also after a web approval', async () => {
    const a = await session('A');
    const other = await session('B');
    const b = backend(
      [
        [callTool('a', 'ask_session', { sessionId: other, message: 'Go' })],
        [callTool('w', 'demo:write', { name: 'svc' })],
        [say('B waits for you')],
        [callTool('back', 'ask_session', { sessionId: a, message: 'Back' })],
        [say('B is done')],
      ],
      { ...settings, maxDepth: 3 },
    );
    await send(b, a, 'Start');
    await decide(b, a);
    // The user approves the write of B in the chat page of B.
    await decide(b, other);
    await until(async () => (await results(other)).length === 2);

    expect(offered(b.model.inputs[1])).toContain('ask_session');
    const back = (await results(other)).at(-1);
    expect(JSON.stringify(back)).toContain(
      'already part of this chain of calls',
    );
    expect(offered(b.model.inputs[3])).toContain('ask_session');
    const toA = (await world.items.read(a)).filter(
      item => item.kind === 'user_message',
    );
    expect(toA).toHaveLength(1);
  });

  it('refuses to ask itself, and to ask from a chain that is as deep as it may be', async () => {
    const other = await session('B');
    const third = await session('C');
    const here = await session('A');
    const b = backend([
      [callTool('s', 'ask_session', { sessionId: here, message: 'Me' })],
      [callTool('a', 'ask_session', { sessionId: other, message: 'Go' })],
      [callTool('d', 'ask_session', { sessionId: third, message: 'Deeper' })],
      [say('B is done')],
      [say('A is done')],
    ]);
    await send(b, here, 'Start');
    expect(JSON.stringify(await results(here))).toContain(
      'This is the session you are in',
    );
    await decide(b, here);

    const deeper = (await results(other)).at(-1);
    expect(deeper).toMatchObject({ status: 'invalid' });
    expect(await world.items.read(third)).toEqual([]);
  });
});
