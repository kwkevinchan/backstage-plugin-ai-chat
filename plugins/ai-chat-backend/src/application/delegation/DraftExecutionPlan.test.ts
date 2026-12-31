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
  ModelClient,
  ModelInput,
  ModelStreamOptions,
} from '@kwkevinchan/ai-chat-harness';
import type { ExecutionPlanDraftInput } from '../../domain/delegation';
import {
  DelegationDraftEmptySteps,
  DelegationDraftFormatInvalid,
  DelegationDraftTimeout,
} from '../../domain/errors';
import {
  buildDraftModelInput,
  DraftExecutionPlan,
  parseRawExecutionPlanDraft,
  type DraftExecutionPlanOptions,
} from './DraftExecutionPlan';

const budget = {
  maxTotalTokens: 50_000,
  maxToolCalls: 20,
  maxSteps: 5,
  maxWallClockSeconds: 3600,
};
const input: ExecutionPlanDraftInput = {
  userTurnText: 'Check the service',
  upperBound: {
    allowedTools: ['*'],
    directWriteTools: [],
    maxPlanTtlSeconds: 7200,
    budget,
  },
  availableTools: [{ id: 'catalog:get-entity', readOnly: true }],
  maxStepsPerChain: 5,
  defaultPlanTtlSeconds: 3600,
};
const plan = JSON.stringify({
  goal: 'Check the service',
  steps: [{ title: 'Look', dod: 'Looked' }],
  allowedTools: ['catalog:get-entity'],
});

async function draft(
  options: DraftExecutionPlanOptions | undefined,
  over: { reasoning?: boolean; hang?: boolean } = {},
) {
  const calls: { input: ModelInput; opts: ModelStreamOptions }[] = [];
  const model: ModelClient = {
    capabilities: {
      parallelToolCalls: false,
      images: false,
      ...(over.reasoning && { reasoning: true }),
    },
    async *stream(modelInput, opts) {
      calls.push({ input: modelInput, opts });
      if (over.hang) {
        await new Promise<void>(resolve => {
          opts.signal.addEventListener('abort', () => resolve());
        });
      }
      yield { type: 'text', text: plan };
    },
  };
  const result = new DraftExecutionPlan(options).execute({
    input,
    model,
    sessionId: 's1',
    delegationDeny: [],
    policyDeniedToolIds: new Set(),
  });
  return { result: await result, calls };
}

