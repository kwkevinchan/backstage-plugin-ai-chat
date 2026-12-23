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
  waitForAbort,
} from '@kwkevinchan/ai-chat-harness/testing';
import type { ModelChunk, ModelInput } from '@kwkevinchan/ai-chat-harness';
import {
  NotSessionOwner,
  RetryNotSupported,
  RunAlreadyActive,
  RunNotLast,
} from '../domain';
import { createWorld, drain, jane, mallory, until } from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;

const readCall = callTool('m1', 'demo:read', { name: 'svc' });
const writeCall = callTool('m2', 'demo:write', { name: 'svc' });

function failStep(reason: string): Error {
  const err = new Error('model failed') as Error & { reason?: string };
  err.reason = reason;
  return err;
}

function reasonAndCall(
  text: string,
  signature: string,
  callId: string,
  toolId: string,
): ModelChunk[] {
  return [
    {
      type: 'reasoning',
      text,
      providerMetadata: { anthropic: { signature } },
    },
    callTool(callId, toolId, { name: 'svc' }),
    { type: 'finish', reason: 'tool_calls' },
  ];
}

function userContents(input: ModelInput): string[] {
  return input.messages.filter(m => m.role === 'user').map(m => m.content);
}

function assistantContents(input: ModelInput): string[] {
  return input.messages.filter(m => m.role === 'assistant').map(m => m.content);
}

