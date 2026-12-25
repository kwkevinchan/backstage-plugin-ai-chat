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

// The kit of the tests of the loop: the fakes wired together, with a session
// that holds a lease. It is not exported from the package.

import {
  AdvanceRun,
  emptyExtensions,
  planContextProvider,
  type AdvanceRunRequest,
  type Extensions,
  type HarnessEvent,
  type ItemDraft,
  type ModelCallRecord,
  type ModelInputLog,
  type RunFence,
  type RunObserver,
  type RunOutcome,
  type StepModelInput,
  type ToolCallRecord,
  type ToolLoadingOptions,
} from '../application';
import type {
  AgentDefinition,
  ContextBudget,
  Item,
  ItemBody,
  Limits,
  PolicySettings,
  PromptOverrides,
  RunUsage,
} from '../domain';
import { FakeClock, FakeRunControl, SequentialIdGenerator } from './fakes';
import { FakeToolGateway, type FakeTool } from './FakeToolGateway';
import { InMemoryItemLog } from './InMemoryItemLog';
import { ScriptedModel, type ScriptedStep } from './ScriptedModel';

export const sessionId = 'session-1';
export const fence: RunFence = { runId: 'run-1', leaseOwner: 'backend-a' };

export const defaultLimits: Limits = {
  maxSteps: 10,
  maxToolCallsPerRun: 30,
  runTimeoutSeconds: 300,
  maxToolCallsPerStep: 8,
  readConcurrency: 4,
  toolTimeoutSeconds: 60,
};

/** An observer that keeps every record, in order. */
export class RecordingObserver implements RunObserver {
  readonly modelCalls: ModelCallRecord[] = [];
  readonly toolCalls: ToolCallRecord[] = [];

  modelCall(record: ModelCallRecord): void {
    this.modelCalls.push(structuredClone(record));
  }

  toolCall(record: ToolCallRecord): void {
    this.toolCalls.push(structuredClone(record));
  }
}

/** A log of model inputs that keeps every record, in order. */
export class RecordingModelInputs implements ModelInputLog {
  readonly records: { sessionId: string; input: StepModelInput }[] = [];

  async record(session: string, input: StepModelInput): Promise<void> {
    this.records.push({ sessionId: session, input: structuredClone(input) });
  }
}

export async function kit(options: {
  script: ScriptedStep[];
  tools?: FakeTool[];
  limits?: Partial<Limits>;
  policy?: PolicySettings;
  budget?: ContextBudget;
  /** What the scripted model can do, besides the defaults of `ScriptedModel`. */
  capabilities?: ConstructorParameters<typeof ScriptedModel>[1];
  /** The log before the run: the first item is normally a user message. */
  log?: ItemBody[];
  /**
   * Registrations the loop receives. Without `contextProviders`, the kit
   * gives the built-in `plan` provider, as the host does.
   */
  extensions?: Extensions;
  agent?: AgentDefinition;
  /** The entity the session is bound to. */
  sessionEntityRef?: string;
  /** The principal and the page of the request; `{ user: 'user:a' }` and none by default. */
  principal?: unknown;
  page?: { path: string; entityRef?: string };
  /**
   * Receives the measurements of the loop; a `RecordingObserver` by default,
   * none when it is given as `undefined`.
   */
  observer?: RunObserver;
  /** The `modelId` of the request. */
  modelId?: string;
  /** Keeps the model inputs; a `RecordingModelInputs` by default. */
  modelInputs?: ModelInputLog;
  /** Optional overrides for built-in prompts and notices. */
  prompts?: PromptOverrides;
  /** Optional progressive tool loading configuration. */
  toolLoading?: ToolLoadingOptions;
}) {
  const clock = new FakeClock();
  const items = new InMemoryItemLog({ clock });
  items.grantLease(sessionId, fence);
  const model = new ScriptedModel(options.script, options.capabilities);
  const tools = new FakeToolGateway(options.tools ?? []);
  const run = new FakeRunControl();
  const ids = new SequentialIdGenerator('call');
  const controller = new AbortController();
  const limits = { ...defaultLimits, ...options.limits };
  const recorded = new RecordingObserver();
  const inputs = new RecordingModelInputs();
  const loop = new AdvanceRun({
    modelInputs: options.modelInputs ?? inputs,
    // A test that sets `observer` to undefined runs the loop without one.
    observer: 'observer' in options ? options.observer : recorded,
    items,
    tools,
    run,
    clock,
    ids,
    ...(options.prompts !== undefined && { prompts: options.prompts }),
    // The host lists the built-in `plan` provider; the kit does the same
    // unless a test gives its own providers.
    extensions: {
      ...(options.extensions ?? emptyExtensions()),
      contextProviders: options.extensions?.contextProviders ?? [
        planContextProvider(items),
      ],
    },
  });

  const append = (...bodies: ItemBody[]): Promise<Item[]> =>
    items.append(sessionId, bodies as ItemDraft[], fence);

  const lastUsage = (): RunUsage =>
    run.usage[run.usage.length - 1] ?? {
      stepsUsed: 0,
      toolCallsUsed: 0,
      elapsedSeconds: 0,
    };

  const request = (
    usage: RunUsage = lastUsage(),
    runFence: RunFence = fence,
  ): AdvanceRunRequest => ({
    agent: options.agent ?? {
      id: 'default',
      systemPrompt: 'You are a helpful agent.',
    },
    model,
    ...(options.modelId !== undefined && { modelId: options.modelId }),
    limits,
    budget: options.budget ?? { tokenBudget: 24000, keepRecentSteps: 6 },
    policy: options.policy ?? {},
    fence: runFence,
    ctx: {
      sessionId,
      runId: runFence.runId,
      principal: options.principal ?? { user: 'user:a' },
      ...(options.page !== undefined && { page: options.page }),
      ...(options.sessionEntityRef !== undefined && {
        sessionEntityRef: options.sessionEntityRef,
      }),
    },
    signal: controller.signal,
    usage,
    ...(options.toolLoading !== undefined && {
      toolLoading: options.toolLoading,
    }),
  });

  /** Runs the loop once, as the host does, and collects what it reports. */
  const execute = async (
    usage?: RunUsage,
    runFence?: RunFence,
  ): Promise<{ events: HarnessEvent[]; outcome: RunOutcome }> => {
    const events: HarnessEvent[] = [];
    const generator = loop.execute(request(usage, runFence));
    for (;;) {
      const next = await generator.next();
      if (next.done) return { events, outcome: next.value };
      events.push(next.value);
    }
  };

  await append(
    ...(options.log ?? [
      { kind: 'user_message', text: 'question' } as ItemBody,
    ]),
  );

  return {
    loop,
    items,
    model,
    tools,
    run,
    observed: recorded,
    modelInputs: inputs,
    clock,
    ids,
    controller,
    append,
    execute,
    request,
    lastUsage,
    read: () => items.read(sessionId),
    kinds: async () => (await items.read(sessionId)).map(item => item.kind),
  };
}
