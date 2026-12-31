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
  ModelInput,
} from '@kwkevinchan/ai-chat-harness';
import { FakeClock } from '@kwkevinchan/ai-chat-harness/testing';
import { AttachmentNotFound } from '../../domain';
import { HostModelClient } from './HostModelClient';
import type {
  Logger,
  MetricAttributes,
  MetricOptions,
  Metrics,
} from '../ports';
import { RunTelemetry } from '../RunTelemetry';

const input: ModelInput = { system: 's', messages: [], tools: [] };

const noAttachments = {
  get: async () => {
    throw new AttachmentNotFound('a');
  },
};

class RecordingMetrics implements Metrics {
  readonly measurements: {
    name: string;
    value: number;
    attributes: MetricAttributes;
  }[] = [];

  counter() {
    return { add: () => {} };
  }

  upDownCounter() {
    return { add: () => {} };
  }

  histogram(name: string, _options: MetricOptions) {
    return {
      record: (value: number, attributes: MetricAttributes) => {
        this.measurements.push({ name, value, attributes: { ...attributes } });
      },
    };
  }

  of(name: string) {
    return this.measurements.filter(measurement => measurement.name === name);
  }
}

const logger = (): Logger & Record<'info' | 'warn' | 'error', jest.Mock> => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
});

function failure(
  reason: ModelFailureReason,
  extra: { status?: number; retryAfterMs?: number; requestId?: string } = {},
): Error {
  return Object.assign(new Error(reason), {
    reason,
    ...extra,
  });
}

type Scripted = {
  client: ModelClient;
  calls: () => number;
  bind: (clock: FakeClock) => void;
};

/** One script per attempt. The clock is the caller's, so a step can move it. */
function scripted(
  steps: ((attempt: number, clock: FakeClock) => AsyncIterable<ModelChunk>)[],
): Scripted {
  let calls = 0;
  const clockHolder: { clock: FakeClock } = { clock: new FakeClock() };
  const client: ModelClient = {
    capabilities: { parallelToolCalls: false, images: false },
    async *stream() {
      calls += 1;
      const step = steps[Math.min(calls, steps.length) - 1];
      yield* step(calls, clockHolder.clock);
    },
  };
  return {
    client,
    calls: () => calls,
    bind(clock: FakeClock) {
      clockHolder.clock = clock;
    },
  };
}

function chunks(
  ...parts: ModelChunk[]
): (attempt: number, clock: FakeClock) => AsyncIterable<ModelChunk> {
  return async function* stream() {
    yield* parts;
  };
}

function throws(
  error: Error,
  before: ModelChunk[] = [],
  advanceSeconds = 0,
): (attempt: number, clock: FakeClock) => AsyncIterable<ModelChunk> {
  return async function* stream(_attempt, clock) {
    if (advanceSeconds) clock.advance(advanceSeconds);
    yield* before;
    throw error;
  };
}

async function read(
  host: ModelClient,
  signal = new AbortController().signal,
  runId?: string,
): Promise<ModelChunk[]> {
  const out: ModelChunk[] = [];
  for await (const chunk of host.stream(input, {
    signal,
    sessionId: 's1',
    ...(runId ? { runId } : {}),
  })) {
    out.push(chunk);
  }
  return out;
}

function harness(options: {
  steps: ((attempt: number, clock: FakeClock) => AsyncIterable<ModelChunk>)[];
  maxRetries?: number;
  clock?: FakeClock;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  telemetry?: RunTelemetry;
  rate?: {
    limiter: {
      tryAcquire: (
        modelId: string,
        perMinute: number,
        now: Date,
      ) => Promise<{ acquired: true } | { acquired: false; retryAt: Date }>;
    };
    perMinute: number;
  };
}) {
  const clock = options.clock ?? new FakeClock();
  const sleeps: number[] = [];
  const made = scripted(options.steps);
  made.bind(clock);
  let calls = 0;
  const client: ModelClient = {
    capabilities: { parallelToolCalls: false, images: false },
    async *stream(modelInput, opts) {
      calls += 1;
      yield* made.client.stream(modelInput, opts);
    },
  };
  const host = new HostModelClient(client, {
    modelId: 'default',
    clock,
    attachments: noAttachments,
    ...(options.maxRetries !== undefined && { maxRetries: options.maxRetries }),
    sleep:
      options.sleep ??
      (async (ms: number) => {
        sleeps.push(ms);
        clock.advance(ms / 1000);
      }),
    ...(options.rate && { rate: options.rate }),
    ...(options.telemetry && { telemetry: options.telemetry }),
  });
  return { host, clock, sleeps, calls: () => calls };
}

