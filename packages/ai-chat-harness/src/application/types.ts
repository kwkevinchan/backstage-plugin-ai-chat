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
  ContextBudget,
  Item,
  Limits,
  PolicySettings,
  PromptOverrides,
  RunUsage,
  ToolCallItem,
  ToolDeniedReason,
  ToolDescriptor,
} from '../domain';
import type { Extensions } from './ports/extensions';
import type { Clock } from './ports/Clock';
import type { IdGenerator } from './ports/IdGenerator';
import type { ItemLog, RunFence } from './ports/ItemLog';
import type { ModelClient, ReasoningEffort } from './ports/ModelClient';
import type { ModelInputLog } from './ports/ModelInputLog';
import type { RunControl } from './ports/RunControl';
import type { RunObserver } from './ports/RunObserver';
import type { CallContext, ToolGateway } from './ports/ToolGateway';

/**
 * Decision returned by a host evaluating a single tool call inside a delegated
 * run.
 *
 * @public
 */
export type DelegatedToolDecision =
  | {
      action: 'execute';
      /** When true, writes `tool_started` before executing even if `readOnly` is true. */
      writeToolStarted?: boolean;
      /** Optional callback invoked once the tool result is written. */
      afterExecute?: () => Promise<void> | void;
    }
  | {
      action: 'skip';
      status: 'ok' | 'denied' | 'error';
      message: string;
      deniedReason?: ToolDeniedReason;
      /** When true, stops the delegated run immediately without running remaining calls. */
      stopRun?: boolean;
      endReason?: import('../domain').StopReason;
    };

/**
 * A host-provided built-in tool offered only during a delegated run (such as
 * `redispatch_delegation_step` during a subagent report run).
 *
 * @public
 */
export type DelegatedExtraTool = {
  descriptor: ToolDescriptor;
  validate?(
    input: import('../domain').JsonObject,
  ): import('./ports/ToolGateway').ValidationResult;
  execute(
    call: ToolCallItem,
    opts: { signal: AbortSignal },
  ): Promise<import('./ports/ToolGateway').ToolOutput>;
};

/**
 * Optional hooks injected by the host when running a delegated child run or
 * report run. Normal user runs leave this unset.
 *
 * @public
 */
export type DelegatedRunHooks = {
  /** When true, offers no tools to the model (e.g. circuit-breaker stop report). */
  disableTools?: boolean;
  /** Host-only tools injected for this delegated run (bypassing external ToolGateway). */
  extraTools?: readonly DelegatedExtraTool[];
  /**
   * Called after every model call with token usage. `tokensDelta` is the sum
   * of `inputTokens` and `outputTokens`.
   */
  onUsage?(delta: {
    tokensDelta?: number;
    inputTokens?: number;
    outputTokens?: number;
  }): Promise<void> | void;
  /** Evaluates a tool call before execution instead of pausing for approval. */
  evaluateToolCall?(input: {
    call: ToolCallItem;
    tool: ToolDescriptor | undefined;
    remainingStepCalls: readonly ToolCallItem[];
    items: readonly Item[];
  }): Promise<DelegatedToolDecision>;
};

/** What `AdvanceRun` needs from outside. @public */
export type AdvanceRunDeps = {
  items: ItemLog;
  tools: ToolGateway;
  run: RunControl;
  clock: Clock;
  ids: IdGenerator;
  extensions: Extensions;
  /** Receives the measurements of the loop (O-01). Nothing is measured without it. */
  observer?: RunObserver;
  /** Keeps the record of each model input (D-34). Nothing is kept without it. */
  modelInputs?: ModelInputLog;
  /** Optional overrides for built-in prompts and untrusted-data notices. */
  prompts?: PromptOverrides;
};

/**
 * One call of the loop for one run.
 *
 * @public
 */
export type AdvanceRunRequest = {
  agent: AgentDefinition;
  /** The client of the model of the agent (X-09). */
  model: ModelClient;
  /** The id of that model; the loop only puts it in its measurements. */
  modelId?: string;
  /** Optional reasoning effort forwarded to conversation step model calls. */
  reasoningEffort?: ReasoningEffort;
  limits: Limits;
  budget: ContextBudget;
  /** The policy of the administrator; the loop decides every call with it. */
  policy: PolicySettings;
  fence: RunFence;
  ctx: CallContext;
  signal: AbortSignal;
  /**
   * What the run has used before this call: nothing for a new run, the stored
   * usage when an approval resumes it. The working time does not include the
   * time spent waiting for an approval; the host measures that part.
   */
  usage: RunUsage;
  /** Optional hooks for delegated child runs and report runs. */
  delegation?: DelegatedRunHooks;
};
