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
  ModelChunk,
  ModelClient,
  ModelFailureReason,
} from '@kwkevinchan/ai-chat-harness';
import type { ModelCallLimiter } from '../application/ports';
import { createWorld, drain, jane, until } from './__testUtils__';

type World = Awaited<ReturnType<typeof createWorld>>;

function failure(
  reason: ModelFailureReason,
  extra: { status?: number; retryAfterMs?: number } = {},
): Error {
  return Object.assign(new Error(reason), { reason, ...extra });
}

/** A client whose attempts follow `steps`, repeating the last one. */
function scripted(steps: ((attempt: number) => AsyncIterable<ModelChunk>)[]): {
  client: ModelClient;
  calls: () => number;
} {
  let calls = 0;
  const client: ModelClient = {
    capabilities: { parallelToolCalls: false, images: false },
    async *stream() {
      calls += 1;
      const step = steps[Math.min(calls, steps.length) - 1];
      yield* step(calls);
    },
  };
  return { client, calls: () => calls };
}

function fail(
  reason: ModelFailureReason,
  extra: { status?: number; retryAfterMs?: number } = {},
): (attempt: number) => AsyncIterable<ModelChunk> {
  const error = failure(reason, extra);
  return async function* rejected() {
    throw error;
  };
}

function answer(
  ...chunks: ModelChunk[]
): (attempt: number) => AsyncIterable<ModelChunk> {
  return async function* replied() {
    yield* chunks;
  };
}

function dropAfter(
  chunk: ModelChunk,
): (attempt: number) => AsyncIterable<ModelChunk> {
  const error = failure('interrupted');
  return async function* dropped() {
    yield chunk;
    throw error;
  };
}

function countingLimiter(): {
  turns: string[];
  limiter: ModelCallLimiter;
} {
  const turns: string[] = [];
  return {
    turns,
    limiter: {
      tryAcquire: async modelId => {
        turns.push(modelId);
        return { acquired: true };
      },
    },
  };
}

