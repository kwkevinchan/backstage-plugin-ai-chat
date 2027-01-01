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
  waitForAbort,
} from '@kwkevinchan/ai-chat-harness/testing';
import type { ContextProvider, RunSummary } from '@kwkevinchan/ai-chat-harness';
import type { AiChatStartResult } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { SessionNotFound, UnsupportedAttachmentType } from '../domain';
import { createWorld, drain, janeFresh, mallory, until } from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;
type Backend = ReturnType<World['backend']>;

/** The principal `AiChatConversations` makes of Jane's credentials. */
const caller = { ...janeFresh, delegated: true };
const write = callTool('w1', 'demo:write', { name: 'svc' });

describe('AiChatConversations over the use cases', () => {
  let world: World;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  beforeEach(async () => {
    world = await createWorld();
  });

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    await world.cleanup();
  });

  function backend(...args: Parameters<World['backend']>) {
    const b = world.backend(...args);
    open.push(b.supervisor);
    return b;
  }

  async function webRun(b: Backend, sessionId: string, text: string) {
    const handle = await b.useCases.sendMessage.execute({
      principal: janeFresh,
      sessionId,
      text,
    });
    await drain(handle);
    return handle.runId;
  }

  function started(result: AiChatStartResult) {
    if (result.kind !== 'started') throw new Error('not started');
    return result.snapshot;
  }

  async function ended(b: Backend, sessionId: string, runId: string) {
    const snapshots = [];
    for await (const snapshot of b.useCases.conversations.follow(
      { principal: caller, sessionId, runId },
      new AbortController().signal,
    )) {
      snapshots.push(snapshot);
    }
    return snapshots.at(-1)!;
  }

  async function status(runId: string) {
    return (await world.runRow(runId))?.status;
  }

  /** The decision of the user in the chat page. */
  async function decide(
    b: Backend,
    sessionId: string,
    decision: 'allow' | 'deny' = 'allow',
  ) {
    const log = await world.items.read(sessionId);
    const call = log.filter(item => item.kind === 'tool_call').at(-1)!;
    const result = await b.useCases.decideApproval.execute({
      principal: janeFresh,
      sessionId,
      callId: (call as { callId: string }).callId,
      decision,
    });
    if (result.run) await drain(result.run);
  }

  it('lists the own sessions, the newest first, 20 by default, and by title', async () => {
    const b = backend([]);
    const { conversations } = b.useCases;
    for (let i = 0; i < 21; i += 1) {
      const session = await world.newSession();
      world.clock.advance(1000);
      await world.sessions.update(session.id, { title: `Topic ${i}` });
    }
    const pinned = (
      await conversations.listSessions({ principal: caller })
    )[19];
    await world.sessions.update(pinned.sessionId, { pinned: true });

    const list = await conversations.listSessions({ principal: caller });
    expect(list).toHaveLength(20);
    expect(list[0].sessionId).toBe(pinned.sessionId);
    expect(list[1].title).toBe('Topic 20');
    expect(
      await conversations.listSessions({
        principal: caller,
        query: 'topic 2',
      }),
    ).toMatchObject([{ title: 'Topic 20' }, { title: 'Topic 2' }]);
    expect(
      await conversations.listSessions({
        principal: caller,
        agentId: 'another',
      }),
    ).toEqual([]);
  });

  it('reads the words of a web session, with reports and without reasoning or tool data', async () => {
    const b = backend([
      [think('secret thought'), callTool('r1', 'demo:read', { name: 'svc' })],
      [say('Web answer')],
    ]);
    const session = await world.newSession();
    await webRun(b, session.id, 'Web question');
    const { conversations } = b.useCases;

    const transcript = await conversations.getSession({
      principal: caller,
      sessionId: session.id,
    });
    expect(transcript?.messages.map(m => [m.role, m.text])).toEqual([
      ['user', 'Web question'],
      ['assistant', 'Web answer'],
    ]);
    expect(JSON.stringify(transcript)).not.toContain('secret thought');
    expect(JSON.stringify(transcript)).not.toContain('things');
    expect(transcript).toMatchObject({ hasMore: false });
  });

  it('pages the messages by 20, before a seq, and cuts them to maxChars', async () => {
    const b = backend([]);
    const session = await world.newSession();
    await world.sessions.seedItems(
      session.id,
      Array.from({ length: 25 }, (_, i) => ({
        kind: 'agent_message' as const,
        text: `report ${i + 1}`,
      })),
    );
    const { conversations } = b.useCases;
    const read = (input: {
      limit?: number;
      beforeSeq?: number;
      maxChars?: number;
    }) =>
      conversations.getSession({
        principal: caller,
        sessionId: session.id,
        ...input,
      });

    const newest = await read({});
    expect(newest?.messages).toHaveLength(20);
    expect(newest?.messages[0]).toMatchObject({
      role: 'agent',
      text: 'report 6',
    });
    expect(newest).toMatchObject({ hasMore: true, nextBeforeSeq: 6 });

    const older = await read({ beforeSeq: 6 });
    expect(older?.messages.map(m => m.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(older?.hasMore).toBe(false);

    expect((await read({ maxChars: 18 }))?.messages).toHaveLength(2);
    const cut = await read({ maxChars: 4 });
    expect(cut).toMatchObject({ truncated: true, hasMore: true });
    expect(cut?.messages[0].text.length).toBeLessThanOrEqual(4);
  });

  it('goes on in a web session, reads the run, follows it and cancels one', async () => {
    const b = backend([[say('Web answer')], [say('More')], waitForAbort]);
    const session = await world.newSession();
    await webRun(b, session.id, 'Web question');
    const { conversations } = b.useCases;

    const snapshot = started(
      await conversations.start({
        principal: caller,
        origin: 'test',
        sessionId: session.id,
        text: 'And more?',
      }),
    );
    expect(await ended(b, session.id, snapshot.runId)).toMatchObject({
      status: 'completed',
      finalText: 'More',
      pendingApprovals: [],
    });
    expect((await world.runRow(snapshot.runId))?.policy).toBe('{}');
    expect((await world.sessions.get(session.id)).origin).toBeUndefined();

    const fresh = started(
      await conversations.start({
        principal: caller,
        origin: 'test',
        text: 'Slow',
      }),
    );
    expect((await world.sessions.get(fresh.sessionId)).origin).toBe('test');
    const ref = {
      principal: caller,
      sessionId: fresh.sessionId,
      runId: fresh.runId,
    };
    expect(await conversations.get(ref)).toMatchObject({ status: 'running' });
    expect(await conversations.cancel(ref)).toBe(true);
    expect(await ended(b, fresh.sessionId, fresh.runId)).toMatchObject({
      status: 'cancelled',
    });
  });

  it('treats a session shared by another user as missing, and takes a fork', async () => {
    const b = backend([[say('Theirs')], [say('Mine now')]]);
    const theirs = await world.newSession(mallory);
    const run = await b.useCases.sendMessage.execute({
      principal: mallory,
      sessionId: theirs.id,
      text: 'Shared question',
    });
    await drain(run);
    await b.useCases.shareSession.execute({
      principal: mallory,
      sessionId: theirs.id,
      audience: 'signed-in',
    });
    const { conversations } = b.useCases;
    const ref = { principal: caller, sessionId: theirs.id };

    expect(await conversations.listSessions({ principal: caller })).toEqual([]);
    expect(await conversations.getSession(ref)).toBeUndefined();
    expect(
      await conversations.get({ ...ref, runId: run.runId }),
    ).toBeUndefined();
    expect(await conversations.cancel({ ...ref, runId: run.runId })).toBe(
      false,
    );
    for (const sessionId of [theirs.id, 'no-such-session']) {
      await expect(
        conversations.start({
          principal: caller,
          origin: 'test',
          sessionId,
          text: 'Hello',
        }),
      ).rejects.toThrow(SessionNotFound);
    }

    const fork = await b.useCases.forkSession.execute({
      principal: janeFresh,
      sessionId: theirs.id,
    });
    const snapshot = started(
      await conversations.start({
        principal: caller,
        origin: 'test',
        sessionId: fork.id,
        text: 'Go on',
      }),
    );
    await ended(b, fork.id, snapshot.runId);
    const transcript = await conversations.getSession({
      principal: caller,
      sessionId: fork.id,
    });
    expect(transcript?.messages.map(m => m.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
  });

  it('queues behind delegated runs and sends the next one with its policy', async () => {
    const b = backend([[write], [say('First done')], [say('Second done')]]);
    const { conversations } = b.useCases;
    const first = started(
      await conversations.start({
        principal: caller,
        origin: 'test',
        text: 'Write it',
      }),
    );
    await until(async () => (await status(first.runId)) === 'waiting_approval');
    const { sessionId } = first;

    const queued = await conversations.start({
      principal: caller,
      origin: 'test',
      sessionId,
      text: 'Then this',
      policy: { readOnly: true },
    });
    expect(queued).toMatchObject({ kind: 'queued', activeRunId: first.runId });
    await expect(
      conversations.start({
        principal: caller,
        origin: 'test',
        sessionId,
        text: 'No queue',
        onBusy: 'reject',
      }),
    ).rejects.toThrow('already');

    const waiting = await conversations.get({
      principal: caller,
      sessionId,
      runId: first.runId,
    });
    const row = await world.runRow(first.runId);
    expect(waiting).toMatchObject({
      status: 'waiting_approval',
      currentToolId: 'demo:write',
      pendingApprovals: [
        {
          toolId: 'demo:write',
          expiresAt: new Date(
            Date.parse(row!.waiting_since!) + 86_400_000,
          ).toISOString(),
        },
      ],
    });

    await decide(b, sessionId);
    if (queued.kind !== 'queued') throw new Error('not queued');
    const followed = [];
    for await (const snapshot of conversations.followQueued(
      { principal: caller, sessionId, queuedId: queued.queuedId },
      new AbortController().signal,
    )) {
      followed.push(snapshot);
    }
    const next = followed.at(-1)!;
    expect(next).toMatchObject({
      status: 'completed',
      finalText: 'Second done',
    });
    expect(next.runId).not.toBe(first.runId);
    expect((await world.runRow(next.runId))?.policy).toBe('{"readOnly":true}');
    // The approved run kept its policy, and the queued one is read-only.
    expect((await world.runRow(first.runId))?.policy).toBe('{}');
    expect(b.model.inputs[2].tools.map(tool => tool.id)).not.toContain(
      'demo:write',
    );
  });

  it('keeps the policy of a message queued behind a web run', async () => {
    const b = backend([[write], [say('Web done')], [say('Queued done')]]);
    const session = await world.newSession();
    const web = await b.useCases.sendMessage.execute({
      principal: janeFresh,
      sessionId: session.id,
      text: 'Write it',
    });
    await drain(web);
    const queued = await b.useCases.conversations.start({
      principal: caller,
      origin: 'test',
      sessionId: session.id,
      text: 'After that',
    });
    expect(queued.kind).toBe('queued');

    await decide(b, session.id);

    await until(async () => (await world.runCount()) === 2);
    await until(async () => (await world.runningRows()).length === 0);
    const rows = await world.knex('runs').orderBy('started_at').orderBy('id');
    expect(rows.find(row => row.id !== web.runId)?.policy).toBe('{}');
    expect(rows.find(row => row.id === web.runId)?.policy).toBeNull();
    expect(await world.queue.list(session.id)).toEqual([]);
  });

  it('leaves the queue paused when the run before was cancelled', async () => {
    const b = backend([[write]]);
    const { conversations } = b.useCases;
    const first = started(
      await conversations.start({
        principal: caller,
        origin: 'test',
        text: 'Write it',
      }),
    );
    await until(async () => (await status(first.runId)) === 'waiting_approval');
    await conversations.start({
      principal: caller,
      origin: 'test',
      sessionId: first.sessionId,
      text: 'Then this',
    });

    await conversations.cancel({
      principal: caller,
      sessionId: first.sessionId,
      runId: first.runId,
    });

    expect(await status(first.runId)).toBe('cancelled');
    expect(await world.runCount()).toBe(1);
    expect(await world.queue.list(first.sessionId)).toHaveLength(1);
  });

  it('keeps the policy when a run is retried', async () => {
    const b = backend([[say('Answer')], [say('Again')]]);
    const { conversations } = b.useCases;
    const first = started(
      await conversations.start({
        principal: caller,
        origin: 'test',
        text: 'Question',
        policy: { personalMemory: 'deny' },
      }),
    );
    await ended(b, first.sessionId, first.runId);

    const retried = await b.useCases.retryRun.execute({
      principal: janeFresh,
      sessionId: first.sessionId,
      runId: first.runId,
    });
    await drain(retried);

    expect((await world.runRow(retried.runId))?.policy).toBe(
      '{"personalMemory":"deny"}',
    );
  });

  it('tells context providers and onRunEnd hooks to leave personal memory alone', async () => {
    const seen: (string | undefined)[] = [];
    const runEnds: RunSummary[] = [];
    const provider: ContextProvider = {
      id: 'probe',
      provide: ctx => {
        seen.push(ctx.personalMemory);
        return undefined;
      },
    };
    const b = backend([[say('Denied')], [say('Allowed')]], {
      extensions: {
        contextProviders: [provider],
        hooks: { onRunEnd: [summary => void runEnds.push(summary)] },
      },
    });
    const { conversations } = b.useCases;
    const first = started(
      await conversations.start({
        principal: caller,
        origin: 'test',
        text: 'Forget this',
        policy: { personalMemory: 'deny' },
      }),
    );
    await ended(b, first.sessionId, first.runId);
    await webRun(b, first.sessionId, 'Remember this');

    await until(() => runEnds.length === 2);
    expect(seen).toEqual(['deny', undefined]);
    expect(runEnds.map(run => run.personalMemory)).toEqual(['deny', undefined]);
  });

  it('does not offer the page reading tool to a read-only run', async () => {
    const b = backend([[say('Read')], [say('Normal')]], {
      pageSnapshot: {
        enabled: true,
        maxBytes: 20_000,
        maxTextChars: 8000,
      } as never,
    });
    const { conversations } = b.useCases;
    const readOnly = started(
      await conversations.start({
        principal: caller,
        origin: 'test',
        text: 'Look',
        policy: { readOnly: true },
      }),
    );
    await ended(b, readOnly.sessionId, readOnly.runId);
    await webRun(b, (await world.newSession()).id, 'Look');

    const offered = b.model.inputs.map(input =>
      input.tools.map(tool => tool.id),
    );
    expect(offered[0]).not.toContain('read_current_page');
    expect(offered[0]).not.toContain('demo:write');
    expect(offered[0]).toContain('demo:read');
    expect(offered[1]).toContain('read_current_page');
  });

  it('leaves no session behind when the first message is refused', async () => {
    const b = backend([]);
    await expect(
      b.useCases.conversations.start({
        principal: caller,
        origin: 'test',
        text: 'See this',
        attachments: [
          {
            name: 'notes.txt',
            mediaType: 'text/plain',
            bytes: new Uint8Array([1]),
          },
        ],
      }),
    ).rejects.toThrow(UnsupportedAttachmentType);
    expect(await world.sessions.listByOwner(caller.userRef)).toEqual([]);
  });
});
