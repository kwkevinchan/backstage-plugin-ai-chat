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
  JsonObject,
  Limits,
  PolicySettings,
  PromptOverrides,
  RunUsage,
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
 * Progressive tool loading configuration for a run. Tools outside the
 * always-loaded set appear in a compact directory in the system prefix and
 * enter native `tools` on demand via `load_skill` or `load_tools`.
 *
 * @public
 */
export type ToolLoadingOptions = {
  /** Returns `true` when `toolId` should always be sent natively. */
  isAlwaysLoaded(toolId: string): boolean;
  /** Matches a `Skill.tools` pattern against an offered tool id. */
  matchToolPattern(pattern: string, toolId: string): boolean;
  /** Optional operator hints keyed by source prefix or full tool id. */
  hints?: Readonly<Record<string, string>>;
  /**
   * Maximum number of dynamically revealed tools kept in native `tools` at
   * once. Defaults to 40.
   */
  maxLoadedTools?: number;
  /**
   * Maximum character length for `load_tools` output and `load_skill`
   * overflow lists. Defaults to 8000 (also capped by 10% of `tokenBudget`).
   */
  maxLoadToolsOutputChars?: number;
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
  /**
   * Optional progressive tool loading configuration. When omitted, all
   * offered tools are sent natively in every step.
   */
  toolLoading?: ToolLoadingOptions;
  /**
   * What this portal has, for the built-in `describe_portal` tool. The tool is
   * offered only when this is set, and it is called only when the model calls
   * the tool: nothing of it goes into the system prompt or a message.
   */
  describePortal?: () => JsonObject;
};