describe('automatic retry of a model request through a run', () => {
  let world: World;
  const open: { shutdown(ms?: number): Promise<void> }[] = [];

  afterEach(async () => {
    for (const supervisor of open.splice(0)) await supervisor.shutdown(0);
    await world?.cleanup();
  });

  function backend(...args: Parameters<World['backend']>) {
    const host = world.backend(...args);
    open.push(host.supervisor);
    return host;
  }

  async function titledSession() {
    const session = await world.newSession();
    await world.sessions.update(session.id, { title: 'kept' });
    return session;
  }

  /** Moves the fake clock instead of waiting out a retry. */
  function instantRetries() {
    return {
      limiter: countingLimiter().limiter,
      requestsPerMinute: new Map<string, number>(),
      sleep: async (ms: number) => {
        world.clock.advance(ms / 1000);
      },
    };
  }

  it('completes after one 503, in one step, with two requests and two turns', async () => {
    world = await createWorld();
    const script = scripted([
      fail('server_error', { status: 503, retryAfterMs: 3000 }),
      answer(
        { type: 'text', text: 'recovered' },
        { type: 'finish', reason: 'stop' },
      ),
    ]);
    const limiter = countingLimiter();
    const host = backend([], {
      model: script.client,
      maxRetries: new Map([['default', 2]]),
      rateLimits: {
        limiter: limiter.limiter,
        requestsPerMinute: new Map([['default', 30]]),
        sleep: async ms => {
          world.clock.advance(ms / 1000);
        },
      },
    });
    const session = await titledSession();
    const handle = await host.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'go',
    });
    await drain(handle);

    const row = await world.runRow(handle.runId);
    expect(row.status).toBe('completed');
    expect(Number(row.steps_used)).toBe(1);
    expect(Number(row.elapsed_seconds)).toBeGreaterThanOrEqual(3);
    expect(script.calls()).toBe(2);
    expect(limiter.turns).toEqual(['default', 'default']);
    const answerItem = (await world.items.read(session.id)).find(
      item => item.kind === 'agent_message',
    );
    expect(answerItem).toMatchObject({ text: 'recovered' });
  });

  it('fails after three requests when every attempt is 503', async () => {
    world = await createWorld();
    const script = scripted([fail('server_error', { status: 503 })]);
    const host = backend([], {
      model: script.client,
      maxRetries: new Map([['default', 2]]),
      rateLimits: instantRetries(),
    });
    const session = await titledSession();
    const handle = await host.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'go',
    });
    await drain(handle);

    const row = await world.runRow(handle.runId);
    expect(row.status).toBe('failed');
    expect(row.end_reason).toBe('model_server_error');
    expect(Number(row.steps_used)).toBe(1);
    expect(script.calls()).toBe(3);
  });

  it('sends one request when retries are off, and for a 401 or a timeout', async () => {
    world = await createWorld();
    const cases: {
      maxRetries: number;
      reason: ModelFailureReason;
      status?: number;
      endReason: string;
    }[] = [
      {
        maxRetries: 0,
        reason: 'server_error',
        status: 503,
        endReason: 'model_server_error',
      },
      {
        maxRetries: 2,
        reason: 'rejected',
        status: 401,
        endReason: 'model_rejected',
      },
      { maxRetries: 2, reason: 'timeout', endReason: 'model_timeout' },
    ];
    for (const spec of cases) {
      const script = scripted([
        fail(spec.reason, {
          ...(spec.status !== undefined && { status: spec.status }),
        }),
      ]);
      const host = backend([], {
        model: script.client,
        maxRetries: new Map([['default', spec.maxRetries]]),
      });
      const session = await titledSession();
      const handle = await host.useCases.sendMessage.execute({
        principal: jane,
        sessionId: session.id,
        text: 'go',
      });
      await drain(handle);
      const row = await world.runRow(handle.runId);
      expect(row.status).toBe('failed');
      expect(row.end_reason).toBe(spec.endReason);
      expect(script.calls()).toBe(1);
    }
  });

  it('does not retry a disconnect after text, reasoning, or a tool call', async () => {
    world = await createWorld();
    const chunks: ModelChunk[] = [
      { type: 'text', text: 'x' },
      { type: 'reasoning', text: 'because' },
      {
        type: 'tool_call',
        modelCallId: 'm1',
        toolId: 'demo:write',
        input: { name: 'x' },
      },
    ];
    for (const chunk of chunks) {
      const script = scripted([dropAfter(chunk)]);
      const host = backend([], {
        model: script.client,
        maxRetries: new Map([['default', 2]]),
      });
      const session = await titledSession();
      const handle = await host.useCases.sendMessage.execute({
        principal: jane,
        sessionId: session.id,
        text: 'go',
      });
      await drain(handle);
      expect((await world.runRow(handle.runId)).status).toBe('failed');
      expect(script.calls()).toBe(1);
    }
    expect(world.actions.count('demo:write')).toBe(0);
  });

  it('retries blank reasoning and stores only the signature of the later request', async () => {
    world = await createWorld();
    const script = scripted([
      dropAfter({
        type: 'reasoning',
        text: ' \n',
        providerMetadata: { first: { signature: 'sig-first' } },
      }),
      answer(
        {
          type: 'reasoning',
          text: ' ',
          providerMetadata: { second: { signature: 'sig-second' } },
        },
        { type: 'text', text: 'done' },
        { type: 'finish', reason: 'stop' },
      ),
    ]);
    const host = backend([], {
      model: script.client,
      maxRetries: new Map([['default', 2]]),
      rateLimits: instantRetries(),
    });
    const session = await titledSession();
    const handle = await host.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'go',
    });
    await drain(handle);

    expect((await world.runRow(handle.runId)).status).toBe('completed');
    expect(script.calls()).toBe(2);
    const items = await world.items.read(session.id);
    const reasoning = items.find(item => item.kind === 'reasoning');
    expect(reasoning).toMatchObject({
      providerMetadata: { second: { signature: 'sig-second' } },
    });
    expect(JSON.stringify(items)).not.toContain('sig-first');
    expect(items.find(item => item.kind === 'agent_message')).toMatchObject({
      text: 'done',
    });
  });

  it('runs a tool from the previous step once when the next request is retried', async () => {
    world = await createWorld();
    const script = scripted([
      answer(
        {
          type: 'tool_call',
          modelCallId: 'm1',
          toolId: 'demo:write',
          input: { name: 'x' },
        },
        { type: 'finish', reason: 'tool_calls' },
      ),
      fail('server_error', { status: 503 }),
      answer(
        { type: 'text', text: 'written' },
        { type: 'finish', reason: 'stop' },
      ),
    ]);
    const host = backend([], {
      model: script.client,
      maxRetries: new Map([['default', 2]]),
      rateLimits: instantRetries(),
    });
    const session = await titledSession();
    const handle = await host.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'go',
    });
    await drain(handle);
    expect((await world.runRow(handle.runId)).status).toBe('waiting_approval');
    const [call] = (await world.items.read(session.id)).filter(
      item => item.kind === 'tool_call',
    );
    const decided = await host.useCases.decideApproval.execute({
      principal: jane,
      sessionId: session.id,
      callId: (call as { callId: string }).callId,
      decision: 'allow',
    });
    await drain(decided.run!);

    const row = await world.runRow(handle.runId);
    expect(row.status).toBe('completed');
    expect(Number(row.steps_used)).toBe(2);
    expect(script.calls()).toBe(3);
    expect(world.actions.count('demo:write')).toBe(1);
  });

  it('cancels at once when the run stops during the wait, and sends no further request', async () => {
    world = await createWorld();
    const slept: number[] = [];
    const script = scripted([
      fail('server_error', { status: 503, retryAfterMs: 3000 }),
      answer({ type: 'text', text: 'should not run' }),
    ]);
    const host = backend([], {
      model: script.client,
      maxRetries: new Map([['default', 2]]),
      rateLimits: {
        limiter: countingLimiter().limiter,
        requestsPerMinute: new Map([['default', 30]]),
        sleep: (ms, signal) =>
          new Promise<void>(resolve => {
            slept.push(ms);
            if (signal.aborted) {
              resolve();
              return;
            }
            signal.addEventListener('abort', () => resolve(), { once: true });
          }),
      },
    });
    const session = await titledSession();
    const handle = await host.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'go',
    });
    const started = Date.now();
    await until(() => slept.length >= 1);
    await host.useCases.cancelRun.execute({
      principal: jane,
      sessionId: session.id,
      runId: handle.runId,
    });
    await drain(handle);

    expect(Date.now() - started).toBeLessThan(500);
    expect(script.calls()).toBe(1);
    expect(slept).toHaveLength(1);
    expect((await world.runRow(handle.runId)).status).toBe('cancelled');
  });

  it('does not retry a model client registered by a backend module', async () => {
    world = await createWorld({
      agents: { mod: { systemPrompt: 'Help.', model: 'module-mock' } },
    });
    const script = scripted([fail('server_error', { status: 503 })]);
    const host = backend([], {
      models: new Map([['module-mock', script.client]]),
      maxRetries: new Map([['default', 2]]),
    });
    const session = await world.newSession(jane, 'mod');
    await world.sessions.update(session.id, { title: 'kept' });
    const handle = await host.useCases.sendMessage.execute({
      principal: jane,
      sessionId: session.id,
      text: 'go',
    });
    await drain(handle);

    expect((await world.runRow(handle.runId)).status).toBe('failed');
    expect(script.calls()).toBe(1);
  });
});