describe('DraftExecutionPlan', () => {
  it('uses the built-in prompt and sends no effort when nothing is set', async () => {
    const { result, calls } = await draft(undefined, { reasoning: true });
    expect(result.goal).toBe('Check the service');
    expect(calls[0].input.system).toMatch(
      /^You draft a minimal JSON execution plan/,
    );
    expect(Object.keys(calls[0].opts).sort()).toEqual(['sessionId', 'signal']);
  });

  it('gives a plan the whole upper bound when the model leaves the budget out', async () => {
    const { result, calls } = await draft(undefined);
    // A model copies the numbers of an example, so the example has none.
    expect(calls[0].input.system).not.toContain('"maxTotalTokens":');
    expect(result.budget).toEqual(budget);
  });

  it('asks for a role, and shows the read-only one in the example', async () => {
    const { calls } = await draft(undefined);
    const { system } = calls[0].input;
    expect(system).toContain('Give every agent step a role');
    expect(system).toContain('"kind":"agent","role":"researcher"');
  });

  it('asks for publishPr to deliver a PR or MR, and not for git commands in the instructions', async () => {
    const { calls } = await draft(undefined);
    const { system } = calls[0].input;
    expect(system).toContain('pull request or merge request (PR/MR)');
    expect(system).toContain('set "publishPr": true, "repo" and "baseBranch"');
    expect(system).toContain(
      'Never write into "instructions" that a step runs git commit, git push',
    );
  });

  it('says when to use a workflow or publishPr for a PR or MR', async () => {
    const { calls } = await draft(undefined);
    const { system } = calls[0].input;
    expect(system).toContain('prefer a step of kind "workflow"');
    expect(system).toContain('When no listed workflow fits');
    expect(system).toContain('set "publishPr" on at most one step');
    expect(system).toContain('do not reuse a "workspaceId"');
  });

  it('asks for the repository and the branch on an agent step', async () => {
    const { calls } = await draft(undefined);
    const lines = calls[0].input.system.split('\n');
    const example = JSON.parse(lines[lines.length - 1]);
    expect(example.steps[0]).toHaveProperty('repo');
    expect(example.steps[0]).toHaveProperty('baseBranch');
    expect(lines).toContainEqual(
      expect.stringContaining(
        'When a step of kind "agent" reads or changes a repository, you must set "repo" and "baseBranch" on that step object',
      ),
    );
  });

  it('uses the prompt and the effort of the administrator', async () => {
    const { calls } = await draft(
      { systemPrompt: 'Draft it my way.', reasoningEffort: 'low' },
      { reasoning: true },
    );
    expect(calls[0].input.system).toBe('Draft it my way.');
    expect(calls[0].opts.reasoningEffort).toBe('low');
  });

  it('sends no effort to a model that does not support it', async () => {
    const { calls } = await draft({ reasoningEffort: 'low' });
    expect(calls[0].opts).not.toHaveProperty('reasoningEffort');
  });

  it('gives up after the time that is set', async () => {
    await expect(draft({ timeoutMs: 20 }, { hang: true })).rejects.toThrow(
      'Execution plan drafting timed out',
    );
  });

  it('uses one time limit for the draft and its correction', async () => {
    const signals: AbortSignal[] = [];
    const wait = async (signal: AbortSignal, ms: number) => {
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, ms);
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    };
    const model: ModelClient = {
      capabilities: { parallelToolCalls: false, images: false },
      async *stream(_input, { signal }) {
        signals.push(signal);
        await wait(signal, 300);
        yield {
          type: 'text',
          text: JSON.stringify({
            goal: 'Change it',
            steps: [
              {
                title: 'Change',
                dod: 'Changed',
                kind: 'workflow',
                entityRef: 'temporalworkflow:default/x',
              },
            ],
          }),
        };
      },
    };
    // Each call alone fits in the limit; both together do not.
    await expect(
      new DraftExecutionPlan({ timeoutMs: 450 }).execute({
        input,
        model,
        sessionId: 's1',
        delegationDeny: [],
        policyDeniedToolIds: new Set(),
        inputSchemaOf: async () => ({ type: 'object', required: ['repo'] }),
      }),
    ).rejects.toThrow('Execution plan drafting timed out');
    expect(signals).toHaveLength(2);
  });

  it('does not check an input against a schema that cannot be used', async () => {
    const warn = jest.fn();
    const model: ModelClient = {
      capabilities: { parallelToolCalls: false, images: false },
      async *stream() {
        yield {
          type: 'text',
          text: JSON.stringify({
            goal: 'Change it',
            steps: [
              {
                title: 'Change',
                dod: 'Changed',
                kind: 'workflow',
                entityRef: 'temporalworkflow:default/x',
              },
            ],
          }),
        };
      },
    };
    const result = await new DraftExecutionPlan({
      logger: { info() {}, warn, error() {} },
    }).execute({
      input,
      model,
      sessionId: 's1',
      delegationDeny: [],
      policyDeniedToolIds: new Set(),
      inputSchemaOf: async () => ({ type: 'no-such-type' }),
    });
    expect(result.steps).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('temporalworkflow:default/x was not checked'),
    );
  });

  it('throws dedicated error classes for timeout, invalid format, and empty steps', async () => {
    const badJsonModel: ModelClient = {
      capabilities: { parallelToolCalls: false, images: false },
      async *stream() {
        yield { type: 'text', text: 'not json at all' };
      },
    };
    await expect(
      new DraftExecutionPlan().execute({
        input,
        model: badJsonModel,
        sessionId: 's1',
        delegationDeny: [],
        policyDeniedToolIds: new Set(),
      }),
    ).rejects.toBeInstanceOf(DelegationDraftFormatInvalid);

    const emptyStepsModel: ModelClient = {
      capabilities: { parallelToolCalls: false, images: false },
      async *stream() {
        yield {
          type: 'text',
          text: JSON.stringify({
            goal: 'Do something',
            steps: [{ title: '', dod: '' }],
          }),
        };
      },
    };
    await expect(
      new DraftExecutionPlan().execute({
        input,
        model: emptyStepsModel,
        sessionId: 's1',
        delegationDeny: [],
        policyDeniedToolIds: new Set(),
      }),
    ).rejects.toBeInstanceOf(DelegationDraftEmptySteps);

    const slowModel: ModelClient = {
      capabilities: { parallelToolCalls: false, images: false },
      async *stream(_modelInput, { signal }) {
        await new Promise<void>(resolve => {
          const timer = setTimeout(resolve, 500);
          signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            resolve();
          });
        });
        yield { type: 'text', text: '{}' };
      },
    };
    await expect(
      new DraftExecutionPlan({ timeoutMs: 25 }).execute({
        input,
        model: slowModel,
        sessionId: 's1',
        delegationDeny: [],
        policyDeniedToolIds: new Set(),
      }),
    ).rejects.toBeInstanceOf(DelegationDraftTimeout);
  });
});

describe('workspaces in a draft', () => {
  const workspaceId = `ws-${'0'.repeat(32)}`;
  const answer = (value: string) =>
    JSON.stringify({ goal: 'g', workspaceId: value, steps: [] });

  it.each(['default', 'optional-id', 'ws-123', `ws-${'A'.repeat(32)}`])(
    'leaves out the made up workspaceId %s',
    value => {
      expect(parseRawExecutionPlanDraft(answer(value))).not.toHaveProperty(
        'workspaceId',
      );
    },
  );

  it('keeps a workspaceId with the format of the runtime', () => {
    expect(parseRawExecutionPlanDraft(answer(workspaceId)).workspaceId).toBe(
      workspaceId,
    );
  });

  it('gives the model the workspaces of the user, a goal only with the conversation', () => {
    const payload = (over: Partial<ExecutionPlanDraftInput>) =>
      JSON.parse(
        String(buildDraftModelInput({ ...input, ...over }).messages[0].content),
      );
    expect(payload({})).not.toHaveProperty('availableWorkspaces');
    expect(payload({ availableWorkspaces: [] })).not.toHaveProperty(
      'availableWorkspaces',
    );
    const long = 'x'.repeat(500);
    const availableWorkspaces = [
      {
        workspaceId,
        goal: long,
        repo: long,
        baseBranch: 'main',
        status: 'completed' as const,
        inCurrentSession: true,
        updatedAt: '2026-06-01T12:00:00.000Z',
      },
    ];
    const isolated = {
      workspaceId,
      repo: 'x'.repeat(200),
      baseBranch: 'main',
      inCurrentSession: true,
      updatedAt: '2026-06-01T12:00:00.000Z',
    };
    expect(payload({ availableWorkspaces }).availableWorkspaces).toEqual([
      isolated,
    ]);
    const conversation = {
      messages: [{ from: 'user' as const, text: 'Hello' }],
      truncated: false,
    };
    expect(
      payload({ availableWorkspaces, conversation }).availableWorkspaces,
    ).toEqual([{ ...isolated, goal: 'x'.repeat(200), status: 'completed' }]);
  });
});
