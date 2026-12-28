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
  AdvanceRunRequest,
  HarnessEvent,
  Item,
  ItemDraft,
  ItemLog,
  RunOutcome,
} from '@kwkevinchan/ai-chat-harness';
import { isAsyncTaskSnapshot } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type {
  AgentRuntime,
  AgentRuntimeTurnInput,
  ExternalRuntimeEvent,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  ImagesNotSupported,
  InsertNotSupported,
  type Principal,
  type Session,
} from '../../domain';
import { AgentRuntimeDispatcher } from './AgentRuntimeDispatcher';
import { ExternalRuntimeRunner } from './ExternalRuntimeRunner';
import type {
  ExternalThread,
  ExternalThreadRepository,
  Logger,
  ModelCallLimiter,
} from '../ports';
import { InsertMessage } from '../run/InsertMessage';
import { ListSessionTools } from '../session/ListSessionTools';
import { QueueService } from '../queue/QueueService';
import { UploadAttachment } from '../attachments/UploadAttachment';

const jane: Principal = {
  userRef: 'user:default/jane',
  ownershipRefs: ['user:default/jane'],
  credentials: {} as never,
};

function fakeLogger(): Logger {
  return {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
}

function makeItemLog(initial: Item[] = []): ItemLog & { all: Item[] } {
  const all = [...initial];
  let seq = all.length;
  return {
    all,
    async read() {
      return [...all];
    },
    async latestPlanUpdate() {
      return undefined;
    },
    async append(sessionId, drafts: ItemDraft[], fence) {
      const created: Item[] = drafts.map(draft => {
        seq += 1;
        return {
          ...draft,
          sessionId,
          seq,
          runId: fence.runId,
          createdAt: '2026-01-01T00:00:00.000Z',
        } as Item;
      });
      all.push(...created);
      return created;
    },
  };
}

function makeExternalThreads(): ExternalThreadRepository & {
  map: Map<string, ExternalThread>;
} {
  const map = new Map<string, ExternalThread>();
  return {
    map,
    async get(sessionId) {
      return map.get(sessionId);
    },
    async upsert(thread) {
      map.set(thread.sessionId, thread);
    },
  };
}

function makeRequest(overrides?: {
  runtime?: string;
  runtimeOptions?: Record<string, unknown>;
  signal?: AbortSignal;
}): AdvanceRunRequest {
  const controller = new AbortController();
  return {
    agent: {
      id: 'ext',
      systemPrompt: '',
      ...(overrides?.runtime !== undefined && { runtime: overrides.runtime }),
      ...(overrides?.runtimeOptions !== undefined && {
        runtimeOptions: overrides.runtimeOptions,
      }),
    },
    model: {} as AdvanceRunRequest['model'],
    limits: {
      maxSteps: 10,
      maxToolCallsPerRun: 30,
      runTimeoutSeconds: 300,
      maxToolCallsPerStep: 8,
      readConcurrency: 4,
      toolTimeoutSeconds: 60,
    },
    budget: { tokenBudget: 100_000, keepRecentSteps: 6 },
    policy: {},
    ctx: {
      sessionId: 's1',
      runId: 'r1',
      principal: jane,
      sessionEntityRef: 'component:default/payments',
    },
    usage: { stepsUsed: 0, toolCallsUsed: 0, elapsedSeconds: 0 },
    fence: { runId: 'r1', leaseOwner: 'node-1' },
    signal: overrides?.signal ?? controller.signal,
  };
}

async function collect(
  gen: AsyncGenerator<HarnessEvent, unknown, void>,
): Promise<HarnessEvent[]> {
  const events: HarnessEvent[] = [];
  for await (const e of gen) events.push(e);
  return events;
}

describe('ExternalRuntimeRunner & AgentRuntimeDispatcher', () => {
  const clock = { now: () => new Date('2026-01-01T00:00:00.000Z') };
  const makeIds = () => {
    let i = 0;
    return { next: () => `id-${++i}` };
  };

  it('streams text, reasoning, redacted tool progress/artifact, persists thread.state, and tracks rate limit', async () => {
    const receivedInputs: AgentRuntimeTurnInput[] = [];
    const runtime: AgentRuntime = {
      id: 'a2a',
      async *runTurn(input) {
        receivedInputs.push(input);
        yield { type: 'reasoning.delta', text: 'Checking status...' };
        yield {
          type: 'tool.progress',
          callId: 'c1',
          toolName: 'remote:lookup',
          status: 'started',
          input: { service: 'payments' },
        };
        yield {
          type: 'tool.progress',
          callId: 'c1',
          toolName: 'remote:lookup',
          status: 'completed',
          output: { secret: 'top-secret', ok: true },
        };
        yield {
          type: 'artifact',
          name: 'report.json',
          mimeType: 'application/json',
          data: { secret: 'also-hidden', count: 3 },
        };
        yield { type: 'text.delta', text: 'Hello ' };
        yield { type: 'text.delta', text: 'world!' };
        yield {
          type: 'thread.state',
          externalConversationId: 'conv-42',
          externalTaskId: 'task-99',
          awaitingInput: true,
          state: { step: 1 },
        };
      },
    };

    const items = makeItemLog([
      {
        kind: 'user_message',
        text: 'What is broken?',
        sessionId: 's1',
        seq: 1,
        runId: 'r1',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
    const externalThreads = makeExternalThreads();
    const limiter: ModelCallLimiter = {
      tryAcquire: jest.fn().mockResolvedValue({ acquired: true }),
    };

    const runner = new ExternalRuntimeRunner({
      runtimes: new Map([['a2a', runtime]]),
      items,
      externalThreads,
      modelLimiter: { limiter, requestsPerMinute: 30 },
      toolOutput: {
        rules: [{ pattern: '*', redact: ['secret'] }],
        maxChars: 5000,
      },
      clock,
      ids: makeIds(),
      logger: fakeLogger(),
    });

    const events = await collect(
      runner.execute(
        makeRequest({
          runtime: 'a2a',
          runtimeOptions: { endpoint: 'https://agent.example.com' },
        }),
      ),
    );

    expect(limiter.tryAcquire).toHaveBeenCalledTimes(1);
    expect(receivedInputs[0].isFirstTurn).toBe(true);
    expect(receivedInputs[0].message.text).toBe('What is broken?');
    expect(receivedInputs[0].context.userEntityRef).toBe('user:default/jane');
    expect(receivedInputs[0].options).toEqual({
      endpoint: 'https://agent.example.com',
    });

    expect(events.some(e => e.type === 'run.started')).toBe(true);
    expect(events[events.length - 1]).toEqual({
      type: 'run.ended',
      outcome: { status: 'completed' },
    });

    // Redaction applied to tool.progress output and artifact.
    const toolResult = items.all.find(i => i.kind === 'tool_result');
    expect(toolResult).toMatchObject({
      kind: 'tool_result',
      status: 'ok',
      output: { secret: '[redacted]', ok: true },
    });
    const note = items.all.find(i => i.kind === 'note');
    expect(note).toMatchObject({ kind: 'note' });
    expect((note as { text: string }).text).toContain('[redacted]');
    expect((note as { text: string }).text).not.toContain('also-hidden');

    const agentMsg = items.all.find(i => i.kind === 'agent_message');
    expect(agentMsg).toMatchObject({
      kind: 'agent_message',
      text: 'Hello world!',
      readUpToSeq: 1,
    });
    expect(items.all.find(i => i.kind === 'tool_call')).toMatchObject({
      kind: 'tool_call',
      readUpToSeq: 1,
    });
    expect(items.all.find(i => i.kind === 'reasoning')).toMatchObject({
      kind: 'reasoning',
      readUpToSeq: 1,
    });

    // Thread state persisted and passed into turn 2 with isFirstTurn: false.
    expect(await externalThreads.get('s1')).toMatchObject({
      sessionId: 's1',
      runtimeId: 'a2a',
      externalConversationId: 'conv-42',
      externalTaskId: 'task-99',
      awaitingInput: true,
      state: { step: 1 },
    });

    await collect(runner.execute(makeRequest({ runtime: 'a2a' })));
    expect(receivedInputs[1].isFirstTurn).toBe(false);
    expect(receivedInputs[1].thread).toMatchObject({
      externalConversationId: 'conv-42',
      externalTaskId: 'task-99',
      awaitingInput: true,
    });
  });

  it('supports non-streaming single-shot reply and async.task handoff compatible with AsyncTaskSnapshot', async () => {
    const syncRuntime: AgentRuntime = {
      id: 'workflow',
      async *runTurn() {
        yield { type: 'text.delta', text: 'Direct synchronous answer.' };
      },
    };
    const asyncRuntime: AgentRuntime = {
      id: 'workflow-async',
      async *runTurn() {
        yield {
          type: 'async.task',
          source: 'temporal',
          taskId: 'wf-123',
          status: 'working',
          detailUrl: 'https://temporal.example.com/wf-123',
          summary: 'Deploying payments',
          ids: { workflowId: 'wf-123', runId: 'run-9', namespace: 'prod' },
        };
        // Should not be consumed after async.task handoff.
        yield { type: 'text.delta', text: 'Should not appear' };
      },
    };

    const items1 = makeItemLog();
    const runner1 = new ExternalRuntimeRunner({
      runtimes: new Map([['workflow', syncRuntime]]),
      items: items1,
      externalThreads: makeExternalThreads(),
      clock,
      ids: makeIds(),
      logger: fakeLogger(),
    });
    const events1 = await collect(
      runner1.execute(makeRequest({ runtime: 'workflow' })),
    );
    expect(events1[events1.length - 1]).toEqual({
      type: 'run.ended',
      outcome: { status: 'completed' },
    });
    expect(items1.all.find(i => i.kind === 'agent_message')).toMatchObject({
      text: 'Direct synchronous answer.',
    });

    const items2 = makeItemLog();
    const runner2 = new ExternalRuntimeRunner({
      runtimes: new Map([['workflow-async', asyncRuntime]]),
      items: items2,
      externalThreads: makeExternalThreads(),
      clock,
      ids: makeIds(),
      logger: fakeLogger(),
    });
    const events2 = await collect(
      runner2.execute(makeRequest({ runtime: 'workflow-async' })),
    );
    expect(events2[events2.length - 1]).toEqual({
      type: 'run.ended',
      outcome: { status: 'completed' },
    });
    const resultItem = items2.all.find(i => i.kind === 'tool_result') as
      | (Item & { output?: unknown })
      | undefined;
    expect(resultItem).toBeDefined();
    expect(isAsyncTaskSnapshot(resultItem?.output)).toBe(true);
    expect(resultItem?.output).toMatchObject({
      sourceId: 'temporal',
      sessionId: 's1',
      taskId: 'wf-123',
      status: 'working',
      workflowId: 'wf-123',
      runId: 'run-9',
      namespace: 'prod',
    });
    expect(items2.all.some(i => i.kind === 'agent_message')).toBe(false);
  });

  it('enforces O-01 fixed safe error message without leaking upstream error text', async () => {
    const runtime: AgentRuntime = {
      id: 'broken',
      async *runTurn(): AsyncIterable<ExternalRuntimeEvent> {
        throw new Error('Upstream 500: internal token=sk-secret-value');
      },
    };
    const logger = fakeLogger();
    const runner = new ExternalRuntimeRunner({
      runtimes: new Map([['broken', runtime]]),
      items: makeItemLog(),
      externalThreads: makeExternalThreads(),
      clock,
      ids: makeIds(),
      logger,
    });

    const events = await collect(
      runner.execute(makeRequest({ runtime: 'broken' })),
    );
    const ended = events[events.length - 1];
    expect(ended).toMatchObject({
      type: 'run.ended',
      outcome: {
        status: 'failed',
        message: 'The external agent could not complete the request.',
      },
    });
    expect(logger.error).toHaveBeenCalled();
  });

  it('invokes runtime.cancel best-effort when signal aborts', async () => {
    const cancel = jest.fn().mockResolvedValue(undefined);
    const controller = new AbortController();
    const runtime: AgentRuntime = {
      id: 'cancellable',
      capabilities: { cancel: true },
      cancel,
      async *runTurn() {
        yield {
          type: 'thread.state',
          externalConversationId: 'c-1',
          externalTaskId: 't-1',
        };
        controller.abort();
        yield { type: 'text.delta', text: 'late' };
      },
    };
    const runner = new ExternalRuntimeRunner({
      runtimes: new Map([['cancellable', runtime]]),
      items: makeItemLog(),
      externalThreads: makeExternalThreads(),
      clock,
      ids: makeIds(),
      logger: fakeLogger(),
    });

    const events = await collect(
      runner.execute(
        makeRequest({ runtime: 'cancellable', signal: controller.signal }),
      ),
    );
    expect(cancel).toHaveBeenCalledWith({
      externalConversationId: 'c-1',
      externalTaskId: 't-1',
    });
    expect(events[events.length - 1]).toEqual({
      type: 'run.ended',
      outcome: { status: 'cancelled' },
    });
  });

  it('dispatches harness agents to harness and external agents to external runner', async () => {
    const harnessExecute = jest.fn(async function* harnessGen() {
      const outcome = { status: 'completed' as const };
      yield { type: 'run.ended' as const, outcome };
      return outcome;
    });
    const externalExecute = jest.fn(async function* externalGen() {
      const outcome = { status: 'completed' as const };
      yield { type: 'run.ended' as const, outcome };
      return outcome;
    });
    const dispatcher = new AgentRuntimeDispatcher({
      harness: { execute: harnessExecute },
      external: { execute: externalExecute },
    });

    await collect(dispatcher.execute(makeRequest()));
    await collect(dispatcher.execute(makeRequest({ runtime: 'harness' })));
    await collect(dispatcher.execute(makeRequest({ runtime: 'a2a' })));

    expect(harnessExecute).toHaveBeenCalledTimes(2);
    expect(externalExecute).toHaveBeenCalledTimes(1);
  });
});

describe('External runtime application degradation rules', () => {
  const sampleRuntime: AgentRuntime = {
    id: 'a2a',
    async *runTurn() {
      yield { type: 'text.delta', text: 'ok' };
    },
  };

  it('enforces degradation rules for tools, InsertMessage, and image attachments', async () => {
    const session: Session = {
      id: 's1',
      ownerRef: jane.userRef,
      agentId: 'ext',
      enabledToolsets: ['default'],
      pinned: false,
      autoApproveTasks: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const sessions = { get: jest.fn().mockResolvedValue(session) };
    const agents = {
      agent: jest.fn().mockResolvedValue({
        id: 'ext',
        systemPrompt: '',
        runtime: 'a2a',
      }),
      policy: jest.fn().mockResolvedValue({}),
    };
    const runtimes = new Map<string, AgentRuntime>([['a2a', sampleRuntime]]);

    const allowRead = { canReadSession: async () => true };

    const listTools = new ListSessionTools({
      sessions: sessions as never,
      access: allowRead,
      tools: { list: jest.fn().mockResolvedValue([]) } as never,
      agents,
    });
    expect(
      await listTools.describe({ principal: jane, sessionId: 's1' }),
    ).toEqual({
      items: [],
      externalRuntime: true,
    });

    const imageSettings = {
      enabled: true,
      maxPerMessage: 4,
      maxBytes: 1024,
      maxBytesPerInput: 4096,
      maxPendingPerSession: 12,
      tokensPerImage: 1600,
    };

    const insert = new InsertMessage({
      sessions: sessions as never,
      access: allowRead,
      items: makeItemLog(),
      attachments: {} as never,
      images: imageSettings,
      entities: {} as never,
      references: { maxPerMessage: 5 },
      agents,
      runtimes,
    });
    await expect(
      insert.execute({
        principal: jane,
        sessionId: 's1',
        runId: 'r1',
        text: 'hello',
      }),
    ).rejects.toBeInstanceOf(InsertNotSupported);

    const queueInsert = jest.fn();
    const queueService = new QueueService({
      sessions: sessions as never,
      shares: {} as never,
      access: allowRead as never,
      queue: { insert: queueInsert } as never,
      runs: {} as never,
      maxMessages: 5,
      maxInsertsPerRun: 5,
      maxImageBytesPerInput: imageSettings.maxBytesPerInput,
      attachments: {} as never,
      images: imageSettings,
      entities: {} as never,
      references: { maxPerMessage: 5 },
      agents,
      runtimes,
      startNext: { execute: jest.fn() },
    });
    await expect(
      queueService.insert({
        principal: jane,
        sessionId: 's1',
        queuedId: 'q1',
        runId: 'r1',
      }),
    ).rejects.toBeInstanceOf(InsertNotSupported);
    expect(queueInsert).not.toHaveBeenCalled();

    const upload = new UploadAttachment({
      sessions: sessions as never,
      access: allowRead,
      attachments: {} as never,
      images: imageSettings,
      agents,
      runtimes,
    });
    await expect(
      upload.authorize({
        principal: jane,
        sessionId: 's1',
        mediaType: 'image/png',
      }),
    ).rejects.toBeInstanceOf(ImagesNotSupported);
  });
});

describe('ExternalRuntimeRunner cancellation race and remote error events', () => {
  const clock = { now: () => new Date('2026-01-01T00:00:00.000Z') };
  const makeIds = () => {
    let i = 0;
    return { next: () => `id-${++i}` };
  };

  it('immediately cancels and emits run.ended(cancelled) when req.signal aborts while iterator.next() is stalled', async () => {
    let iteratorReturned = false;
    let cancelCalled = false;
    const runtime: AgentRuntime = {
      id: 'stalled-rt',
      capabilities: { cancel: true },
      runTurn() {
        return {
          [Symbol.asyncIterator]() {
            return {
              next: () => new Promise(() => {}),
              return: async () => {
                iteratorReturned = true;
                return { value: undefined, done: true };
              },
            };
          },
        };
      },
      async cancel() {
        cancelCalled = true;
      },
    };

    const items = makeItemLog();
    const runner = new ExternalRuntimeRunner({
      runtimes: new Map([['stalled-rt', runtime]]),
      items,
      externalThreads: makeExternalThreads(),
      clock,
      ids: makeIds(),
      logger: fakeLogger(),
    });

    const controller = new AbortController();
    const req = makeRequest({
      runtime: 'stalled-rt',
      signal: controller.signal,
    });
    const events: HarnessEvent[] = [];

    const gen = runner.execute(req);
    const runPromise = (async () => {
      for (;;) {
        const step = await gen.next();
        if (step.done) return step.value;
        events.push(step.value);
      }
    })();

    await new Promise(r => setTimeout(r, 20));
    controller.abort();

    const outcome = await runPromise;
    expect(outcome).toEqual({ status: 'cancelled' });
    expect(events.at(-1)).toEqual({
      type: 'run.ended',
      outcome: { status: 'cancelled' },
    });
    expect(iteratorReturned).toBe(true);
    expect(cancelCalled).toBe(true);
  });

  it('returns cancelled (never failed) when runtime exits early without yielding after abort', async () => {
    const runtime: AgentRuntime = {
      id: 'quiet-abort-rt',
      async *runTurn(input) {
        await new Promise<void>(resolve => {
          if (input.signal.aborted) {
            resolve();
            return;
          }
          input.signal.addEventListener('abort', () => resolve(), {
            once: true,
          });
        });
      },
    };

    const runner = new ExternalRuntimeRunner({
      runtimes: new Map([['quiet-abort-rt', runtime]]),
      items: makeItemLog(),
      externalThreads: makeExternalThreads(),
      clock,
      ids: makeIds(),
      logger: fakeLogger(),
    });

    const controller = new AbortController();
    const gen = runner.execute(
      makeRequest({ runtime: 'quiet-abort-rt', signal: controller.signal }),
    );
    const runPromise = (async () => {
      for (;;) {
        const step = await gen.next();
        if (step.done) return step.value;
      }
    })();

    await new Promise(r => setTimeout(r, 20));
    controller.abort();
    expect(await runPromise).toEqual({ status: 'cancelled' });
  });

  it('surfaces sanitized, secret-scrubbed, 500-char-capped error events while keeping unexpected throws generic', async () => {
    const longSecretReason = `Remote rejected request with Bearer sk-secret-123456 and api_key=mysecretkey999: ${'x'.repeat(
      600,
    )}`;
    const runtime: AgentRuntime = {
      id: 'err-rt',
      async *runTurn() {
        yield {
          type: 'thread.state',
          externalConversationId: 'ctx-err-1',
          externalTaskId: '',
          awaitingInput: false,
        };
        yield { type: 'error', message: longSecretReason };
      },
    };

    const externalThreads = makeExternalThreads();
    const runner = new ExternalRuntimeRunner({
      runtimes: new Map([['err-rt', runtime]]),
      items: makeItemLog(),
      externalThreads,
      clock,
      ids: makeIds(),
      logger: fakeLogger(),
    });

    const gen = runner.execute(makeRequest({ runtime: 'err-rt' }));
    let outcome: RunOutcome | undefined;
    for (;;) {
      const step = await gen.next();
      if (step.done) {
        outcome = step.value;
        break;
      }
    }

    expect(outcome?.status).toBe('failed');
    const msg = (outcome as { status: 'failed'; message: string }).message;
    expect(msg).toContain('Remote rejected request');
    expect(msg).not.toContain('sk-secret-123456');
    expect(msg).not.toContain('mysecretkey999');
    expect(msg).toContain('[REDACTED]');
    expect(msg.length).toBeLessThanOrEqual(501);
  });

  it('forwards idpToken ONLY when runtimeOptions.auth.type is oauth2-token-exchange and records auth.required events', async () => {
    const seenTokens: Array<string | undefined> = [];
    const runtime: AgentRuntime = {
      id: 'a2a',
      async *runTurn(input) {
        seenTokens.push(input.context.idpToken);
        yield {
          type: 'thread.state',
          externalConversationId: 'ctx-auth',
          externalTaskId: 'task-auth-1',
          awaitingInput: true,
        };
        yield {
          type: 'auth.required',
          targetId: 'corp-a2a',
          canAuthorize: false,
          message: 'Please connect your account.',
        };
      },
    };

    const items = makeItemLog();
    const externalThreads = makeExternalThreads();
    const runner = new ExternalRuntimeRunner({
      runtimes: new Map([['a2a', runtime]]),
      items,
      externalThreads,
      dispatchAuth: { current: () => ({ idpToken: 'idp-a' }) },
      clock,
      ids: makeIds(),
      logger: fakeLogger(),
    });

    // 1. Static / unset auth MUST NOT receive idpToken.
    await collect(
      runner.execute(
        makeRequest({
          runtime: 'a2a',
          runtimeOptions: {
            agentCardUrl: 'https://agent.example.com',
            auth: { type: 'bearer', token: 'tok-a' },
          },
        }),
      ),
    );
    expect(seenTokens[0]).toBeUndefined();

    // 2. Explicit oauth2-token-exchange receives idpToken AND auth.required is persisted with externalTaskId.
    const events = await collect(
      runner.execute(
        makeRequest({
          runtime: 'a2a',
          runtimeOptions: {
            agentCardUrl: 'https://agent.example.com',
            auth: { type: 'oauth2-token-exchange', audience: 'a2a-bot' },
          },
        }),
      ),
    );
    expect(seenTokens[1]).toBe('idp-a');
    expect(events[events.length - 1]).toEqual({
      type: 'run.ended',
      outcome: { status: 'completed' },
    });
    const authResult = items.all.find(i => i.kind === 'tool_result') as
      | (Item & { output?: unknown })
      | undefined;
    expect(authResult?.output).toEqual({
      version: 1,
      kind: 'ai-chat.auth-required',
      targetId: 'corp-a2a',
      message: 'Please connect your account.',
      externalTaskId: 'task-auth-1',
      canAuthorize: false,
    });
  });

  it('persists binary artifacts in AttachmentStore without raw base64 in items, coerces active HTML/SVG MIME types, and degrades when AttachmentStore is absent', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    const svgBytes = new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0x3e]);

    const runtime: AgentRuntime = {
      id: 'a2a',
      async *runTurn() {
        yield {
          type: 'artifact',
          name: 'report.pdf',
          mimeType: 'application/pdf',
          data: { bytes: pdfBytes.byteLength, mediaType: 'application/pdf' },
          bytes: pdfBytes,
        };
        yield {
          type: 'artifact',
          name: 'chart.png',
          mimeType: 'image/png',
          data: { bytes: pngBytes.byteLength, mediaType: 'image/png' },
          bytes: pngBytes,
        };
        yield {
          type: 'artifact',
          name: 'diagram.svg',
          mimeType: 'image/svg+xml',
          data: { bytes: svgBytes.byteLength, mediaType: 'image/svg+xml' },
          bytes: svgBytes,
        };
      },
    };

    let attSeq = 0;
    const putMock = jest.fn(
      async (input: {
        sessionId: string;
        ownerRef: string;
        mediaType: string;
        name: string;
        bytes: Uint8Array;
        maxPending: number;
        usedSeq?: number;
      }) => {
        attSeq += 1;
        return {
          id: `att-${attSeq}`,
          sessionId: input.sessionId,
          mediaType: input.mediaType,
          name: input.name,
          size: input.bytes.byteLength,
          sha256: 'deadbeef',
        };
      },
    );

    const itemsWithStore = makeItemLog();
    const runnerWithStore = new ExternalRuntimeRunner({
      runtimes: new Map([['a2a', runtime]]),
      items: itemsWithStore,
      externalThreads: makeExternalThreads(),
      attachments: {
        put: putMock,
        get: jest.fn(),
        describe: jest.fn(),
        copy: jest.fn(),
        deletePending: jest.fn(),
        purgeUnused: jest.fn(),
      },
      clock,
      ids: makeIds(),
      logger: fakeLogger(),
    });

    await collect(runnerWithStore.execute(makeRequest({ runtime: 'a2a' })));
    expect(putMock).toHaveBeenCalledTimes(3);
    expect(putMock.mock.calls[0][0]).toMatchObject({
      ownerRef: 'user:default/jane',
      name: 'report.pdf',
      mediaType: 'application/pdf',
      usedSeq: 1,
    });
    expect(putMock.mock.calls[1][0]).toMatchObject({
      name: 'chart.png',
      mediaType: 'image/png',
    });
    // Active SVG MIME type is coerced to application/octet-stream for safety.
    expect(putMock.mock.calls[2][0]).toMatchObject({
      name: 'diagram.svg',
      mediaType: 'application/octet-stream',
    });

    const toolResults = itemsWithStore.all.filter(
      i => i.kind === 'tool_result',
    ) as Array<Item & { output?: unknown }>;
    expect(toolResults).toHaveLength(3);
    expect(toolResults[0].output).toEqual({
      version: 1,
      kind: 'ai-chat.artifact',
      sessionId: 's1',
      attachmentId: 'att-1',
      name: 'report.pdf',
      mediaType: 'application/pdf',
      size: 5,
    });
    expect(JSON.stringify(itemsWithStore.all)).not.toContain(
      Buffer.from(pngBytes).toString('base64'),
    );

    // Without AttachmentStore: gracefully degrades to summary note (no base64).
    const itemsNoStore = makeItemLog();
    const runnerNoStore = new ExternalRuntimeRunner({
      runtimes: new Map([['a2a', runtime]]),
      items: itemsNoStore,
      externalThreads: makeExternalThreads(),
      clock,
      ids: makeIds(),
      logger: fakeLogger(),
    });
    await collect(runnerNoStore.execute(makeRequest({ runtime: 'a2a' })));
    const notes = itemsNoStore.all.filter(i => i.kind === 'note');
    expect(notes.length).toBe(3);
    expect(JSON.stringify(itemsNoStore.all)).not.toContain(
      Buffer.from(pngBytes).toString('base64'),
    );
  });
});
