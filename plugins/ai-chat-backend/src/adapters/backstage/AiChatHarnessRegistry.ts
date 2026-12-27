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

import { InputError } from '@backstage/errors';
import type {
  AgentDefinition,
  ContextProvider,
  Extensions,
  HookName,
  Hooks,
  ModelClient,
  Skill,
  SkillProvider,
  ToolResult,
} from '@kwkevinchan/ai-chat-harness';
import {
  type AgentRuntime,
  type AiChatBackendExtensionPoint,
  type EmbeddingProviderFactory,
  type ModelProviderFactory,
  DEFAULT_AGENT_RUNTIME,
  DEFAULT_MODEL_PROVIDER,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { Logger } from '../../application/ports';
import { DEFAULT_EMBEDDING_PROVIDER } from '../../config/embeddings';
import type { ToolOutputRule } from '../../domain';
import { isBuiltInEmbeddingProvider } from '../model/builtInEmbeddingProviders';
import { isBuiltInModelProvider } from '../model/builtInProviders';
import { limitToolResult, toolOutputLimitsOf } from '../tools/toolGuard';
import { assertExtensionId } from '../extensionId';
import { readExtensionAgent } from './agentShape';
import { readExtensionContextProvider } from './contextProviderShape';
import { guardedSkillProvider } from '../skills/guardedSkillProvider';
import {
  readExtensionSkill,
  readExtensionSkillProvider,
} from '../skills/skillShape';
import {
  logged,
  loggedSkillProvider,
  loggedProvider,
} from './loggedExtensions';

const HOOK_NAMES: readonly HookName[] = [
  'beforeModelCall',
  'beforeToolCall',
  'afterToolCall',
  'onRunEnd',
];

function isHookName(value: unknown): value is HookName {
  return typeof value === 'string' && HOOK_NAMES.includes(value as HookName);
}

/**
 * What backend modules add through `aiChatHarnessExtensionPoint` (X-02).
 * The plugin registers this object before the modules run, then reads the
 * agents, hooks, skills, skill providers, model clients, model providers,
 * embedding providers, optional custom fetch, agent runtimes and context
 * providers when it builds the catalog and the host. A repeated registration
 * is refused and the first registration stays.
 */
export class AiChatHarnessRegistry implements AiChatBackendExtensionPoint {
  private readonly agentList: AgentDefinition[] = [];
  private readonly skillList: Skill[] = [];
  private readonly skillProviderList: SkillProvider[] = [];
  private readonly modelClientMap = new Map<string, ModelClient>();
  private readonly modelProviderMap = new Map<string, ModelProviderFactory>();
  private readonly embeddingProviderMap = new Map<
    string,
    EmbeddingProviderFactory
  >();
  private customModelFetch?: typeof fetch;
  private readonly agentRuntimeMap = new Map<string, AgentRuntime>();
  private readonly contextProviderList: ContextProvider[] = [];
  private readonly hookLists: {
    [K in HookName]: Hooks[K][];
  } = {
    beforeModelCall: [],
    beforeToolCall: [],
    afterToolCall: [],
    onRunEnd: [],
  };

  addAgent(agent: AgentDefinition): void {
    const checked = readExtensionAgent(agent);
    if (this.agentList.some(existing => existing.id === checked.id)) {
      throw new InputError(`agent ${checked.id} is already registered`);
    }
    this.agentList.push(checked);
  }

  addHook<K extends HookName>(name: K, hook: Hooks[K]): void {
    if (!isHookName(name)) {
      throw new InputError(`unknown hook: ${String(name)}`);
    }
    if (typeof hook !== 'function') {
      throw new InputError(`hook ${name} must be a function`);
    }
    this.hookLists[name].push(hook);
  }

  addSkill(skill: Skill): void {
    const checked = readExtensionSkill(skill);
    if (this.skillList.some(existing => existing.id === checked.id)) {
      throw new InputError(`skill ${checked.id} is already registered`);
    }
    this.skillList.push(checked);
  }

  addSkillProvider(provider: SkillProvider): void {
    const checked = readExtensionSkillProvider(provider);
    if (this.skillProviderList.some(existing => existing.id === checked.id)) {
      throw new InputError(
        `skill provider ${checked.id} is already registered`,
      );
    }
    this.skillProviderList.push(checked);
  }

  /**
   * Checks the id and the shape of the client: `stream` is a function, and
   * `capabilities` has booleans `parallelToolCalls` and `images`. Whether the
   * id is also a configured model is checked by the plugin at startup.
   */
  addModelClient(id: string, client: ModelClient): void {
    if (typeof id !== 'string') {
      throw new InputError('a model client needs a string id');
    }
    assertExtensionId(id, `model client ${id}`);
    const shape = client as Partial<ModelClient> | null | undefined;
    const capabilities = shape?.capabilities as
      | Partial<ModelClient['capabilities']>
      | undefined;
    if (
      typeof shape?.stream !== 'function' ||
      typeof capabilities !== 'object' ||
      capabilities === null ||
      typeof capabilities.parallelToolCalls !== 'boolean' ||
      typeof capabilities.images !== 'boolean'
    ) {
      throw new InputError(
        `model client ${id} must have a stream function and boolean capabilities parallelToolCalls and images`,
      );
    }
    if (this.modelClientMap.has(id)) {
      throw new InputError(`model client ${id} is already registered`);
    }
    this.modelClientMap.set(id, client);
  }

  /**
   * Checks the id and that the factory is a function. The backend uses it
   * when `aiChat.llm.provider` or `aiChat.models.<id>.provider` is this name.
   */
  addModelProvider(name: string, factory: ModelProviderFactory): void {
    if (typeof name !== 'string') {
      throw new InputError('a model provider needs a string name');
    }
    assertExtensionId(name, `model provider ${name}`);
    if (name === DEFAULT_MODEL_PROVIDER) {
      throw new InputError(
        `model provider ${name} is the built-in default; use another name`,
      );
    }
    if (isBuiltInModelProvider(name)) {
      throw new InputError(
        `model provider ${name} is a built-in provider; use another name`,
      );
    }
    if (typeof factory !== 'function') {
      throw new InputError(`model provider ${name} must be a function`);
    }
    if (this.modelProviderMap.has(name)) {
      throw new InputError(`model provider ${name} is already registered`);
    }
    this.modelProviderMap.set(name, factory);
  }

  /**
   * Registers a named embedding factory used when `aiChat.embedding.provider`
   * or `aiChat.embeddings.<id>.provider` is this name.
   */
  addEmbeddingProvider(name: string, factory: EmbeddingProviderFactory): void {
    if (typeof name !== 'string') {
      throw new InputError('an embedding provider needs a string name');
    }
    assertExtensionId(name, `embedding provider ${name}`);
    if (name === DEFAULT_EMBEDDING_PROVIDER) {
      throw new InputError(
        `embedding provider ${name} is the built-in default; use another name`,
      );
    }
    if (isBuiltInEmbeddingProvider(name)) {
      throw new InputError(
        `embedding provider ${name} is a built-in provider; use another name`,
      );
    }
    if (typeof factory !== 'function') {
      throw new InputError(`embedding provider ${name} must be a function`);
    }
    if (this.embeddingProviderMap.has(name)) {
      throw new InputError(`embedding provider ${name} is already registered`);
    }
    this.embeddingProviderMap.set(name, factory);
  }

  /**
   * Registers a custom `fetch` implementation used as the base transport for
   * model and embedding requests (for example mTLS, SigV4, or custom headers).
   */
  setModelFetch(fetchImpl: typeof fetch): void {
    if (typeof fetchImpl !== 'function') {
      throw new InputError('model fetch must be a function');
    }
    if (this.customModelFetch !== undefined) {
      throw new InputError('model fetch is already registered');
    }
    this.customModelFetch = fetchImpl;
  }

  /**
   * Registers an external agent runtime used when `aiChat.agents.<id>.runtime`
   * matches `runtime.id`.
   */
  addAgentRuntime(runtime: AgentRuntime): void {
    const shape = runtime as Partial<AgentRuntime> | null | undefined;
    if (!shape || typeof shape !== 'object' || typeof shape.id !== 'string') {
      throw new InputError('an agent runtime needs a string id');
    }
    assertExtensionId(shape.id, `agent runtime ${shape.id}`);
    if (shape.id === DEFAULT_AGENT_RUNTIME) {
      throw new InputError(
        `agent runtime ${shape.id} is the built-in default; use another id`,
      );
    }
    if (typeof shape.runTurn !== 'function') {
      throw new InputError(
        `agent runtime ${shape.id} must have a runTurn function`,
      );
    }
    if (shape.cancel !== undefined && typeof shape.cancel !== 'function') {
      throw new InputError(
        `agent runtime ${shape.id}: cancel must be a function when provided`,
      );
    }
    if (this.agentRuntimeMap.has(shape.id)) {
      throw new InputError(`agent runtime ${shape.id} is already registered`);
    }
    this.agentRuntimeMap.set(shape.id, runtime);
  }

  addContextProvider(provider: ContextProvider): void {
    const checked = readExtensionContextProvider(provider);
    if (this.contextProviderList.some(existing => existing.id === checked.id)) {
      throw new InputError(
        `context provider ${checked.id} is already registered`,
      );
    }
    this.contextProviderList.push(checked);
  }

  agents(): readonly AgentDefinition[] {
    return [...this.agentList];
  }

  skills(): readonly Skill[] {
    return [...this.skillList];
  }

  modelClients(): ReadonlyMap<string, ModelClient> {
    return new Map(this.modelClientMap);
  }

  modelProviders(): ReadonlyMap<string, ModelProviderFactory> {
    return new Map(this.modelProviderMap);
  }

  embeddingProviders(): ReadonlyMap<string, EmbeddingProviderFactory> {
    return new Map(this.embeddingProviderMap);
  }

  modelFetch(): typeof fetch | undefined {
    return this.customModelFetch;
  }

  agentRuntimes(): ReadonlyMap<string, AgentRuntime> {
    return new Map(this.agentRuntimeMap);
  }

  contextProviderCount(): number {
    return this.contextProviderList.length;
  }

  hasContextProvider(id: string): boolean {
    return this.contextProviderList.some(provider => provider.id === id);
  }

  skillProviderCount(): number {
    return this.skillProviderList.length;
  }

  hookCount(): number {
    return HOOK_NAMES.reduce(
      (sum, name) => sum + this.hookLists[name].length,
      0,
    );
  }

  /**
   * The hooks as the loop and the host call them. Each hook logs what it
   * throws, with its name, and throws it again: the loop decides what a
   * failure means. When a module changes tool results, the changed output
   * loses the fields to hide and is cut to the limit of its tool after the
   * last `afterToolCall` hook, as the tool gateway treats the output of a
   * tool (T-09).
   *
   * The context providers of the modules come after `builtIns`, in the order
   * they were registered. Each one logs what it throws, with its id and the
   * run, and throws it again: the loop leaves its text out of that step.
   *
   * Dynamic skill providers of the modules come before built-in skill
   * providers (such as Catalog), and static skills always take precedence over
   * dynamic skills with the same id.
   */
  extensions(opts: {
    logger: Logger;
    maxToolOutputChars: number;
    builtInContextProviders?: readonly ContextProvider[];
    builtInSkillProviders?: readonly SkillProvider[];
    staticSkillIds?: ReadonlySet<string>;
    toolOutput?: readonly ToolOutputRule[];
  }): Extensions {
    const {
      logger,
      maxToolOutputChars,
      staticSkillIds,
      toolOutput = [],
    } = opts;
    const afterToolCall = this.hookLists.afterToolCall.map(hook =>
      logged('afterToolCall', hook, logger),
    );
    if (afterToolCall.length > 0) {
      afterToolCall.push((call, result: ToolResult) =>
        limitToolResult(
          result,
          toolOutputLimitsOf(call.toolId, toolOutput, maxToolOutputChars),
        ),
      );
    }
    const skillProviders = [
      ...this.skillProviderList,
      ...(opts.builtInSkillProviders ?? []),
    ].map(provider =>
      guardedSkillProvider(loggedSkillProvider(provider, logger), {
        logger,
        maxToolOutputChars,
        staticSkillIds,
      }),
    );
    return {
      hooks: {
        beforeModelCall: this.hookLists.beforeModelCall.map(hook =>
          logged('beforeModelCall', hook, logger),
        ),
        beforeToolCall: this.hookLists.beforeToolCall.map(hook =>
          logged('beforeToolCall', hook, logger),
        ),
        afterToolCall,
        onRunEnd: this.hookLists.onRunEnd.map(hook =>
          logged('onRunEnd', hook, logger),
        ),
      },
      ...(skillProviders.length > 0 && { skillProviders }),
      contextProviders: [
        ...(opts.builtInContextProviders ?? []),
        ...this.contextProviderList,
      ].map(provider => loggedProvider(provider, logger)),
    };
  }
}
