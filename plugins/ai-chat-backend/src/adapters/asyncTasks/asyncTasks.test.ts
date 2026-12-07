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
  CallContext,
  Clock,
  ItemLog,
  JsonObject,
  ToolCallItem,
  ToolDescriptor,
  ToolGateway,
  ToolOutput,
} from '@kwkevinchan/ai-chat-harness';
import {
  temporalAsyncTaskPreset,
  type AsyncTaskSourceConfig,
} from '../../asyncTasksConfig';
import type { AuditEvent, AuditLog, Logger } from '../../application/ports';
import { AsyncTaskToolGateway } from './AsyncTaskToolGateway';
import { mapStartOutput, mapStatusOutput } from './mapTask';
import { writePointer } from './pointer';
import { containsCredential, redactCredentials } from './tokenGuard';

const TOKEN = [
  'eyJhbGciOiJub25lIn0',
  'eyJzdWIiOiJqYW5lIn0',
  'signaturepad',
].join('.');
const SECRET = 'human-identity-test-secret-value32';

function source(
  over: Partial<AsyncTaskSourceConfig> = {},
): AsyncTaskSourceConfig {
  return {
    id: 'demo',
    dispatchActions: ['demo:start'],
    statusAction: 'demo:status',
    envelopeKey: '/args/aiChat',
    grantKey: '/args/aiChatGrant',
    startOutput: {
      taskId: '/workflowId',
      detailUrl: '/workflowUrl',
      ids: {
        workflowId: '/workflowId',
        runId: '/runId',
        namespace: '/namespace',
      },
    },
    statusInput: {
      workflowId: '/ids/workflowId',
      runId: '/ids/runId',
    },
    statusOutput: {
      status: '/status',
      summary: '/summary',
      error: '/failure',
      continuedAsNewRunId: '/continuedAsNewRunId',
      awaited: '/awaited',
      inputRequired: '/inputRequired',
    },
    statusMap: {
      Running: 'working',
      Completed: 'completed',
      Failed: 'failed',
      TimedOut: 'failed',
      Terminated: 'failed',
      Canceled: 'canceled',
      ContinuedAsNew: 'working',
      Waiting: 'input-required',
    },
    humanIdentity: {
      enabled: false,
      ttlSeconds: 300,
      taskIdPath: '/workflowId',
    },
    refresh: {
      maxTasksPerRun: 8,
      maxSummaryChars: 500,
      minIntervalSeconds: 30,
      timeoutMs: 1500,
    },
    polling: { maxPerMinute: 60 },
    ...over,
  };
}

class RecordingAudit implements AuditLog {
  readonly events: (AuditEvent & { outcome?: string; message?: string })[] = [];

  async begin(event: AuditEvent) {
    const record = { ...event } as (typeof this.events)[number];
    this.events.push(record);
    return {
      success: async () => {
        record.outcome = 'success';
      },
      fail: async (message: string) => {
        record.outcome = 'fail';
        record.message = message;
      },
    };
  }
}

class Inner implements ToolGateway {
  statusCalls = 0;
  readonly executed: { id: string; input: JsonObject }[] = [];
  status: () => Promise<ToolOutput> = async () => {
    this.statusCalls += 1;
    return new Promise(() => undefined);
  };

  async list(): Promise<ToolDescriptor[]> {
    return [
      {
        id: 'demo:start',
        description: 'Start',
        inputSchema: { type: 'object' },
        schemaHash: 'h',
        readOnly: true,
      },
      {
        id: 'demo:status',
        description: 'Status',
        inputSchema: { type: 'object' },
        schemaHash: 's',
        readOnly: true,
      },
    ];
  }

  async validate() {
    return { valid: true as const };
  }

  async execute(requested: ToolCallItem): Promise<ToolOutput> {
    this.executed.push({ id: requested.toolId, input: requested.input });
    if (requested.toolId === 'demo:status') return this.status();
    return {
      status: 'ok',
      output: {
        workflowId: 'wf-1',
        runId: 'run-1',
        namespace: 'default',
        workflowUrl: 'https://temporal.example/wf-1',
      },
    };
  }
}

function call(
  input: JsonObject,
  extra: Partial<ToolCallItem> = {},
): ToolCallItem {
  return {
    kind: 'tool_call',
    sessionId: 's1',
    runId: 'r1',
    seq: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    callId: 'c1',
    toolId: 'demo:start',
    input,
    schemaHash: 'h',
    policy: 'allow',
    readOnly: true,
    step: 1,
    position: 0,
    ...extra,
  };
}

