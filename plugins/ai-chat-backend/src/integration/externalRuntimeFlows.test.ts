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

import type {
  AgentRuntime,
  AgentRuntimeTurnInput,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { InsertNotSupported } from '../domain';
import { createWorld, drain, jane, janeFresh, until } from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;

describe('external AgentRuntime through RunSupervisor on a real database', () => {
  let world: World;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    if (world) await world.cleanup();
  });

  async function setupWorld(
    runtimes: ReadonlyMap<string, AgentRuntime>,
    agents: Record<string, { runtime: string; title?: string }>,
  ) {
    world = await createWorld({
      agentRuntimes: runtimes,
      agents,
    });
    const b = world.backend([]);
    open.push(b.supervisor);
    return b;
  }

  it('calls runTurn once, advances read_up_to_seq, and completes with one agent_message', async () => {
    let calls = 0;
    const runtime: AgentRuntime = {
      id: 'a2a',
      async *runTurn(input) {
        calls += 1;
        yield { type: 'text.delta', text: `Echo: ${input.message.text}` };
      },
    };
    const b = await setupWorld(new Map([['a2a', runtime]]), {
      'a2a-bot': { runtime: 'a2a' },
    });

    const session = await world.newSession(jane, 'a2a-bot');
    const handle = await b.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'Hello external runtime',
    });
    const events = await drain(handle);

    expect(calls).toBe(1);
    expect(events[events.length - 1]).toEqual({
      type: 'run.ended',
      outcome: { status: 'completed' },
    });

    const runRow = await world.runRow(handle.runId);
    expect(runRow.status).toBe('completed');
    expect(runRow.read_up_to_seq).toBe(1);

    const log = await world.items.read(session.id);
    const agentMessages = log.filter(item => item.kind === 'agent_message');
    expect(agentMessages).toHaveLength(1);
    expect(agentMessages[0]).toMatchObject({
      kind: 'agent_message',
      text: 'Echo: Hello external runtime',
      readUpToSeq: 1,
    });
  });

  it('persists thread.state across multi-turn conversations (dify-style runtime)', async () => {
    const seenInputs: AgentRuntimeTurnInput[] = [];
    const runtime: AgentRuntime = {
      id: 'dify',
      async *runTurn(input) {
        seenInputs.push(input);
        yield { type: 'reasoning.delta', text: 'Thinking...' };
        yield {
          type: 'tool.progress',
          callId: `call-${seenInputs.length}`,
          toolName: 'dify:search',
          status: 'started',
          input: { query: input.message.text },
        };
        yield {
          type: 'tool.progress',
          callId: `call-${seenInputs.length}`,
          toolName: 'dify:search',
          status: 'completed',
          output: { hits: 2 },
        };
        yield {
          type: 'thread.state',
          externalConversationId: 'dify-conv-1',
          externalTaskId: `dify-task-${seenInputs.length}`,
        };
        yield {
          type: 'text.delta',
          text: `Turn ${seenInputs.length}: ${input.message.text}`,
        };
      },
    };
    const b = await setupWorld(new Map([['dify', runtime]]), {
      'dify-bot': { runtime: 'dify' },
    });

    const session = await world.newSession(jane, 'dify-bot');

    const first = await b.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'First question',
    });
    const firstEvents = await drain(first);
    expect(firstEvents[firstEvents.length - 1]).toEqual({
      type: 'run.ended',
      outcome: { status: 'completed' },
    });

    const second = await b.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'Follow-up question',
    });
    const secondEvents = await drain(second);
    expect(secondEvents[secondEvents.length - 1]).toEqual({
      type: 'run.ended',
      outcome: { status: 'completed' },
    });

    expect(seenInputs).toHaveLength(2);
    expect(seenInputs[0].isFirstTurn).toBe(true);
    expect(seenInputs[1].isFirstTurn).toBe(false);
    expect(seenInputs[1].thread).toMatchObject({
      externalConversationId: 'dify-conv-1',
      externalTaskId: 'dify-task-1',
    });

    const secondRunRow = await world.runRow(second.runId);
    expect(secondRunRow.status).toBe('completed');
    expect(secondRunRow.read_up_to_seq).toBeGreaterThan(1);
  });

  it('completes once on async.task handoff without agent_message (workflow-webhook-style)', async () => {
    let calls = 0;
    const runtime: AgentRuntime = {
      id: 'workflow-webhook',
      async *runTurn() {
        calls += 1;
        yield {
          type: 'async.task',
          source: 'ops-engine',
          taskId: 'wf-42',
          status: 'working',
          detailUrl: 'https://workflows.example.com/runs/wf-42',
          summary: 'Running deployment',
        };
      },
    };
    const b = await setupWorld(new Map([['workflow-webhook', runtime]]), {
      'ops-workflow': { runtime: 'workflow-webhook' },
    });

    const session = await world.newSession(jane, 'ops-workflow');
    const handle = await b.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'Deploy payments',
    });
    const events = await drain(handle);

    expect(calls).toBe(1);
    expect(events[events.length - 1]).toEqual({
      type: 'run.ended',
      outcome: { status: 'completed' },
    });

    const runRow = await world.runRow(handle.runId);
    expect(runRow.status).toBe('completed');
    expect(runRow.read_up_to_seq).toBe(1);

    const log = await world.items.read(session.id);
    expect(log.some(item => item.kind === 'agent_message')).toBe(false);
    expect(log.find(item => item.kind === 'tool_call')).toMatchObject({
      kind: 'tool_call',
      readUpToSeq: 1,
    });
  });

  it('completes once on an artifact-only turn without re-entering runTurn', async () => {
    let calls = 0;
    const runtime: AgentRuntime = {
      id: 'workflow-webhook',
      async *runTurn() {
        calls += 1;
        yield {
          type: 'artifact',
          name: 'summary.json',
          mimeType: 'application/json',
          data: { ok: true },
        };
      },
    };
    const b = await setupWorld(new Map([['workflow-webhook', runtime]]), {
      'artifact-bot': { runtime: 'workflow-webhook' },
    });

    const session = await world.newSession(jane, 'artifact-bot');
    const handle = await b.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'Generate report',
    });
    const events = await drain(handle);

    expect(calls).toBe(1);
    expect(events[events.length - 1]).toEqual({
      type: 'run.ended',
      outcome: { status: 'completed' },
    });
    const runRow = await world.runRow(handle.runId);
    expect(runRow.status).toBe('completed');
    expect(runRow.read_up_to_seq).toBe(1);
  });

  it('fails cleanly once instead of looping when an external runtime yields no output', async () => {
    let calls = 0;
    const runtime: AgentRuntime = {
      id: 'a2a',
      async *runTurn() {
        calls += 1;
      },
    };
    const b = await setupWorld(new Map([['a2a', runtime]]), {
      'silent-bot': { runtime: 'a2a' },
    });

    const session = await world.newSession(jane, 'silent-bot');
    const handle = await b.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'Say something',
    });
    const events = await drain(handle);

    expect(calls).toBe(1);
    expect(events[events.length - 1]).toMatchObject({
      type: 'run.ended',
      outcome: { status: 'failed' },
    });
    const runRow = await world.runRow(handle.runId);
    expect(runRow.status).toBe('failed');
  });

  it('rejects InsertMessage and drains queued follow-up messages into a single next run', async () => {
    const receivedTexts: string[] = [];
    let releaseFirst!: () => void;
    const firstStarted = new Promise<void>(resolve => {
      releaseFirst = resolve;
    });
    let unblockFirst!: () => void;
    const firstGate = new Promise<void>(resolve => {
      unblockFirst = resolve;
    });

    const runtime: AgentRuntime = {
      id: 'a2a',
      async *runTurn(input) {
        receivedTexts.push(input.message.text);
        if (receivedTexts.length === 1) {
          releaseFirst();
          await firstGate;
        }
        yield { type: 'text.delta', text: `Reply to ${input.message.text}` };
      },
    };
    const b = await setupWorld(new Map([['a2a', runtime]]), {
      'a2a-bot': { runtime: 'a2a' },
    });

    const session = await world.newSession(janeFresh, 'a2a-bot');
    const first = await b.useCases.sendMessage.execute({
      principal: janeFresh,
      sessionId: session.id,
      text: 'first',
    });

    await firstStarted;

    // Insert into an active external runtime run is rejected with InsertNotSupported.
    await expect(
      b.useCases.insertMessage.execute({
        principal: janeFresh,
        sessionId: session.id,
        runId: first.runId,
        text: 'inserted',
      }),
    ).rejects.toBeInstanceOf(InsertNotSupported);

    // Queue a follow-up message while the first run is active.
    await b.useCases.queueMessage.execute({
      principal: janeFresh,
      sessionId: session.id,
      text: 'second',
    });

    unblockFirst();
    await drain(first);

    // Wait for the queued message to drain and complete as a second run.
    await until(async () => {
      const runs = await world.knex('runs').where({ session_id: session.id });
      return (
        runs.length === 2 &&
        runs.every((r: { status: string }) => r.status === 'completed')
      );
    });

    expect(receivedTexts).toEqual(['first', 'second']);
    const log = await world.items.read(session.id);
    const replies = log
      .filter(item => item.kind === 'agent_message')
      .map(item => (item as { text: string }).text);
    expect(replies).toEqual(['Reply to first', 'Reply to second']);
  });
});