describe('RetryRun on a real database', () => {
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

  it('retries a completed answer with tools: reuses tool results, does not re-run tools, completes normally (Pitfall 1)', async () => {
    const a = backend([
      [readCall],
      [say('Old answer')],
      [say('New better answer')],
    ]);
    const session = await world.newSession();

    const first = await a.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'Check svc',
    });
    await drain(first);
    expect(world.actions.count('demo:read')).toBe(1);

    const retried = await a.useCases.retryRun.execute({
      principal: jane,
      sessionId: session.id,
      runId: first.runId,
    });
    const events = await drain(retried);
    expect(events[events.length - 1]).toMatchObject({
      type: 'run.ended',
      outcome: { status: 'completed' },
    });

    // Tool did not re-run.
    expect(world.actions.count('demo:read')).toBe(1);

    // Model input for the retry step: original question + tool result, no old answer, no duplicate question.
    const retryInput = a.model.inputs[2];
    expect(
      userContents(retryInput).filter(c => c.includes('Check svc')),
    ).toHaveLength(1);
    expect(assistantContents(retryInput)).not.toContain('Old answer');
    expect(retryInput.messages.some(m => m.role === 'tool')).toBe(true);

    // Audit run-start includes retryOf.
    const retryAudit = world.audit.events.find(
      e => e.eventId === 'run-start' && e.runId === retried.runId,
    );
    expect(retryAudit).toMatchObject({
      eventId: 'run-start',
      runId: retried.runId,
      retryOf: first.runId,
      outcome: 'success',
    });
  });

  it('handles two consecutive Retries: only one question and neither old answer', async () => {
    const a = backend([
      [say('Answer 1')],
      [say('Answer 2')],
      [say('Answer 3')],
    ]);
    const session = await world.newSession();

    const r1 = await a.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'Single question',
    });
    await drain(r1);

    const r2 = await a.useCases.retryRun.execute({
      principal: jane,
      sessionId: session.id,
      runId: r1.runId,
    });
    await drain(r2);

    const r3 = await a.useCases.retryRun.execute({
      principal: jane,
      sessionId: session.id,
      runId: r2.runId,
    });
    await drain(r3);

    const thirdInput = a.model.inputs[2];
    expect(
      userContents(thirdInput).filter(c => c.includes('Single question')),
    ).toHaveLength(1);
    expect(assistantContents(thirdInput)).not.toContain('Answer 1');
    expect(assistantContents(thirdInput)).not.toContain('Answer 2');
  });

  it('retries when the first request failed with no tools', async () => {
    const a = backend([failStep('server_error'), [say('Recovered answer')]]);
    const session = await world.newSession();

    const r1 = await a.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'Hello',
    });
    const e1 = await drain(r1);
    expect(e1[e1.length - 1]).toMatchObject({
      type: 'run.ended',
      outcome: { status: 'failed', reason: 'server_error' },
    });

    const r2 = await a.useCases.retryRun.execute({
      principal: jane,
      sessionId: session.id,
      runId: r1.runId,
    });
    const e2 = await drain(r2);
    expect(e2[e2.length - 1]).toMatchObject({
      type: 'run.ended',
      outcome: { status: 'completed' },
    });
    expect(
      userContents(a.model.inputs[1]).filter(c => c.includes('Hello')),
    ).toHaveLength(1);
  });

  it('carries reasoning signature from a previous tool step after failure (Pitfall 2)', async () => {
    const a = backend([
      reasonAndCall('thinking step 1', 'sig-xyz', 'c-sig', 'demo:read'),
      failStep('server_error'),
      [say('Answer after retry')],
    ]);
    const session = await world.newSession();

    const r1 = await a.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'Inspect svc',
    });
    await drain(r1);

    const r2 = await a.useCases.retryRun.execute({
      principal: jane,
      sessionId: session.id,
      runId: r1.runId,
    });
    await drain(r2);

    const retryInput = a.model.inputs[2];
    const assistantMsg = retryInput.messages.find(m => m.role === 'assistant');
    expect(assistantMsg).toBeDefined();
    if (assistantMsg && assistantMsg.role === 'assistant') {
      expect(assistantMsg.reasoning).toEqual({
        text: 'thinking step 1',
        providerMetadata: { anthropic: { signature: 'sig-xyz' } },
      });
    }
  });

  it('does not execute an approved-but-not-yet-run tool from an expired previous run', async () => {
    const a = backend([[writeCall], [say('Answered without running write')]]);
    const session = await world.newSession();

    const r1 = await a.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'Change svc',
    });
    await drain(r1);

    // Approve the tool call in the log directly, then mark r1 expired before it runs.
    const itemsBefore = await world.items.read(session.id);
    const tc = itemsBefore.find(i => i.kind === 'tool_call');
    expect(tc).toBeDefined();
    if (tc && tc.kind === 'tool_call') {
      await world.items.append(
        session.id,
        [
          {
            kind: 'approval',
            callId: tc.callId,
            decision: 'allow',
            decidedBy: jane.userRef,
          },
        ],
        { runId: r1.runId, leaseOwner: '' },
      );
    }
    await a.runs.transition(r1.runId, 'expired');

    const r2 = await a.useCases.retryRun.execute({
      principal: jane,
      sessionId: session.id,
      runId: r1.runId,
    });
    const events = await drain(r2);
    expect(events[events.length - 1]).toMatchObject({
      type: 'run.ended',
      outcome: { status: 'completed' },
    });
    expect(world.actions.count('demo:write')).toBe(0);
    // No approval requested on the retried run.
    expect(
      events.some(
        e => e.type === 'run.ended' && e.outcome.status === 'waiting_approval',
      ),
    ).toBe(false);
  });

  it('enforces 409 RunNotLast, 409 RunAlreadyActive, 400 RetryNotSupported, 404 for other user/sharee, and concurrency', async () => {
    const a = backend([
      [say('First')],
      [say('Second')],
      waitForAbort,
      [say('After concurrent retry')],
    ]);
    const session = await world.newSession();

    const r1 = await a.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'Msg 1',
    });
    await drain(r1);

    const r2 = await a.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'Msg 2',
    });
    await drain(r2);

    // Not last run -> RunNotLast (409)
    await expect(
      a.useCases.retryRun.execute({
        principal: jane,
        sessionId: session.id,
        runId: r1.runId,
      }),
    ).rejects.toBeInstanceOf(RunNotLast);

    // Other user -> NotSessionOwner (404)
    await expect(
      a.useCases.retryRun.execute({
        principal: mallory,
        sessionId: session.id,
        runId: r2.runId,
      }),
    ).rejects.toBeInstanceOf(NotSessionOwner);

    // Share recipient -> NotSessionOwner (404)
    await a.useCases.shareSession.execute({
      principal: jane,
      sessionId: session.id,
      audience: 'subject',
      subjectRef: mallory.userRef,
      mode: 'snapshot',
    });
    await expect(
      a.useCases.retryRun.execute({
        principal: mallory,
        sessionId: session.id,
        runId: r2.runId,
      }),
    ).rejects.toBeInstanceOf(NotSessionOwner);

    // Two concurrent Retry requests -> only one succeeds, other gets RunAlreadyActive (409)
    const [p1, p2] = await Promise.allSettled([
      a.useCases.retryRun.execute({
        principal: jane,
        sessionId: session.id,
        runId: r2.runId,
      }),
      a.useCases.retryRun.execute({
        principal: jane,
        sessionId: session.id,
        runId: r2.runId,
      }),
    ]);
    const fulfilled = [p1, p2].filter(p => p.status === 'fulfilled');
    const rejected = [p1, p2].filter(p => p.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      RunAlreadyActive,
    );

    // Active run -> RunAlreadyActive (409)
    const activeHandle = (fulfilled[0] as PromiseFulfilledResult<any>).value;
    await until(
      async () => (await a.runs.findActive(session.id)) !== undefined,
    );
    await expect(
      a.useCases.retryRun.execute({
        principal: jane,
        sessionId: session.id,
        runId: r2.runId,
      }),
    ).rejects.toBeInstanceOf(RunAlreadyActive);

    await a.useCases.cancelRun.execute({
      principal: jane,
      sessionId: session.id,
      runId: activeHandle.runId,
    });
    await drain(activeHandle);

    // External runtime agent -> RetryNotSupported (400)
    const extWorld = await createWorld({
      agents: {
        ext: {
          runtime: 'a2a',
        },
      },
    });
    try {
      const ext = extWorld.backend([]);
      open.push(ext.supervisor);
      const extSession = await ext.useCases.createSession.execute({
        principal: jane,
        agentId: 'ext',
      });
      await expect(
        ext.useCases.retryRun.execute({
          principal: jane,
          sessionId: extSession.id,
          runId: 'any-run',
        }),
      ).rejects.toBeInstanceOf(RetryNotSupported);
    } finally {
      await extWorld.cleanup();
    }
  });

  it('drops unread inserted messages on Retry, keeps inserts read only by the replaced answer', async () => {
    const a = backend([
      [say('Old answer')],
      [say('Retried answer')],
      [say('Old answer 2')],
      [say('Retried answer 2')],
    ]);

    // Session 1: unread insert from r1 -> dropped on retry, run completes normally
    const s1 = await world.newSession();
    const r1 = await a.useCases.sendMessage.execute({
      principal: jane,
      sessionId: s1.id,
      text: 'Main question',
    });
    await drain(r1);

    const logAfterR1 = await world.items.read(s1.id);
    const agentMsg = logAfterR1.find(i => i.kind === 'agent_message')!;
    await world.knex('items').insert({
      session_id: s1.id,
      seq: agentMsg.seq + 1,
      run_id: r1.runId,
      kind: 'user_message',
      payload: JSON.stringify({
        text: 'UNREAD_INSERT',
        delivery: 'inserted',
      }),
      created_at: '2026-01-01T00:00:01.000Z',
    });
    await world
      .knex('sessions')
      .where({ id: s1.id })
      .update({ next_seq: agentMsg.seq + 2 });

    const r2 = await a.useCases.retryRun.execute({
      principal: jane,
      sessionId: s1.id,
      runId: r1.runId,
    });
    const e2 = await drain(r2);
    expect(e2[e2.length - 1]).toMatchObject({
      type: 'run.ended',
      outcome: { status: 'completed' },
    });
    expect(userContents(a.model.inputs[1]).join(' ')).not.toContain(
      'UNREAD_INSERT',
    );

    // Session 2: insert read ONLY by the replaced answer -> STILL sent to model on retry
    const s2 = await world.newSession();
    const r3 = await a.useCases.sendMessage.execute({
      principal: jane,
      sessionId: s2.id,
      text: 'Question 2',
    });
    await drain(r3);
    const logAfterR3 = await world.items.read(s2.id);
    const agentMsg2 = logAfterR3.find(i => i.kind === 'agent_message')!;
    // Shift agentMsg2 to seq+1 with readUpToSeq = agentMsg2.seq, and place inserted at agentMsg2.seq
    await world
      .knex('items')
      .where({ session_id: s2.id, seq: agentMsg2.seq })
      .update({
        seq: agentMsg2.seq + 1,
        payload: JSON.stringify({
          text: 'Old answer 2',
          readUpToSeq: agentMsg2.seq,
        }),
      });
    await world.knex('items').insert({
      session_id: s2.id,
      seq: agentMsg2.seq,
      run_id: r3.runId,
      kind: 'user_message',
      payload: JSON.stringify({
        text: 'READ_BY_OLD_ANSWER',
        delivery: 'inserted',
      }),
      created_at: '2026-01-01T00:00:01.000Z',
    });
    await world
      .knex('sessions')
      .where({ id: s2.id })
      .update({ next_seq: agentMsg2.seq + 2 });

    const r4 = await a.useCases.retryRun.execute({
      principal: jane,
      sessionId: s2.id,
      runId: r3.runId,
    });
    await drain(r4);
    expect(userContents(a.model.inputs[3]).join(' ')).toContain(
      'READ_BY_OLD_ANSWER',
    );
  });

  it('preserves previous run having no reasoning effort even after session menu changes to high', async () => {
    const a = backend([[say('First')], [say('Retried')]]);
    const session = await world.newSession();

    const r1 = await a.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'No effort initially',
    });
    await drain(r1);

    await world
      .knex('sessions')
      .where({ id: session.id })
      .update({ reasoning_effort: 'high' });

    const r2 = await a.useCases.retryRun.execute({
      principal: jane,
      sessionId: session.id,
      runId: r1.runId,
    });
    await drain(r2);

    const storedR2 = await a.runs.get(r2.runId);
    expect(storedR2.reasoningEffort).toBeUndefined();
  });

  it('excludes retry copies and replaced answers on Fork, but keeps old answer when forking before the retry', async () => {
    const a = backend([[say('Old answer')], [say('New answer')]]);
    const session = await world.newSession();

    const r1 = await a.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'Fork question',
    });
    await drain(r1);
    const seqBeforeRetry = (await world.items.read(session.id)).at(-1)!.seq;

    const r2 = await a.useCases.retryRun.execute({
      principal: jane,
      sessionId: session.id,
      runId: r1.runId,
    });
    await drain(r2);

    const fullFork = await a.useCases.forkSession.execute({
      principal: jane,
      sessionId: session.id,
    });
    const fullItems = await world.items.read(fullFork.id);
    expect(
      fullItems.map(i =>
        i.kind === 'user_message' || i.kind === 'agent_message'
          ? i.text
          : i.kind,
      ),
    ).toEqual(['Fork question', 'New answer']);

    const earlyFork = await a.useCases.forkSession.execute({
      principal: jane,
      sessionId: session.id,
      upToSeq: seqBeforeRetry,
    });
    const earlyItems = await world.items.read(earlyFork.id);
    expect(
      earlyItems.map(i =>
        i.kind === 'user_message' || i.kind === 'agent_message'
          ? i.text
          : i.kind,
      ),
    ).toEqual(['Fork question', 'Old answer']);
  });
});