describe('HostModelClient retries', () => {
  it('sends a 503 again and then returns the successful answer, taking one turn each time', async () => {
    const turns: string[] = [];
    const { host, sleeps, calls } = harness({
      maxRetries: 2,
      steps: [
        throws(failure('server_error', { status: 503 })),
        chunks(
          { type: 'text', text: 'ok' },
          { type: 'finish', reason: 'stop' },
        ),
      ],
      rate: {
        perMinute: 30,
        limiter: {
          tryAcquire: async modelId => {
            turns.push(modelId);
            return { acquired: true };
          },
        },
      },
    });

    await expect(read(host)).resolves.toEqual([
      { type: 'text', text: 'ok' },
      { type: 'finish', reason: 'stop' },
    ]);
    expect(calls()).toBe(2);
    expect(turns).toEqual(['default', 'default']);
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBeGreaterThanOrEqual(500);
    expect(sleeps[0]).toBeLessThanOrEqual(1000);
  });

  it('stops after three requests when every attempt is 503, and after one when maxRetries is 0', async () => {
    const always = () =>
      harness({
        maxRetries: 2,
        steps: [throws(failure('server_error', { status: 503 }))],
      });
    const retrying = always();
    await expect(read(retrying.host)).rejects.toMatchObject({
      reason: 'server_error',
      status: 503,
    });
    expect(retrying.calls()).toBe(3);
    expect(retrying.sleeps).toHaveLength(2);
    expect(retrying.sleeps[0]).toBeGreaterThanOrEqual(500);
    expect(retrying.sleeps[0]).toBeLessThanOrEqual(1000);
    expect(retrying.sleeps[1]).toBeGreaterThanOrEqual(1000);
    expect(retrying.sleeps[1]).toBeLessThanOrEqual(2000);

    const onceOnly = harness({
      maxRetries: 0,
      steps: [throws(failure('server_error', { status: 503 }))],
    });
    await expect(read(onceOnly.host)).rejects.toMatchObject({ status: 503 });
    expect(onceOnly.calls()).toBe(1);
    expect(onceOnly.sleeps).toEqual([]);
  });

  it('does not retry a 401, a timeout, or an error with no fixed reason', async () => {
    for (const error of [
      failure('rejected', { status: 401 }),
      failure('timeout'),
      failure('output_limit'),
      failure('content_filter'),
      failure('empty'),
      new Error('module client'),
      Object.assign(new Error('nested'), { cause: { reason: 'server_error' } }),
    ]) {
      const run = harness({
        maxRetries: 2,
        steps: [throws(error)],
      });
      await expect(read(run.host)).rejects.toBe(error);
      expect(run.calls()).toBe(1);
      expect(run.sleeps).toEqual([]);
    }
  });

  it('retries each retryable reason when the attempt produced no output', async () => {
    for (const reason of [
      'unreachable',
      'rate_limited',
      'server_error',
      'invalid_response',
      'interrupted',
    ] as const) {
      const run = harness({
        maxRetries: 1,
        steps: [
          throws(failure(reason)),
          chunks({ type: 'text', text: reason }),
        ],
      });
      await expect(read(run.host)).resolves.toEqual([
        { type: 'text', text: reason },
      ]);
      expect(run.calls()).toBe(2);
    }
  });

  it('does not retry after text, reasoning, or a tool call', async () => {
    const cases: ModelChunk[] = [
      { type: 'text', text: 'x' },
      { type: 'reasoning', text: 'because' },
      {
        type: 'tool_call',
        modelCallId: 'm1',
        toolId: 'demo:write',
        input: { name: 'x' },
      },
    ];
    for (const chunk of cases) {
      const error = failure('interrupted');
      const seen: ModelChunk[] = [];
      const run = harness({
        maxRetries: 2,
        steps: [throws(error, [chunk])],
      });
      await expect(
        (async () => {
          for await (const part of run.host.stream(input, {
            signal: new AbortController().signal,
            sessionId: 's1',
          })) {
            seen.push(part);
          }
        })(),
      ).rejects.toBe(error);
      expect(run.calls()).toBe(1);
      expect(seen).toEqual([chunk]);
    }
  });

  it('retries after only blank reasoning and keeps the signature of the later request', async () => {
    const first = {
      type: 'reasoning' as const,
      text: '  \n',
      providerMetadata: { first: { signature: 'sig-first' } },
    };
    const second = {
      type: 'reasoning' as const,
      text: ' ',
      providerMetadata: { second: { signature: 'sig-second' } },
    };
    const run = harness({
      maxRetries: 2,
      steps: [
        throws(failure('interrupted'), [first]),
        chunks(second, { type: 'text', text: 'done' }),
      ],
    });
    const seen = await read(run.host);
    expect(seen).toEqual([second, { type: 'text', text: 'done' }]);
    expect(JSON.stringify(seen)).not.toContain('sig-first');
    expect(run.calls()).toBe(2);
  });

  it('does not treat blank text, usage, or finish as output', async () => {
    const run = harness({
      maxRetries: 1,
      steps: [
        throws(failure('server_error', { status: 503 }), [
          { type: 'text', text: ' \n' },
          { type: 'usage', inputTokens: 9, outputTokens: 1 },
          { type: 'finish', reason: 'stop', requestId: 'first-try' },
        ]),
        chunks(
          { type: 'usage', inputTokens: 4, outputTokens: 2 },
          { type: 'text', text: 'later' },
        ),
      ],
    });
    await expect(read(run.host)).resolves.toEqual([
      { type: 'usage', inputTokens: 4, outputTokens: 2 },
      { type: 'text', text: 'later' },
    ]);
    expect(run.calls()).toBe(2);
  });

  it('emits held blank reasoning before the first content, and emits it when the stream ends with only that', async () => {
    const blank = {
      type: 'reasoning' as const,
      text: ' ',
      providerMetadata: { sig: { v: 1 } },
    };
    const kept = harness({
      maxRetries: 2,
      steps: [
        chunks(
          { type: 'usage', inputTokens: 1, outputTokens: 1 },
          blank,
          { type: 'text', text: '  ' },
          { type: 'text', text: 'hi' },
        ),
      ],
    });
    await expect(read(kept.host)).resolves.toEqual([
      { type: 'usage', inputTokens: 1, outputTokens: 1 },
      blank,
      { type: 'text', text: '  ' },
      { type: 'text', text: 'hi' },
    ]);
    expect(kept.calls()).toBe(1);

    const onlyBlank = harness({
      maxRetries: 2,
      steps: [chunks(blank, { type: 'finish', reason: 'stop' })],
    });
    await expect(read(onlyBlank.host)).resolves.toEqual([
      blank,
      { type: 'finish', reason: 'stop' },
    ]);
  });

  it('drops blank reasoning on a final failure and still yields usage and finish', async () => {
    const error = failure('timeout');
    const run = harness({
      maxRetries: 0,
      steps: [
        throws(error, [
          {
            type: 'reasoning',
            text: ' ',
            providerMetadata: { first: { signature: 'sig-first' } },
          },
          { type: 'text', text: ' ' },
          { type: 'usage', inputTokens: 4, outputTokens: 2 },
          { type: 'finish', reason: 'stop' },
        ]),
      ],
    });
    const seen: ModelChunk[] = [];
    await expect(
      (async () => {
        for await (const chunk of run.host.stream(input, {
          signal: new AbortController().signal,
          sessionId: 's1',
        })) {
          seen.push(chunk);
        }
      })(),
    ).rejects.toBe(error);
    expect(seen).toEqual([
      { type: 'usage', inputTokens: 4, outputTokens: 2 },
      { type: 'finish', reason: 'stop' },
    ]);
    expect(JSON.stringify(seen)).not.toContain('sig-first');
  });

  it('waits at least the Retry-After, and does not wait when that is more than 10 seconds', async () => {
    const waited = harness({
      maxRetries: 2,
      steps: [
        throws(failure('rate_limited', { status: 429, retryAfterMs: 3000 })),
        chunks({ type: 'text', text: 'ok' }),
      ],
    });
    await read(waited.host);
    expect(waited.sleeps).toHaveLength(1);
    expect(waited.sleeps[0]).toBeGreaterThanOrEqual(3000);
    expect(waited.sleeps[0]).toBeLessThanOrEqual(3250);

    const tooLong = harness({
      maxRetries: 2,
      steps: [
        throws(failure('rate_limited', { status: 429, retryAfterMs: 30_000 })),
      ],
    });
    await expect(read(tooLong.host)).rejects.toMatchObject({
      retryAfterMs: 30_000,
    });
    expect(tooLong.calls()).toBe(1);
    expect(tooLong.sleeps).toEqual([]);

    const boundary = harness({
      maxRetries: 1,
      steps: [
        throws(failure('server_error', { retryAfterMs: 10_000 })),
        chunks({ type: 'text', text: 'ok' }),
      ],
    });
    await read(boundary.host);
    expect(boundary.sleeps[0]).toBeGreaterThanOrEqual(10_000);
    expect(boundary.sleeps[0]).toBeLessThanOrEqual(10_250);

    const over = harness({
      maxRetries: 2,
      steps: [throws(failure('server_error', { retryAfterMs: 10_001 }))],
    });
    await expect(read(over.host)).rejects.toMatchObject({
      retryAfterMs: 10_001,
    });
    expect(over.calls()).toBe(1);
    expect(over.sleeps).toEqual([]);
  });

  it('ends at once when the run stops during the wait and does not send another request', async () => {
    const controller = new AbortController();
    const slept: number[] = [];
    const run = harness({
      maxRetries: 2,
      sleep: async (ms, signal) => {
        slept.push(ms);
        controller.abort();
        if (signal.aborted) return;
      },
      steps: [
        throws(failure('server_error', { status: 503, retryAfterMs: 3000 })),
        chunks({ type: 'text', text: 'should not run' }),
      ],
    });
    await expect(read(run.host, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(run.calls()).toBe(1);
    expect(slept).toEqual([expect.any(Number)]);
    expect(slept[0]).toBeGreaterThanOrEqual(3000);
  });

  it('does not retry a client that has no maxRetries, as a module client does not', async () => {
    const run = harness({
      steps: [throws(failure('server_error', { status: 503 }))],
    });
    await expect(read(run.host)).rejects.toMatchObject({ status: 503 });
    expect(run.calls()).toBe(1);
    expect(run.sleeps).toEqual([]);
  });

  it('records two request durations that exclude the waits, and leaves the rate-limit wait alone', async () => {
    const clock = new FakeClock(new Date('2026-01-01T00:00:00.000Z'));
    const metrics = new RecordingMetrics();
    const log = logger();
    const turns: string[] = [];
    const run = harness({
      maxRetries: 2,
      clock,
      telemetry: new RunTelemetry(metrics, log),
      steps: [
        throws(
          failure('rate_limited', { status: 429, retryAfterMs: 1000 }),
          [],
          0.2,
        ),
        async function* second(_attempt, moved) {
          moved.advance(0.1);
          yield { type: 'text', text: 'ok' };
          yield { type: 'finish', reason: 'stop', requestId: 'req-ok' };
        },
      ],
      rate: {
        perMinute: 1,
        limiter: {
          tryAcquire: async modelId => {
            turns.push(modelId);
            if (turns.length === 1) {
              return {
                acquired: false,
                retryAt: new Date(clock.now().getTime() + 2000),
              };
            }
            return { acquired: true };
          },
        },
      },
    });

    await read(run.host, new AbortController().signal, 'run-1');

    expect(metrics.of('ai_chat.model.request.duration')).toEqual([
      {
        name: 'ai_chat.model.request.duration',
        value: 0.2,
        attributes: {
          model: 'default',
          outcome: 'failed',
          status_code: '429',
          error_type: 'rate_limited',
          retry: 'false',
        },
      },
      {
        name: 'ai_chat.model.request.duration',
        value: 0.1,
        attributes: {
          model: 'default',
          outcome: 'ok',
          status_code: '200',
          finish_reason: 'stop',
          retry: 'true',
        },
      },
    ]);
    expect(metrics.of('ai_chat.model.request.first_token')).toEqual([
      {
        name: 'ai_chat.model.request.first_token',
        value: 0.1,
        attributes: { model: 'default' },
      },
    ]);
    const waits = metrics.of('ai_chat.model.rate_limit.wait');
    expect(waits.map(row => row.value).some(value => value >= 2)).toBe(true);
    expect(waits.every(row => row.value < 0.01 || row.value >= 2)).toBe(true);
    expect(log.warn).toHaveBeenCalledWith(
      'Model request',
      expect.objectContaining({
        sessionId: 's1',
        runId: 'run-1',
        modelId: 'default',
        attempt: 1,
        durationMs: 200,
        outcome: 'failed',
        statusCode: '429',
        errorType: 'rate_limited',
        retryInMs: expect.any(Number),
      }),
    );
    expect(log.info).toHaveBeenCalledWith(
      'Model request',
      expect.objectContaining({
        attempt: 2,
        outcome: 'ok',
        statusCode: '200',
        finishReason: 'stop',
        requestId: 'req-ok',
        firstTokenMs: 100,
        runId: 'run-1',
      }),
    );
  });

  it('logs the cache tokens of a request and passes them on', async () => {
    const log = logger();
    const usage: ModelChunk = {
      type: 'usage',
      inputTokens: 9,
      outputTokens: 1,
      cachedInputTokens: 6,
      cacheWriteTokens: 2,
    };
    const run = harness({
      telemetry: new RunTelemetry(new RecordingMetrics(), log),
      steps: [chunks({ type: 'text', text: 'ok' }, usage)],
    });

    expect(await read(run.host)).toContainEqual(usage);
    expect(log.info).toHaveBeenCalledWith(
      'Model request',
      expect.objectContaining({ cachedInputTokens: 6, cacheWriteTokens: 2 }),
    );
  });

  it('leaves a request id or a raw finish reason out of the log when it is not a short token', async () => {
    const metrics = new RecordingMetrics();
    const log = logger();
    const bad = harness({
      maxRetries: 0,
      telemetry: new RunTelemetry(metrics, log),
      steps: [
        chunks(
          { type: 'text', text: 'ok' },
          {
            type: 'finish',
            reason: 'stop',
            rawReason: 'not safe',
            requestId: 'bad/id',
          },
        ),
      ],
    });
    await read(bad.host);
    const badLine = log.info.mock.calls.find(
      call => call[0] === 'Model request',
    )?.[1] as Record<string, unknown>;
    expect(badLine).not.toHaveProperty('rawFinishReason');
    expect(badLine).not.toHaveProperty('requestId');
    expect(JSON.stringify(log.info.mock.calls)).not.toContain('not safe');
    expect(JSON.stringify(log.info.mock.calls)).not.toContain('bad/id');

    const log2 = logger();
    const good = harness({
      maxRetries: 0,
      telemetry: new RunTelemetry(metrics, log2),
      steps: [
        chunks(
          { type: 'text', text: 'ok' },
          {
            type: 'finish',
            reason: 'stop',
            rawReason: 'STOP',
            requestId: 'req_1',
          },
        ),
      ],
    });
    await read(good.host);
    expect(log2.info).toHaveBeenCalledWith(
      'Model request',
      expect.objectContaining({
        rawFinishReason: 'STOP',
        requestId: 'req_1',
      }),
    );

    const log3 = logger();
    const fromError = harness({
      maxRetries: 0,
      telemetry: new RunTelemetry(metrics, log3),
      steps: [
        throws(
          failure('rejected', {
            status: 401,
            requestId: `req/${'x'.repeat(70)}`,
          }),
        ),
      ],
    });
    await expect(read(fromError.host)).rejects.toBeDefined();
    const failed = log3.warn.mock.calls.find(
      call => call[0] === 'Model request',
    )?.[1] as Record<string, unknown>;
    expect(failed).not.toHaveProperty('requestId');
    expect(failed.errorType).toBe('rejected');
    expect(failed.statusCode).toBe('401');
  });

  it('logs a cancellation at info and does not retry it, even when the error is retryable', async () => {
    const controller = new AbortController();
    const metrics = new RecordingMetrics();
    const log = logger();
    const run = harness({
      maxRetries: 2,
      telemetry: new RunTelemetry(metrics, log),
      steps: [
        async function* stream() {
          controller.abort();
          throw failure('server_error', { status: 503 });
        },
      ],
    });
    await expect(read(run.host, controller.signal)).rejects.toMatchObject({
      reason: 'server_error',
    });
    expect(run.calls()).toBe(1);
    expect(run.sleeps).toEqual([]);
    expect(log.info).toHaveBeenCalledWith(
      'Model request',
      expect.objectContaining({ outcome: 'cancelled', attempt: 1 }),
    );
    expect(log.warn).not.toHaveBeenCalled();
    expect(metrics.of('ai_chat.model.request.duration')[0].attributes).toEqual({
      model: 'default',
      outcome: 'cancelled',
      status_code: '503',
      retry: 'false',
    });
  });

  it('does not record a first token for a tool-call-only answer, and does record a zero latency', async () => {
    const metrics = new RecordingMetrics();
    const log = logger();
    const toolsOnly = harness({
      maxRetries: 0,
      telemetry: new RunTelemetry(metrics, log),
      steps: [
        chunks({
          type: 'tool_call',
          modelCallId: 'm1',
          toolId: 'demo:read',
          input: {},
        }),
      ],
    });
    await read(toolsOnly.host);
    expect(metrics.of('ai_chat.model.request.first_token')).toEqual([]);
    expect(
      metrics.of('ai_chat.model.request.duration')[0].attributes,
    ).toMatchObject({ outcome: 'ok', status_code: '200', retry: 'false' });

    const immediate = harness({
      maxRetries: 0,
      telemetry: new RunTelemetry(new RecordingMetrics(), log),
      steps: [chunks({ type: 'text', text: 'now' })],
    });
    await read(immediate.host);
    expect(log.info).toHaveBeenCalledWith(
      'Model request',
      expect.objectContaining({ firstTokenMs: 0, outcome: 'ok' }),
    );
  });

  it('classifies a cut-off answer with nothing kept as failed, and one that kept text as truncated', async () => {
    const metrics = new RecordingMetrics();
    const emptyCut = harness({
      maxRetries: 2,
      telemetry: new RunTelemetry(metrics, logger()),
      steps: [chunks({ type: 'finish', reason: 'length' })],
    });
    await read(emptyCut.host);
    expect(emptyCut.calls()).toBe(1);
    expect(metrics.of('ai_chat.model.request.duration')[0].attributes).toEqual({
      model: 'default',
      outcome: 'failed',
      status_code: '200',
      error_type: 'output_limit',
      finish_reason: 'length',
      retry: 'false',
    });

    const metrics2 = new RecordingMetrics();
    const kept = harness({
      maxRetries: 2,
      telemetry: new RunTelemetry(metrics2, logger()),
      steps: [
        chunks(
          { type: 'text', text: 'part' },
          { type: 'finish', reason: 'content_filter' },
        ),
      ],
    });
    await read(kept.host);
    expect(metrics2.of('ai_chat.model.request.duration')[0].attributes).toEqual(
      {
        model: 'default',
        outcome: 'truncated',
        status_code: '200',
        finish_reason: 'content_filter',
        retry: 'false',
      },
    );
  });
});