function gateway(
  options: {
    inner?: Inner;
    sources?: AsyncTaskSourceConfig[];
    items?: ItemLog;
    audit?: RecordingAudit;
  } = {},
) {
  const inner = options.inner ?? new Inner();
  const audit = options.audit ?? new RecordingAudit();
  const logger: Logger = { info() {}, warn() {}, error() {} };
  const clock: Clock = { now: () => new Date('2026-01-01T00:00:00.000Z') };
  const items =
    options.items ??
    ({
      read: async () => [],
    } as unknown as ItemLog);
  const wrapped = new AsyncTaskToolGateway({
    inner,
    sources: options.sources ?? [source()],
    items,
    audit,
    clock,
    logger,
    policy: async () => ({}),
  });
  const ctx: CallContext = {
    sessionId: 's1',
    runId: 'r1',
    principal: {
      userRef: 'user:default/jane',
      credentials: { token: TOKEN },
    },
  };
  return { wrapped, inner, audit, ctx };
}

describe('async task dispatch', () => {
  it('returns the mapped task reference at once and does not wait for status', async () => {
    const { wrapped, inner, ctx, audit } = gateway();
    const started = Date.now();
    const output = await Promise.race([
      wrapped.execute(
        call({ workflowId: 'wf-1', args: { query: 'investigate' } }),
        ctx,
        { signal: AbortSignal.timeout(1000) },
      ),
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error('dispatch waited')), 500);
      }),
    ]);
    expect(Date.now() - started).toBeLessThan(200);
    expect(inner.statusCalls).toBe(0);
    expect(output).toMatchObject({
      status: 'ok',
      output: {
        taskId: 'wf-1',
        workflowId: 'wf-1',
        runId: 'run-1',
        detailUrl: 'https://temporal.example/wf-1',
        status: 'working',
      },
    });
    expect(JSON.stringify(output)).not.toContain(TOKEN);
    expect(audit.events[0]).toMatchObject({
      eventId: 'async-task-dispatch',
      requestedBy: 'user:default/jane',
      approvedBy: 'user:default/jane',
      approval: 'allow',
      taskId: 'wf-1',
      outcome: 'success',
    });
    expect(JSON.stringify(audit.events)).not.toContain(TOKEN);
  });

  it('discards envelope fields the model supplies and writes the principal instead', async () => {
    const { wrapped, inner, ctx } = gateway();
    const validation = await wrapped.validate(
      'demo:start',
      {
        workflowId: 'wf-1',
        args: {
          query: 'investigate',
          requestedBy: 'user:default/mallory',
          approvedBy: 'user:default/mallory',
        },
      },
      ctx,
    );
    expect(validation).toEqual({
      valid: true,
      input: { workflowId: 'wf-1', args: { query: 'investigate' } },
    });
    await wrapped.execute(call(validation.input as JsonObject), ctx, {
      signal: AbortSignal.timeout(1000),
    });
    expect(inner.executed[0].input).toMatchObject({
      args: {
        query: 'investigate',
        aiChat: {
          requestedBy: 'user:default/jane',
          approvedBy: 'user:default/jane',
          policy: 'allow',
          correlationId: 'c1',
        },
      },
    });
    expect(JSON.stringify(inner.executed[0].input)).not.toContain('mallory');
    expect(JSON.stringify(inner.executed[0].input)).not.toContain(TOKEN);
  });

  it('records the approver when the call was approved', async () => {
    const items = {
      read: async () => [
        {
          kind: 'approval',
          callId: 'c1',
          decision: 'allow',
          decidedBy: 'user:default/approver',
          sessionId: 's1',
          seq: 2,
          createdAt: '2026-01-01T00:00:01.000Z',
        },
      ],
    } as unknown as ItemLog;
    const { wrapped, inner, ctx, audit } = gateway({ items });
    await wrapped.execute(
      call(
        { workflowId: 'wf-1', args: {} },
        { readOnly: false, policy: 'ask' },
      ),
      ctx,
      { signal: AbortSignal.timeout(1000) },
    );
    expect(inner.executed[0].input).toMatchObject({
      args: {
        aiChat: {
          requestedBy: 'user:default/jane',
          approvedBy: 'user:default/approver',
          policy: 'approval',
        },
      },
    });
    expect(audit.events[0]).toMatchObject({
      approvedBy: 'user:default/approver',
      approval: 'approval',
      taskId: 'wf-1',
    });
  });

  it('refuses a token-sized bearer value but lets prose about bearer auth through', async () => {
    const { wrapped, ctx } = gateway();
    const refused = await wrapped.validate(
      'demo:start',
      { args: { note: 'Authorization: Bearer abcdef0123456789abcdef' } },
      ctx,
    );
    expect(refused.valid).toBe(false);
    const allowed = await wrapped.validate(
      'demo:start',
      { args: { note: 'Review the bearer auth flow of the login service' } },
      ctx,
    );
    expect(allowed.valid).toBe(true);
  });

  it('refuses a bearer, a JWT-shaped string and the current token, and stores a redacted input', async () => {
    const { wrapped, inner, ctx } = gateway();
    const inputs: JsonObject[] = [
      { args: { note: `Bearer ${TOKEN}` } },
      { args: { note: TOKEN } },
      { nested: [{ value: TOKEN }] },
    ];
    for (const input of inputs) {
      const validation = await wrapped.validate('demo:start', input, ctx);
      expect(validation.valid).toBe(false);
      if (validation.valid) throw new Error('expected a refusal');
      expect(validation.message).toMatch(/credential/);
      expect(JSON.stringify(validation.input)).not.toContain(TOKEN);
      expect(JSON.stringify(validation.input)).toContain('[redacted]');
      const output = await wrapped.execute(call(input), ctx, {
        signal: AbortSignal.timeout(1000),
      });
      expect(output.status).toBe('error');
    }
    expect(inner.executed).toHaveLength(0);
    expect(containsCredential({ note: TOKEN }, [TOKEN])).toBe(true);
    expect(redactCredentials({ note: TOKEN }, [TOKEN])).toEqual({
      note: '[redacted]',
    });
  });

  it('passes a human-identity grant only to the start call', async () => {
    const { wrapped, inner, ctx, audit } = gateway({
      sources: [
        source({
          humanIdentity: {
            enabled: true,
            secret: SECRET,
            ttlSeconds: 60,
            audience: 'workers',
            taskIdPath: '/workflowId',
          },
        }),
      ],
    });
    const output = await wrapped.execute(
      call({ workflowId: 'wf-1', args: { aiChatGrant: 'forged' } }),
      ctx,
      { signal: AbortSignal.timeout(1000) },
    );
    const grant = (inner.executed[0].input.args as JsonObject).aiChatGrant;
    expect(typeof grant).toBe('string');
    expect(grant).toMatch(/^v1\./);
    expect(grant).not.toBe('forged');
    expect(JSON.stringify(output)).not.toContain(grant as string);
    expect(JSON.stringify(audit.events)).not.toContain(grant as string);
    expect(audit.events[0]).toMatchObject({
      taskId: 'wf-1',
      grantExpiresAt: '2026-01-01T00:01:00.000Z',
    });
    expect(audit.events[0]).toEqual(
      expect.objectContaining({
        grantId: expect.any(String),
        grantFingerprint: expect.any(String),
      }),
    );
    expect(
      (audit.events[0] as { grantFingerprint?: string }).grantFingerprint,
    ).not.toBe(grant);
  });

  it('does not dispatch when the grant has no task id to bind', async () => {
    const { wrapped, inner, ctx } = gateway({
      sources: [
        source({
          humanIdentity: {
            enabled: true,
            secret: SECRET,
            ttlSeconds: 60,
            audience: 'workers',
            taskIdPath: '/workflowId',
          },
        }),
      ],
    });
    const output = await wrapped.execute(call({ args: {} }), ctx, {
      signal: AbortSignal.timeout(1000),
    });
    expect(output).toMatchObject({ status: 'error' });
    expect(inner.executed).toHaveLength(0);
  });
});

