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
  AdvanceRun,
  emptyExtensions,
  type DelegatedRunHooks,
} from '../application';
import { decideNextAction, type Item } from '../domain';
import { tool } from '../domain/fixtures';
import { latestDirectUserSeq, toSegments } from '../domain/modelInput/messages';
import { callTool, say, usedTokens, type FakeTool } from '../testing';
import { defaultLimits, kit } from '../testing/fixture';

const writeTool: FakeTool = {
  descriptor: tool({ id: 'jira:comment', readOnly: false }),
  execute: () => ({ status: 'ok', output: { ok: true } }),
};

async function runWithDelegation(
  t: Awaited<ReturnType<typeof kit>>,
  delegation: DelegatedRunHooks,
) {
  const loop = new AdvanceRun({
    items: t.items,
    tools: t.tools,
    run: t.run,
    clock: t.clock,
    ids: t.ids,
    extensions: emptyExtensions(),
    observer: t.observed,
    modelInputs: t.modelInputs,
  });
  const generator = loop.execute({ ...t.request(), delegation });
  for (;;) {
    const next = await generator.next();
    if (next.done) return next.value;
  }
}

describe('delegation_trigger and DelegatedRunHooks', () => {
  it('treats delegation_trigger as a flow start item for decideNextAction and a user segment in modelInput', () => {
    const trigger: Item = {
      sessionId: 's1',
      seq: 1,
      runId: 'r1',
      createdAt: '2026-06-15T10:00:00.000Z',
      kind: 'delegation_trigger',
      text: 'Run delegated goal',
      delegationId: 'del-1',
      chainId: 'chain-1',
      triggerKind: 'subagent_start',
    };

    expect(
      decideNextAction(
        [trigger],
        { stepsUsed: 0, toolCallsUsed: 0, elapsedSeconds: 0 },
        defaultLimits,
      ),
    ).toEqual({ type: 'call_model' });

    expect(latestDirectUserSeq([trigger])).toBe(1);
    const segments = toSegments([trigger], {
      results: new Map(),
      decisions: new Map(),
      started: new Set(),
    });
    expect(segments).toHaveLength(1);
    expect(segments[0].role).toBe('user');
    expect(segments[0].messages).toEqual([
      { role: 'user', content: 'Run delegated goal' },
    ]);
  });

  it('invokes onUsage, execute (with writeToolStarted), and skip through AdvanceRun', async () => {
    const t = await kit({
      log: [
        {
          kind: 'delegation_trigger',
          text: 'Execute checks',
          delegationId: 'del-1',
          chainId: 'chain-1',
          triggerKind: 'subagent_start',
        },
      ],
      tools: [writeTool],
      script: [
        [
          callTool('c-write', 'jira:comment', { text: 'ok' }),
          callTool('c-skip', 'jira:comment', { text: 'blocked' }),
          usedTokens(120, 30),
        ],
        [say('Finished step.'), usedTokens(50, 10)],
      ],
    });

    const usageDeltas: Array<{ tokensDelta?: number }> = [];
    const afterExecute = jest.fn(async () => {});
    const evaluateToolCall = jest.fn(async ({ call }) => {
      if (call.input.text === 'ok') {
        return {
          action: 'execute' as const,
          writeToolStarted: true,
          afterExecute,
        };
      }
      return {
        action: 'skip' as const,
        status: 'ok' as const,
        message: 'Queued for owner approval',
      };
    });

    const outcome = await runWithDelegation(t, {
      evaluateToolCall,
      onUsage: async delta => {
        usageDeltas.push(delta);
      },
    });

    expect(outcome).toEqual({ status: 'completed' });
    expect(t.tools.executed.map(c => c.input.text)).toEqual(['ok']);
    expect(afterExecute).toHaveBeenCalledTimes(1);
    expect(evaluateToolCall).toHaveBeenCalledTimes(2);
    expect(usageDeltas.reduce((s, d) => s + (d.tokensDelta ?? 0), 0)).toBe(210);

    const persisted = await t.read();
    const writeCall = persisted.find(
      i => i.kind === 'tool_call' && i.input.text === 'ok',
    );
    const skipCall = persisted.find(
      i => i.kind === 'tool_call' && i.input.text === 'blocked',
    );
    expect(writeCall && writeCall.kind === 'tool_call').toBe(true);
    expect(skipCall && skipCall.kind === 'tool_call').toBe(true);
    const writeCallId =
      writeCall?.kind === 'tool_call' ? writeCall.callId : undefined;
    const skipCallId =
      skipCall?.kind === 'tool_call' ? skipCall.callId : undefined;
    expect(
      persisted.some(
        i => i.kind === 'tool_started' && i.callId === writeCallId,
      ),
    ).toBe(true);
    expect(
      persisted.find(i => i.kind === 'tool_result' && i.callId === skipCallId),
    ).toMatchObject({
      status: 'ok',
      message: 'Queued for owner approval',
    });
  });

  it('stops run when evaluateToolCall returns stopRun and hides tools when disableTools is true', async () => {
    const t = await kit({
      log: [
        {
          kind: 'delegation_trigger',
          text: 'Trip breaker',
          delegationId: 'del-1',
          chainId: 'chain-1',
          triggerKind: 'subagent_start',
        },
      ],
      tools: [writeTool],
      script: [[callTool('c1', 'jira:comment', {}), usedTokens(10, 5)]],
    });

    const outcome = await runWithDelegation(t, {
      evaluateToolCall: async () => ({
        action: 'skip',
        status: 'error',
        message: 'Circuit breaker tripped',
        stopRun: true,
        endReason: 'circuit_breaker_tripped',
      }),
    });

    expect(outcome).toEqual({
      status: 'completed',
      endReason: 'circuit_breaker_tripped',
    });

    const t2 = await kit({
      log: [
        {
          kind: 'delegation_trigger',
          text: 'Circuit breaker summary',
          delegationId: 'del-1',
          chainId: 'chain-1',
          triggerKind: 'circuit_breaker_report',
        },
      ],
      tools: [writeTool],
      script: [[say('Breaker summary')]],
    });
    await runWithDelegation(t2, { disableTools: true });
    expect(t2.model.inputs[0].tools).toEqual([]);
  });

  it('offers, validates, evaluates, and executes host-provided extraTools without hitting ToolGateway', async () => {
    const t = await kit({
      log: [
        {
          kind: 'delegation_trigger',
          text: 'Report result',
          delegationId: 'del-1',
          chainId: 'chain-1',
          triggerKind: 'subagent_report',
        },
      ],
      tools: [],
      script: [
        [callTool('c-extra', 'redispatch_delegation_step', { stepId: 's1' })],
        [say('Redispatched step s1.')],
      ],
    });

    const extraExecute = jest.fn(async () => ({
      status: 'ok' as const,
      output: { redispatched: true },
    }));
    const extraValidate = jest.fn(input =>
      typeof input.stepId === 'string' && input.stepId.length > 0
        ? { valid: true as const }
        : { valid: false as const, message: 'stepId required' },
    );
    const evaluateToolCall = jest.fn(async ({ call, tool: desc }) => {
      expect(call.toolId).toBe('redispatch_delegation_step');
      expect(desc?.id).toBe('redispatch_delegation_step');
      return { action: 'execute' as const, writeToolStarted: true };
    });

    const outcome = await runWithDelegation(t, {
      extraTools: [
        {
          descriptor: tool({
            id: 'redispatch_delegation_step',
            readOnly: false,
          }),
          validate: extraValidate,
          execute: extraExecute,
        },
      ],
      evaluateToolCall,
    });

    expect(outcome).toEqual({ status: 'completed' });
    expect(
      t.model.inputs[0].tools.some(d => d.id === 'redispatch_delegation_step'),
    ).toBe(true);
    expect(extraValidate).toHaveBeenCalledWith({ stepId: 's1' });
    expect(evaluateToolCall).toHaveBeenCalledTimes(1);
    expect(extraExecute).toHaveBeenCalledTimes(1);
    expect(t.tools.executed).toEqual([]);
  });
});
