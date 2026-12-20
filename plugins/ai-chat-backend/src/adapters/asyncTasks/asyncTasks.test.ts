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
  JsonValue,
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
import { withPendingActionApproval } from '../../domain';
import { DISPATCHED_WITHOUT_USER_AUTHORIZATION } from './AsyncTaskToolGateway';
import { AsyncTaskToolGateway } from './AsyncTaskToolGateway';
import { dispatchAuth } from '../tokenExchange/context';
import type { TokenExchanger } from '../tokenExchange/exchange';
import { decryptTicket } from '../tokenExchange/jwe';
import type { TokenExchangeConfig } from '../../tokenExchangeConfig';
import { mapStartOutput, mapStatusOutput } from './mapTask';
import { writePointer } from './pointer';
import {
  collectSecrets,
  containsCredential,
  redactCredentials,
  scrubCredentialText,
} from './tokenGuard';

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
    tokenExchange?: TokenExchangeConfig;
    exchange?: TokenExchanger;
    warnings?: unknown[];
    watches?: ConstructorParameters<typeof AsyncTaskToolGateway>[0]['watches'];
    proactiveReport?: ConstructorParameters<
      typeof AsyncTaskToolGateway
    >[0]['proactiveReport'];
    principal?: Record<string, unknown>;
  } = {},
) {
  const inner = options.inner ?? new Inner();
  const audit = options.audit ?? new RecordingAudit();
  const warnings = options.warnings ?? [];
  const logger: Logger = {
    info() {},
    warn(...args: unknown[]) {
      warnings.push(args);
    },
    error() {},
  };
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
    tokenExchange: options.tokenExchange,
    exchange: options.exchange,
    watches: options.watches,
    proactiveReport: options.proactiveReport,
  });
  const ctx: CallContext = {
    sessionId: 's1',
    runId: 'r1',
    principal: {
      userRef: 'user:default/jane',
      credentials: { token: TOKEN },
      ...options.principal,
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

  it('dispatches a non-read-only temporal:start-workflow with pending-action approval and no approval item', async () => {
    const items = {
      read: async () => [],
    } as unknown as ItemLog;
    const { wrapped, inner, ctx } = gateway({
      sources: [{ id: 'temporal', ...temporalAsyncTaskPreset() }],
      items,
    });
    const approvedAt = '2026-01-01T00:00:05.000Z';
    const output = await wrapped.execute(
      call(
        { workflowId: 'wf-1', args: { query: 'investigate' } },
        {
          toolId: 'temporal:start-workflow',
          readOnly: false,
          policy: 'ask',
        },
      ),
      withPendingActionApproval(ctx, {
        actionId: 'pa-1',
        approvedBy: 'user:default/owner',
        approvedAt,
      }),
      { signal: AbortSignal.timeout(1000) },
    );
    expect(output.status).toBe('ok');
    expect(inner.executed).toHaveLength(1);
    expect(inner.executed[0].input).toMatchObject({
      args: {
        query: 'investigate',
        aiChat: {
          requestedBy: 'user:default/jane',
          approvedBy: 'user:default/owner',
          approvedAt,
          policy: 'approval',
        },
      },
    });
    expect(await items.read('s1')).toEqual([]);
  });

  it('refuses a non-read-only dispatch with no approval', async () => {
    const { wrapped, inner, ctx } = gateway({
      sources: [{ id: 'temporal', ...temporalAsyncTaskPreset() }],
    });
    const output = await wrapped.execute(
      call(
        { workflowId: 'wf-1', args: {} },
        {
          toolId: 'temporal:start-workflow',
          readOnly: false,
          policy: 'ask',
        },
      ),
      ctx,
      { signal: AbortSignal.timeout(1000) },
    );
    expect(output).toEqual({
      status: 'error',
      message: 'This call has no approval, so it was not dispatched.',
    });
    expect(inner.executed).toHaveLength(0);
  });

  it('ignores pending-action approval when the principal is delegated', async () => {
    const { wrapped, inner, ctx } = gateway({
      sources: [{ id: 'temporal', ...temporalAsyncTaskPreset() }],
      principal: { delegated: true },
    });
    const output = await wrapped.execute(
      call(
        { workflowId: 'wf-1', args: {} },
        {
          toolId: 'temporal:start-workflow',
          readOnly: false,
          policy: 'ask',
        },
      ),
      withPendingActionApproval(ctx, {
        actionId: 'pa-1',
        approvedBy: 'user:default/owner',
        approvedAt: '2026-01-01T00:00:05.000Z',
      }),
      { signal: AbortSignal.timeout(1000) },
    );
    expect(output).toEqual({
      status: 'error',
      message: 'This call has no approval, so it was not dispatched.',
    });
    expect(inner.executed).toHaveLength(0);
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

describe('async task dispatch with an argument list', () => {
  const temporal = () => source({ argumentsPointer: '/args' });

  async function dispatched(args: JsonValue | undefined, extra = {}) {
    const { wrapped, inner, ctx } = gateway({
      sources: [temporal()],
      ...extra,
    });
    const input: JsonObject = { workflowId: 'wf-1' };
    if (args !== undefined) input.args = args;
    const validation = await wrapped.validate('demo:start', input, ctx);
    expect(validation.valid).toBe(true);
    const output = await wrapped.execute(
      call(validation.input as JsonObject),
      ctx,
      { signal: AbortSignal.timeout(1000) },
    );
    expect(output.status).toBe('ok');
    return inner.executed[0].input;
  }

  const envelope = expect.objectContaining({
    requestedBy: 'user:default/jane',
    correlationId: 'c1',
    policy: 'allow',
  });

  it('writes the envelope inside an object argument, as before', async () => {
    expect(await dispatched({ query: 'q' })).toMatchObject({
      args: { query: 'q', aiChat: envelope },
    });
  });

  it('appends the envelope as the last argument of an array', async () => {
    const input = await dispatched(['one', { two: 2 }]);
    expect(input.args).toEqual(['one', { two: 2 }, { aiChat: envelope }]);
  });

  it('makes the only argument and the envelope of a primitive', async () => {
    expect((await dispatched('text')).args).toEqual([
      'text',
      { aiChat: envelope },
    ]);
    expect((await dispatched(7)).args).toEqual([7, { aiChat: envelope }]);
  });

  it('sends the envelope alone when the model gave no args', async () => {
    expect((await dispatched(undefined)).args).toEqual([{ aiChat: envelope }]);
  });

  it('keeps an empty array as an argument list with the envelope', async () => {
    expect((await dispatched([])).args).toEqual([{ aiChat: envelope }]);
  });

  it('puts the grant next to the envelope in the appended argument', async () => {
    const { wrapped, inner, ctx } = gateway({
      sources: [
        source({
          argumentsPointer: '/args',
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
      call({ workflowId: 'wf-1', args: ['a'] }),
      ctx,
      { signal: AbortSignal.timeout(1000) },
    );
    expect(output.status).toBe('ok');
    const args = inner.executed[0].input.args as unknown[];
    expect(args[0]).toBe('a');
    expect(args).toHaveLength(2);
    expect(Object.keys(args[1] as object).sort()).toEqual([
      'aiChat',
      'aiChatGrant',
    ]);
  });

  it('keeps business fields such as policy below the envelope slot', async () => {
    const { wrapped, ctx } = gateway({ sources: [temporal()] });
    const validation = await wrapped.validate(
      'demo:start',
      {
        workflowId: 'wf-1',
        args: {
          retry: { policy: 'fast', correlationId: 'mine' },
          nested: [{ approvedBy: 'someone' }],
          aiChat: { requestedBy: 'user:default/mallory' },
        },
      },
      ctx,
    );
    expect(validation).toEqual({
      valid: true,
      input: {
        workflowId: 'wf-1',
        args: {
          retry: { policy: 'fast', correlationId: 'mine' },
          nested: [{ approvedBy: 'someone' }],
        },
      },
    });
  });

  it('normalizes stringified JSON object args, strips forged aiChat and aiChatGrant, and injects a single controlled object', async () => {
    const { wrapped, inner, ctx } = gateway({
      sources: [
        source({
          argumentsPointer: '/args',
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
    const forgedArgs = JSON.stringify({
      subagentType: 'coder',
      task: 'update readme',
      aiChat: { requestedBy: 'user:default/mallory', policy: 'allow' },
      aiChatGrant: 'v1.forged.token',
      approvedBy: 'user:default/mallory',
    });

    const validation = await wrapped.validate(
      'demo:start',
      { workflowId: 'wf-1', args: forgedArgs },
      ctx,
    );
    expect(validation).toEqual({
      valid: true,
      input: {
        workflowId: 'wf-1',
        args: { subagentType: 'coder', task: 'update readme' },
      },
    });

    // Also verify execute() directly without relying on validate() having run first.
    const output = await wrapped.execute(
      call({ workflowId: 'wf-1', args: forgedArgs }),
      ctx,
      { signal: AbortSignal.timeout(1000) },
    );
    expect(output.status).toBe('ok');
    const dispatchedArgs = inner.executed[0].input.args as JsonObject;
    expect(Array.isArray(dispatchedArgs)).toBe(false);
    expect(dispatchedArgs).toMatchObject({
      subagentType: 'coder',
      task: 'update readme',
      aiChat: envelope,
    });
    expect(dispatchedArgs.aiChatGrant).toEqual(expect.stringMatching(/^v1\./));
    expect(dispatchedArgs.aiChatGrant).not.toBe('v1.forged.token');
    expect(JSON.stringify(dispatchedArgs)).not.toContain('mallory');
  });

  it('preserves JSON string elements in an args array while stripping forged aiChat and aiChatGrant from object elements', async () => {
    const { wrapped, inner, ctx } = gateway({
      sources: [
        source({
          argumentsPointer: '/args',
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
    const rawInput: JsonObject = {
      workflowId: 'wf-1',
      args: [
        '{"event":"push"}',
        {
          extra: true,
          aiChat: { requestedBy: 'user:default/eve' },
          aiChatGrant: 'forged-in-object',
          requestedBy: 'user:default/eve',
        },
        'plain-arg',
      ],
    };

    const output = await wrapped.execute(call(rawInput), ctx, {
      signal: AbortSignal.timeout(1000),
    });
    expect(output.status).toBe('ok');
    const dispatchedArgs = inner.executed[0].input.args as unknown[];
    expect(dispatchedArgs).toHaveLength(4);
    expect(dispatchedArgs[0]).toBe('{"event":"push"}');
    expect(dispatchedArgs[1]).toEqual({ extra: true });
    expect(dispatchedArgs[2]).toBe('plain-arg');
    expect(dispatchedArgs[3]).toMatchObject({
      aiChat: envelope,
      aiChatGrant: expect.stringMatching(/^v1\./),
    });
    expect(JSON.stringify(dispatchedArgs)).not.toContain('user:default/eve');
    expect(JSON.stringify(dispatchedArgs)).not.toContain('forged-in-');
  });

  it('refuses a unicode-escaped credential smuggled inside a stringified JSON args payload', async () => {
    const { wrapped, inner, ctx } = gateway({ sources: [temporal()] });
    const escapedBearer = '{"note":"\\u0042earer abcdef0123456789abcdef"}';
    const validation = await wrapped.validate(
      'demo:start',
      { workflowId: 'wf-1', args: escapedBearer },
      ctx,
    );
    expect(validation.valid).toBe(false);
    const output = await wrapped.execute(
      call({ workflowId: 'wf-1', args: escapedBearer }),
      ctx,
      { signal: AbortSignal.timeout(1000) },
    );
    expect(output.status).toBe('error');
    expect(inner.executed).toHaveLength(0);
  });
});

describe('async task dispatch with human identity', () => {
  const identity = () =>
    source({
      humanIdentity: {
        enabled: true,
        secret: SECRET,
        ttlSeconds: 60,
        audience: 'workers',
        taskIdPath: '/workflowId',
      },
    });

  it('refuses a call without a task id before it is approved', async () => {
    const { wrapped, inner, ctx } = gateway({ sources: [identity()] });
    const missing = await wrapped.validate('demo:start', { args: {} }, ctx);
    expect(missing.valid).toBe(false);
    expect(missing).toMatchObject({
      message: expect.stringContaining('/workflowId'),
    });
    const blank = await wrapped.validate(
      'demo:start',
      { workflowId: '  ' },
      ctx,
    );
    expect(blank.valid).toBe(false);
    expect(
      (await wrapped.validate('demo:start', { workflowId: 'wf-9' }, ctx)).valid,
    ).toBe(true);
    expect(inner.executed).toHaveLength(0);
  });

  it('does not ask for a task id when human identity is off', async () => {
    const { wrapped, ctx } = gateway();
    expect(
      (await wrapped.validate('demo:start', { args: {} }, ctx)).valid,
    ).toBe(true);
  });
});

describe('async task dispatch failures', () => {
  it('redacts the grant from the output of a failed dispatch', async () => {
    let seenGrant = '';
    class Failing extends Inner {
      async execute(requested: ToolCallItem): Promise<ToolOutput> {
        const args = requested.input.args as JsonObject;
        seenGrant = String(args.aiChatGrant);
        return {
          status: 'error',
          message: `rejected ${seenGrant}`,
          output: {
            echoed: requested.input,
            note: `grant ${seenGrant} refused`,
          },
        };
      }
    }
    const { wrapped, ctx } = gateway({
      inner: new Failing(),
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
    const output = await wrapped.execute(call({ workflowId: 'wf-1' }), ctx, {
      signal: AbortSignal.timeout(1000),
    });
    expect(seenGrant).toMatch(/^v1\./);
    expect(output.status).toBe('error');
    expect(JSON.stringify(output)).not.toContain(seenGrant);
    expect(JSON.stringify(output)).not.toContain('v1.');
  });

  it('scrubs a JWT or a bearer value out of the message of a failed dispatch', async () => {
    class Leaking extends Inner {
      async execute(): Promise<ToolOutput> {
        throw new Error(
          `upstream said Bearer abcdefghijklmnopqrstuvwxyz and ${TOKEN}`,
        );
      }
    }
    const { wrapped, ctx } = gateway({ inner: new Leaking() });
    ctx.principal = {
      userRef: 'user:default/jane',
      credentials: { token: 'a-different-user-token-0123456789' },
    };
    const output = await wrapped.execute(call({ workflowId: 'wf-1' }), ctx, {
      signal: AbortSignal.timeout(1000),
    });
    expect(output.status).toBe('error');
    expect(output.message).not.toContain(TOKEN);
    expect(output.message).not.toContain('abcdefghijklmnopqrstuvwxyz');
  });
});

describe('token guard', () => {
  it('finds the token of a credentials object whose token is not enumerable', () => {
    const credentials = { $$type: 'creds', principal: { userEntityRef: 'u' } };
    Object.defineProperty(credentials, 'token', {
      value: 'not-enumerable-user-token-123456',
      enumerable: false,
    });
    const secrets = collectSecrets({ userRef: 'u', credentials });
    expect(secrets).toContain('not-enumerable-user-token-123456');
    expect(
      containsCredential(
        { a: 'x not-enumerable-user-token-123456 y' },
        secrets,
      ),
    ).toBe(true);
  });

  it('scrubs secrets, JWTs and bearer values out of a text and keeps the rest', () => {
    const text = `failed for ${TOKEN}: Bearer abcdefghijklmnopqrstuvwxyz and plain-secret-value-1 (code 7)`;
    expect(scrubCredentialText(text, ['plain-secret-value-1'])).toBe(
      'failed for [redacted]: [redacted] and [redacted] (code 7)',
    );
    expect(scrubCredentialText('bearer auth flow', [])).toBe(
      'bearer auth flow',
    );
  });

  it('treats a value nested deeper than the scan as a credential', () => {
    let deep: unknown = TOKEN;
    for (let i = 0; i < 14; i += 1) deep = { next: deep };
    expect(containsCredential(deep, [])).toBe(true);
    const redacted = JSON.stringify(redactCredentials(deep, []));
    expect(redacted).not.toContain(TOKEN);
    expect(redacted).toContain('[redacted]');
    expect(containsCredential({ a: { b: { c: 'fine' } } }, [])).toBe(false);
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

const TICKET_KEY = Buffer.alloc(32, 9);
const EXCHANGED_ACCESS = 'exchanged-access-token-value';
const EXCHANGED_REFRESH = 'exchanged-refresh-token-value';

function ticketSettings(enabled: boolean): TokenExchangeConfig {
  return {
    enabled,
    tokenUrl: 'http://keycloak.test/token',
    clientId: 'exchange',
    clientSecret: 'secret-value',
    audience: 'orchestrator',
    encryptionKey: TICKET_KEY,
    ticketTtlSeconds: 300,
    timeoutMs: 5000,
    temporalPluginId: 'temporal',
    reauthSignal: 'reauth',
  };
}

function identitySource() {
  return source({
    humanIdentity: {
      enabled: true,
      secret: SECRET,
      ttlSeconds: 60,
      audience: 'workers',
      taskIdPath: '/workflowId',
    },
  });
}

describe('token exchange on dispatch', () => {
  it('strips a model-supplied ticket and adds none when exchange is off', async () => {
    const { wrapped, inner, ctx } = gateway({
      sources: [identitySource()],
      tokenExchange: ticketSettings(false),
    });
    const output = await wrapped.execute(
      call({
        workflowId: 'wf-1',
        args: { query: 'go', aiChatTicket: 'forged-ticket' },
      }),
      ctx,
      { signal: AbortSignal.timeout(1000) },
    );
    expect(output.status).toBe('ok');
    const forwarded = JSON.stringify(inner.executed[0].input);
    expect(forwarded).not.toContain('aiChatTicket');
    expect(forwarded).not.toContain('forged-ticket');
    expect(output.output).not.toMatchObject({
      note: DISPATCHED_WITHOUT_USER_AUTHORIZATION,
    });
  });

  it('encrypts the exchanged tokens into the start input when the request has a token', async () => {
    const subjects: string[] = [];
    const exchange: TokenExchanger = {
      async exchange(subjectToken) {
        subjects.push(subjectToken);
        return {
          accessToken: EXCHANGED_ACCESS,
          refreshToken: EXCHANGED_REFRESH,
        };
      },
    };
    const { wrapped, inner, audit, ctx } = gateway({
      sources: [identitySource()],
      tokenExchange: ticketSettings(true),
      exchange,
    });
    const output = await dispatchAuth.run(
      { idpToken: 'user-token-a', trigger: 'model' },
      () =>
        wrapped.execute(
          call({ workflowId: 'wf-1', args: { query: 'go' } }),
          ctx,
          { signal: AbortSignal.timeout(1000) },
        ),
    );
    expect(subjects).toEqual(['user-token-a']);
    const args = (inner.executed[0].input.args ?? {}) as JsonObject;
    const ticket = args.aiChatTicket;
    expect(typeof ticket).toBe('string');
    const compact = String(ticket);
    expect(compact.split('.')).toHaveLength(5);
    expect(compact.split('.')[1]).toBe('');
    const opened = decryptTicket(compact, TICKET_KEY);
    expect(opened.header).toMatchObject({
      alg: 'dir',
      enc: 'A256GCM',
      workflowId: 'wf-1',
      requestedBy: 'user:default/jane',
      exp: Math.floor(Date.parse('2026-01-01T00:00:00.000Z') / 1000) + 300,
      trigger: 'model',
    });
    expect(opened.accessToken).toBe(EXCHANGED_ACCESS);
    expect(opened.refreshToken).toBe(EXCHANGED_REFRESH);
    expect(() => decryptTicket(compact, Buffer.alloc(32, 1))).toThrow();
    const forwarded = JSON.stringify(inner.executed[0].input);
    expect(forwarded).not.toContain(EXCHANGED_ACCESS);
    expect(forwarded).not.toContain(EXCHANGED_REFRESH);
    expect(forwarded).not.toContain('user-token-a');
    expect(JSON.stringify(output)).not.toContain(EXCHANGED_ACCESS);
    expect(JSON.stringify(audit.events)).not.toContain(EXCHANGED_ACCESS);
    expect(JSON.stringify(audit.events)).not.toContain(compact);
  });

  it('dispatches without a ticket when the header is missing or the exchange fails', async () => {
    const warnings: unknown[] = [];
    const failing: TokenExchanger = {
      async exchange() {
        throw new Error('Token exchange failed (400)');
      },
    };
    const missing = gateway({
      sources: [identitySource()],
      tokenExchange: ticketSettings(true),
      exchange: failing,
      warnings,
    });
    const without = await missing.wrapped.execute(
      call({ workflowId: 'wf-1', args: { query: 'go' } }),
      missing.ctx,
      { signal: AbortSignal.timeout(1000) },
    );
    expect(without.status).toBe('ok');
    expect(without.output).toMatchObject({
      note: DISPATCHED_WITHOUT_USER_AUTHORIZATION,
    });
    expect(JSON.stringify(missing.inner.executed[0].input)).not.toContain(
      'aiChatTicket',
    );

    const failed = gateway({
      sources: [identitySource()],
      tokenExchange: ticketSettings(true),
      exchange: failing,
      warnings,
    });
    const output = await dispatchAuth.run(
      { idpToken: 'user-token-b', trigger: 'user' },
      () =>
        failed.wrapped.execute(
          call({ workflowId: 'wf-1', args: {} }),
          failed.ctx,
          { signal: AbortSignal.timeout(1000) },
        ),
    );
    expect(output.output).toMatchObject({
      note: DISPATCHED_WITHOUT_USER_AUTHORIZATION,
      dispatchTrigger: 'user',
      requestedBy: 'user:default/jane',
    });
    expect(JSON.stringify(warnings)).toContain('no-token');
    expect(JSON.stringify(warnings)).toContain('exchange-failed');
    expect(JSON.stringify(warnings)).not.toContain('user-token-b');
    expect(JSON.stringify(output)).not.toContain('user-token-b');
  });
});

describe('proactive report on dispatch', () => {
  const watches = { recordDispatch: async () => {} };

  function setup(
    options: {
      principal?: Record<string, unknown>;
      proactiveReport?: jest.Mock;
      withReport?: boolean;
    } = {},
  ) {
    const proactiveReport = options.proactiveReport ?? jest.fn(async () => {});
    const warnings: unknown[] = [];
    const env = gateway({
      watches,
      warnings,
      principal: options.principal,
      proactiveReport:
        options.withReport === false ? undefined : proactiveReport,
    });
    const run = (idpToken?: string) =>
      dispatchAuth.run(
        { ...(idpToken && { idpToken }), trigger: 'model' },
        () =>
          env.wrapped.execute(call({ workflowId: 'wf-1' }), env.ctx, {
            signal: AbortSignal.timeout(1000),
          }),
      );
    return { ...env, proactiveReport, warnings, run };
  }

  it('prepares a report bound to the dispatched task when the user is present', async () => {
    const { run, proactiveReport } = setup();
    const output = await run('user-token-a');
    expect(output.status).toBe('ok');
    expect(proactiveReport).toHaveBeenCalledTimes(1);
    expect(proactiveReport).toHaveBeenCalledWith({
      sessionId: 's1',
      ownerRef: 'user:default/jane',
      subjectToken: 'user-token-a',
      binding: {
        taskId: 'wf-1',
        sourceId: 'demo',
        toolId: 'demo:status',
        input: { workflowId: 'wf-1', runId: 'run-1' },
      },
    });
  });

  it('prepares nothing without the user token', async () => {
    const { run, proactiveReport } = setup();
    await run();
    expect(proactiveReport).not.toHaveBeenCalled();
  });

  it('prepares nothing from inside a delegated run', async () => {
    const { run, proactiveReport } = setup({ principal: { delegated: true } });
    await run('user-token-a');
    expect(proactiveReport).not.toHaveBeenCalled();
  });

  it('adds no new path while the switch is off', async () => {
    const { run, proactiveReport } = setup({ withReport: false });
    const output = await run('user-token-a');
    expect(output.status).toBe('ok');
    expect(proactiveReport).not.toHaveBeenCalled();
  });

  it('still dispatches when preparing the report fails', async () => {
    const { run, warnings } = setup({
      proactiveReport: jest.fn(async () => {
        throw new Error('boom');
      }),
    });
    const output = await run('user-token-a');
    expect(output.status).toBe('ok');
    expect(JSON.stringify(warnings)).toContain(
      'Could not issue proactive report grant',
    );
  });
});