describe('task mapping', () => {
  const src = source();

  it('maps a start result and follows ContinuedAsNew once', () => {
    const started = mapStartOutput({
      output: {
        workflowId: 'wf-1',
        runId: 'run-1',
        namespace: 'default',
        workflowUrl: 'https://temporal.example/wf-1',
      },
      source: src,
      sessionId: 's1',
      now: '2026-01-01T00:00:00.000Z',
    });
    expect(started.ok && started.snapshot).toMatchObject({
      taskId: 'wf-1',
      runId: 'run-1',
      detailUrl: 'https://temporal.example/wf-1',
      status: 'working',
    });
    if (!started.ok) return;
    const continued = mapStatusOutput({
      current: started.snapshot,
      output: { status: 'ContinuedAsNew', continuedAsNewRunId: 'run-2' },
      source: src,
      now: '2026-01-01T00:00:01.000Z',
    });
    expect(continued.followRunId).toBe('run-2');
    expect(continued.snapshot.runId).toBe('run-2');
    const running = mapStatusOutput({
      current: started.snapshot,
      output: { status: 'Running', continuedAsNewRunId: 'run-9' },
      source: src,
      now: '2026-01-01T00:00:01.000Z',
    });
    expect(running.followRunId).toBeUndefined();
    expect(running.snapshot.status).toBe('working');
    const waiting = mapStatusOutput({
      current: started.snapshot,
      output: { status: 'Running', awaited: 'group:default/sre' },
      source: src,
      now: '2026-01-01T00:00:01.000Z',
    });
    expect(waiting.snapshot.status).toBe('input-required');
    expect(waiting.snapshot.awaited).toBe('group:default/sre');
    const failed = mapStatusOutput({
      current: started.snapshot,
      output: {
        status: 'Failed',
        failure: 'boom\n    at worker (file.js:1:1)',
      },
      source: src,
      now: '2026-01-01T00:00:01.000Z',
    });
    expect(failed.snapshot.status).toBe('failed');
    expect(failed.snapshot.error).toBe('boom');
    expect(failed.snapshot.error).not.toContain('at worker');
  });

  it('clears stale awaited, error and progress fields when status advances', () => {
    const started = mapStartOutput({
      output: {
        workflowId: 'wf-1',
        runId: 'run-1',
        namespace: 'default',
        workflowUrl: 'https://temporal.example/wf-1',
      },
      source: src,
      sessionId: 's1',
      now: '2026-01-01T00:00:00.000Z',
    });
    if (!started.ok) throw new Error('expected start snapshot');
    const waiting = mapStatusOutput({
      current: started.snapshot,
      output: {
        status: 'Running',
        awaited: 'group:default/sre',
        failure: 'transient warning',
      },
      source: src,
      now: '2026-01-01T00:00:01.000Z',
    });
    expect(waiting.snapshot.status).toBe('input-required');
    expect(waiting.snapshot.awaited).toBe('group:default/sre');
    expect(waiting.snapshot.error).toBe('transient warning');

    const completed = mapStatusOutput({
      current: waiting.snapshot,
      output: { status: 'Completed', summary: 'All checks passed.' },
      source: src,
      now: '2026-01-01T00:00:02.000Z',
    });
    expect(completed.snapshot.status).toBe('completed');
    expect(completed.snapshot.summary).toBe('All checks passed.');
    expect(completed.snapshot.awaited).toBeUndefined();
    expect(completed.snapshot.error).toBeUndefined();
    expect(completed.snapshot.progress).toBeUndefined();
  });

  it('maps Temporal get-workflow steps, workflowUrl and failure message with the preset', () => {
    const temporal: AsyncTaskSourceConfig = {
      id: 'temporal',
      ...temporalAsyncTaskPreset(),
    };
    const started = mapStartOutput({
      output: {
        workflowId: 'wf-2',
        runId: 'run-1',
        namespace: 'default',
        workflowUrl: 'https://temporal.example/wf-2/run-1',
      },
      source: temporal,
      sessionId: 's1',
      now: '2026-01-01T00:00:00.000Z',
    });
    if (!started.ok) throw new Error('expected start snapshot');

    const working = mapStatusOutput({
      current: started.snapshot,
      output: {
        status: 'Running',
        workflowUrl: 'https://temporal.example/wf-2/run-2',
        steps: {
          completed: 2,
          running: 1,
          failed: 0,
          seen: 3,
          truncated: false,
          currentSteps: ['review'],
          current: 'Waiting on review',
        },
      },
      source: temporal,
      now: '2026-01-01T00:00:01.000Z',
    });
    expect(working.snapshot).toMatchObject({
      status: 'working',
      detailUrl: 'https://temporal.example/wf-2/run-2',
      summary: 'Waiting on review',
      progress: {
        completed: 2,
        total: 3,
      },
    });

    const failed = mapStatusOutput({
      current: working.snapshot,
      output: {
        status: 'Failed',
        workflowUrl: 'https://temporal.example/wf-2/run-2',
        failure: {
          message: 'activity failed\n    at step (worker.js:12:3)',
          type: 'ApplicationFailure',
        },
      },
      source: temporal,
      now: '2026-01-01T00:00:02.000Z',
    });
    expect(failed.snapshot.status).toBe('failed');
    expect(failed.snapshot.error).toBe('activity failed');
    expect(failed.snapshot.progress).toBeUndefined();
  });

  it('appends an envelope onto an args array', () => {
    const written = writePointer({ args: ['query'] }, '/args/-', { ok: true });
    expect(written.ok && written.value).toEqual({
      args: ['query', { ok: true }],
    });
  });
});
