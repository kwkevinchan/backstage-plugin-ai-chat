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
  AgentDefinition,
  Item,
  ItemLog,
  ModelClient,
  ModelInput,
  ReasoningEffort,
  RunOutcome,
} from '@kwkevinchan/ai-chat-harness';
import type { Run, Session } from '../../domain';
import { ModelCatalog } from '../models/ModelCatalog';
import type { Logger, RunRepository, SessionRepository } from '../ports';
import { FakeClock } from '@kwkevinchan/ai-chat-harness/testing';
import type { TitleCallRecord } from '../RunTelemetry';
import { TITLE_PROMPT_MARK, NameSession } from './NameSession';

const session: Session = {
  id: 's1',
  ownerRef: 'user:default/jane',
  agentId: 'default',
  enabledToolsets: [],
  pinned: false,
  autoApproveTasks: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const run: Run = {
  id: 'r1',
  sessionId: 's1',
  status: 'completed',
  usage: { stepsUsed: 1, toolCallsUsed: 0, elapsedSeconds: 1 },
  cancelRequested: false,
  startedAt: '2026-01-01T00:00:00.000Z',
};

const normal: RunOutcome = { status: 'completed' };

const log: Item[] = [
  {
    kind: 'user_message',
    text: 'Why is the build red?',
    sessionId: 's1',
    seq: 1,
    runId: 'r1',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    kind: 'agent_message',
    text: 'The tests failed.',
    sessionId: 's1',
    seq: 2,
    runId: 'r1',
    createdAt: '2026-01-01T00:00:01.000Z',
  },
];

function setup(
  over: {
    title?: string;
    sessionModelId?: string;
    earlier?: boolean;
    reply?: string | Error | 'hang' | 'fail-late';
    timeoutMs?: number;
    systemPrompt?: string;
    reasoningEffort?: ReasoningEffort;
    /** The model supports reasoning effort. */
    reasoning?: boolean;
    onStream?: () => void | Promise<void>;
    /** Tokens the model reports after its text. */
    usage?: {
      inputTokens: number;
      outputTokens: number;
      cachedInputTokens?: number;
      cacheWriteTokens?: number;
    };
    /** Seconds the fake clock moves while the model answers. */
    takes?: number;
    agent?: Partial<AgentDefinition>;
    titleModel?: string;
    externalRuntime?: 'truncate' | 'llm';
    extraModels?: Record<string, string>;
    items?: Item[];
  } = {},
) {
  const clock = new FakeClock();
  const titleCalls: TitleCallRecord[] = [];
  let stored = over.title;
  const sessions = {
    get: jest.fn(async () => ({
      ...session,
      ...(over.sessionModelId !== undefined && {
        modelId: over.sessionModelId,
      }),
      ...(stored !== undefined && { title: stored }),
    })),
    setTitleIfAbsent: jest.fn(async (_id: string, title: string) => {
      if (stored !== undefined) return false;
      stored = title;
      return true;
    }),
  } as unknown as Pick<SessionRepository, 'get' | 'setTitleIfAbsent'> & {
    setTitleIfAbsent: jest.Mock;
  };
  const runs = {
    hasOtherNormalEnd: jest.fn(async () => over.earlier ?? false),
  } as unknown as Pick<RunRepository, 'hasOtherNormalEnd'>;
  const items = {
    read: jest.fn(async () => over.items ?? log),
  } as unknown as Pick<ItemLog, 'read'>;
  const inputs: ModelInput[] = [];
  const calledModels: string[] = [];
  const signals: AbortSignal[] = [];
  const efforts: (ReasoningEffort | undefined)[] = [];
  const makeClient = (id: string, replyOverride?: string): ModelClient => ({
    capabilities: {
      parallelToolCalls: false,
      images: false,
      ...(over.reasoning && { reasoning: true }),
    },
    async *stream(input, opts) {
      calledModels.push(id);
      inputs.push(input);
      signals.push(opts.signal);
      efforts.push(opts.reasoningEffort);
      if (over.onStream) await over.onStream();
      if (over.reply === 'fail-late') {
        // A model that does not look at the signal and fails after the race.
        await new Promise(resolve => setTimeout(resolve, 60));
        throw new Error('late failure');
      }
      if (over.reply === 'hang') {
        await new Promise((_resolve, reject) => {
          if (opts.signal.aborted) {
            reject(new Error('aborted'));
            return;
          }
          opts.signal.addEventListener('abort', () =>
            reject(new Error('aborted')),
          );
        });
        return;
      }
      if (over.takes) clock.advance(over.takes);
      if (over.reply instanceof Error) throw over.reply;
      yield {
        type: 'text',
        text: replyOverride ?? over.reply ?? '"Build is red"',
      };
      if (over.usage) yield { type: 'usage', ...over.usage };
    },
  });
  const clients = new Map<string, ModelClient>([
    ['default', makeClient('default')],
  ]);
  for (const [id, replyText] of Object.entries(over.extraModels ?? {})) {
    clients.set(id, makeClient(id, replyText));
  }
  const models = new ModelCatalog(clients);
  const logger: Logger = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
  const name = new NameSession({
    sessions,
    runs,
    items,
    agents: {
      agent: async agentId => ({
        id: agentId,
        systemPrompt: '',
        ...over.agent,
      }),
    },
    models,
    logger,
    ...(over.timeoutMs !== undefined && { timeoutMs: over.timeoutMs }),
    ...(over.systemPrompt !== undefined && { systemPrompt: over.systemPrompt }),
    ...(over.reasoningEffort && { reasoningEffort: over.reasoningEffort }),
    ...(over.titleModel !== undefined && { model: over.titleModel }),
    ...(over.externalRuntime !== undefined && {
      externalRuntime: over.externalRuntime,
    }),
    clock,
    telemetry: { titleCall: record => void titleCalls.push(record) },
  });
  return {
    name,
    titleCalls,
    calledModels,
    sessions,
    inputs,
    logger,
    signals,
    efforts,
    title: () => stored,
    setTitle: (title: string) => {
      stored = title;
    },
  };
}

describe('NameSession', () => {
  it.each([
    ['the time is up', { timeoutMs: 20 }],
    ['the run is aborted', { timeoutMs: 5000 }],
  ])(
    'does not leave an unhandled rejection when the model fails after %s',
    async (_name, over) => {
      const unhandled = jest.fn();
      process.on('unhandledRejection', unhandled);
      try {
        const t = setup({ reply: 'fail-late', ...over });
        const controller = new AbortController();
        const done = t.name.execute({
          run,
          outcome: normal,
          signal: controller.signal,
        });
        if (over.timeoutMs === 5000) {
          setTimeout(() => controller.abort(), 10);
        }
        await done;
        // The model fails 60 ms in, after the call of the use case returned.
        await new Promise(resolve => setTimeout(resolve, 120));
        expect(unhandled).not.toHaveBeenCalled();
        expect(t.sessions.setTitleIfAbsent).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    },
  );

  it('writes a title from the model after the first normal end', async () => {
    const t = setup();
    await t.name.execute({ run, outcome: normal });
    expect(t.title()).toBe('Build is red');
    expect(t.sessions.setTitleIfAbsent).toHaveBeenCalledWith(
      's1',
      'Build is red',
    );
    expect(t.inputs[0].system.startsWith(TITLE_PROMPT_MARK)).toBe(true);
    expect(t.inputs[0].tools).toEqual([]);
    expect(t.inputs[0].messages).toEqual([
      {
        role: 'user',
        content: 'User: Why is the build red?\n\nAssistant: The tests failed.',
      },
    ]);
  });

  it.each([
    ['set, for a model that supports it', { reasoning: true }, 'low'],
    ['set, for a model that does not', {}, undefined],
  ])('sends the reasoning effort: %s', async (_name, over, sent) => {
    const t = setup({ reasoningEffort: 'low', ...over });
    await t.name.execute({ run, outcome: normal });
    expect(t.efforts).toEqual([sent]);
  });

  it('sends no reasoning effort when none is set', async () => {
    const t = setup({ reasoning: true });
    await t.name.execute({ run, outcome: normal });
    expect(t.efforts).toEqual([undefined]);
  });

  it('does not call the model when the session already has a title', async () => {
    const t = setup({ title: 'Mine' });
    await t.name.execute({ run, outcome: normal });
    expect(t.inputs).toEqual([]);
    expect(t.sessions.setTitleIfAbsent).not.toHaveBeenCalled();
    expect(t.title()).toBe('Mine');
  });

  it('does not call the model when an earlier run already ended normally', async () => {
    const t = setup({ earlier: true });
    await t.name.execute({ run, outcome: normal });
    expect(t.inputs).toEqual([]);
    expect(t.title()).toBeUndefined();
  });

  it('does not call the model when the run did not end normally', async () => {
    const t = setup();
    await t.name.execute({
      run,
      outcome: { status: 'completed', endReason: 'max_steps' },
    });
    await t.name.execute({ run, outcome: { status: 'failed', message: 'x' } });
    expect(t.inputs).toEqual([]);
    expect(t.title()).toBeUndefined();
  });

  it('leaves the title unset when the model fails, and does not throw', async () => {
    const t = setup({ reply: new Error('model down') });
    await expect(t.name.execute({ run, outcome: normal })).resolves.toBe(
      undefined,
    );
    expect(t.title()).toBeUndefined();
    expect(t.sessions.setTitleIfAbsent).not.toHaveBeenCalled();
    // The name of the error, not its text: the model server may repeat
    // what the conversation said.
    expect(t.logger.warn).toHaveBeenCalledWith(
      'Could not name the session',
      expect.objectContaining({ errorName: 'Error' }),
    );
    expect(
      JSON.stringify((t.logger.warn as jest.Mock).mock.calls),
    ).not.toContain('model down');
  });

  it('leaves the title unset when the answer is empty', async () => {
    const t = setup({ reply: '   \n  ' });
    await t.name.execute({ run, outcome: normal });
    expect(t.title()).toBeUndefined();
    expect(t.sessions.setTitleIfAbsent).not.toHaveBeenCalled();
  });

  it('gives up when the model does not answer in time, and does not throw', async () => {
    const t = setup({ reply: 'hang', timeoutMs: 20 });
    await expect(t.name.execute({ run, outcome: normal })).resolves.toBe(
      undefined,
    );
    expect(t.title()).toBeUndefined();
    expect(t.signals[0]?.aborted).toBe(true);
    expect(t.logger.warn).toHaveBeenCalledWith(
      'Could not name the session',
      expect.objectContaining({ error: 'timed out' }),
    );
  });

  it('does not replace a title that was set while the model was answering', async () => {
    const over: { onStream?: () => void } = {};
    const t = setup(over);
    over.onStream = () => t.setTitle('Mine');
    await t.name.execute({ run, outcome: normal });
    expect(t.sessions.setTitleIfAbsent).toHaveBeenCalledWith(
      's1',
      'Build is red',
    );
    expect(t.title()).toBe('Mine');
  });

  it('measures the call of the model, with the reported tokens (O-01)', async () => {
    const t = setup({
      usage: { inputTokens: 90, outputTokens: 4 },
      takes: 0.4,
    });
    await t.name.execute({ run, outcome: normal });
    expect(t.titleCalls).toEqual([
      {
        sessionId: 's1',
        runId: run.id,
        agentId: 'default',
        modelId: 'default',
        durationMs: 400,
        outcome: 'ok',
        inputTokens: 90,
        outputTokens: 4,
      },
    ]);
  });

  it('passes the cache tokens on to the measurement', async () => {
    const t = setup({
      usage: {
        inputTokens: 90,
        outputTokens: 4,
        cachedInputTokens: 60,
        cacheWriteTokens: 0,
      },
    });
    await t.name.execute({ run, outcome: normal });
    expect(t.titleCalls[0]).toMatchObject({
      cachedInputTokens: 60,
      cacheWriteTokens: 0,
    });
  });

  it('measures a failed call with its status, an empty answer and a timeout (O-01)', async () => {
    const failed = setup({
      reply: Object.assign(new Error('down'), { status: 500 }),
    });
    await failed.name.execute({ run, outcome: normal });
    expect(failed.titleCalls[0]).toMatchObject({
      outcome: 'failed',
      errorStatus: 500,
    });

    const empty = setup({ reply: '   ' });
    await empty.name.execute({ run, outcome: normal });
    expect(empty.titleCalls[0].outcome).toBe('empty');

    const slow = setup({ reply: 'hang', timeoutMs: 10 });
    await slow.name.execute({ run, outcome: normal });
    expect(slow.titleCalls[0].outcome).toBe('timeout');
  });

  it('replaces the built-in title prompt when systemPrompt is provided and still trims/unquotes the first line', async () => {
    const custom = setup({
      systemPrompt: 'Custom title instructions only.',
      reply: '"Custom title"\nSecond line ignored',
    });
    await custom.name.execute({ run, outcome: normal });
    expect(custom.inputs).toHaveLength(1);
    expect(custom.inputs[0].system).toBe('Custom title instructions only.');
    expect(custom.title()).toBe('Custom title');
  });

  it('truncates first user message for external runtime agents by default without calling any ModelClient', async () => {
    const longPrompt = `"Check deployment status\nacross ${'eu-west-1 '.repeat(
      12,
    )}clusters"`;
    const t = setup({
      agent: { runtime: 'a2a' },
      items: [
        {
          kind: 'user_message',
          text: longPrompt,
          sessionId: 's1',
          seq: 1,
          runId: 'r1',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        {
          kind: 'agent_message',
          text: 'External reply.',
          sessionId: 's1',
          seq: 2,
          runId: 'r1',
          createdAt: '2026-01-01T00:00:01.000Z',
        },
      ],
    });
    await t.name.execute({ run, outcome: normal });
    expect(t.calledModels).toEqual([]);
    expect(t.titleCalls).toEqual([]);
    expect(t.title()).toBeDefined();
    expect(t.title()!.length).toBeLessThanOrEqual(80);
    expect(t.title()!.startsWith('Check deployment status across ')).toBe(true);
    expect(t.title()).not.toContain('\n');

    const emptyUser = setup({
      agent: { runtime: 'a2a' },
      items: [
        {
          kind: 'user_message',
          text: '   \n  ',
          sessionId: 's1',
          seq: 1,
          runId: 'r1',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });
    await emptyUser.name.execute({ run, outcome: normal });
    expect(emptyUser.calledModels).toEqual([]);
    expect(emptyUser.title()).toBeUndefined();
  });

  it('calls aiChat.title.model or default for external runtime agents when externalRuntime is llm', async () => {
    const withDefault = setup({
      agent: { runtime: 'a2a' },
      externalRuntime: 'llm',
    });
    await withDefault.name.execute({ run, outcome: normal });
    expect(withDefault.calledModels).toEqual(['default']);
    expect(withDefault.titleCalls[0].modelId).toBe('default');
    expect(withDefault.title()).toBe('Build is red');

    const withDedicated = setup({
      agent: { runtime: 'a2a' },
      externalRuntime: 'llm',
      titleModel: 'fast',
      extraModels: { fast: 'Fast External Title' },
    });
    await withDedicated.name.execute({ run, outcome: normal });
    expect(withDedicated.calledModels).toEqual(['fast']);
    expect(withDedicated.titleCalls[0].modelId).toBe('fast');
    expect(withDedicated.title()).toBe('Fast External Title');
  });

  it('uses aiChat.title.model for built-in agents when set and rejects unknown title model at construction', async () => {
    const dedicated = setup({
      titleModel: 'fast',
      extraModels: { fast: 'Fast Title', pro: 'Pro Title' },
      sessionModelId: 'pro',
    });
    await dedicated.name.execute({
      run: { ...run, modelId: 'pro' },
      outcome: normal,
    });
    expect(dedicated.calledModels).toEqual(['fast']);
    expect(dedicated.titleCalls[0].modelId).toBe('fast');
    expect(dedicated.title()).toBe('Fast Title');

    expect(() => setup({ titleModel: 'nonexistent' })).toThrow(
      'aiChat.title.model: unknown model nonexistent',
    );
  });

  it('follows run.modelId, session.modelId, and allowedModels default with accurate telemetry modelId and graceful fallback', async () => {
    // 1. User switched model on this run.
    const switched = setup({
      extraModels: { pro: 'Pro Run Title' },
    });
    await switched.name.execute({
      run: { ...run, modelId: 'pro' },
      outcome: normal,
    });
    expect(switched.calledModels).toEqual(['pro']);
    expect(switched.titleCalls[0].modelId).toBe('pro');
    expect(switched.title()).toBe('Pro Run Title');

    // 2. Agent defines allowedModels without agent.model (first allowed model wins).
    const allowedOnly = setup({
      agent: { allowedModels: ['fast', 'pro'] },
      extraModels: { fast: 'Allowed Fast Title', pro: 'Pro Title' },
    });
    await allowedOnly.name.execute({ run, outcome: normal });
    expect(allowedOnly.calledModels).toEqual(['fast']);
    expect(allowedOnly.titleCalls[0].modelId).toBe('fast');
    expect(allowedOnly.title()).toBe('Allowed Fast Title');

    // 3. Run model was removed from config after execution -> falls back gracefully to agent default.
    const removedModel = setup({
      agent: { model: 'fast' },
      extraModels: { fast: 'Fallback Fast Title' },
    });
    await removedModel.name.execute({
      run: { ...run, modelId: 'removed-model' },
      outcome: normal,
    });
    expect(removedModel.calledModels).toEqual(['fast']);
    expect(removedModel.titleCalls[0].modelId).toBe('fast');
    expect(removedModel.title()).toBe('Fallback Fast Title');
  });
});
