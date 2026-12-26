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

import type { Config } from '@backstage/config';
import { InputError } from '@backstage/errors';
import type { LoggerService } from '@backstage/backend-plugin-api';
import {
  LOAD_TOOLS_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
  baseSystemPromptOf,
  type AgentDefinition,
  type PolicyName,
  type PolicySettings,
  type PromptOverrides,
} from '@kwkevinchan/ai-chat-harness';
import { DEFAULT_AGENT_RUNTIME } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { AgentCatalog } from '../../application/ports/AgentCatalog';
import { AgentNotFound } from '../../domain/errors';
import { buildSystemPrompt } from '../../domain/systemPrompt';
import type { Toolset } from '../../domain/toolset';
import {
  assertAgentId,
  assertExternalRuntime,
  assertKnownAllowedModels,
  assertKnownModel,
  assertKnownSkills,
  assertKnownToolsets,
  definitionFrom,
  readAgentBody,
  readExtensionAgent,
} from './agentShape';

const TOOLSET_ID = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/i;
const DEFAULT_AGENT_ID = 'default';
const POLICY_NAMES: readonly string[] = ['allow', 'ask', 'deny'];

type SystemPromptSource =
  | 'built-in'
  | 'aiChat.systemPrompt'
  | `aiChat.agents.${string}.systemPrompt`
  | 'module';

type ResolvedAgent = {
  definition: AgentDefinition;
  source: SystemPromptSource;
};

function isExternalRuntime(agent: AgentDefinition): boolean {
  return agent.runtime !== undefined && agent.runtime !== DEFAULT_AGENT_RUNTIME;
}

/**
 * The toolsets, the policy and the agents from the `aiChat` section of the
 * configuration, plus the agents a backend module registered. It reads and
 * checks them when it is created, so a mistake stops the backend at startup.
 *
 * Without `aiChat.agents`, and with no module defining `default`, the only
 * agent is `default`: `aiChat.systemPrompt` in full when non-empty, or the
 * built-in system prompt otherwise. `aiChat.agents.default` replaces that
 * agent. A module that also registers `default` is a duplicate and stops the
 * backend.
 *
 * The system prompt of a configured agent is that agent's `systemPrompt` in
 * full when set (or the built-in rules when whitespace-only), or
 * `aiChat.systemPrompt` in full when the agent omits it (or the built-in rules
 * when omitted or whitespace-only). A module-registered agent uses its own
 * `systemPrompt` in full when non-empty, or the built-in rules otherwise.
 *
 * `skills` chooses which registered skills the agent offers through
 * `load_skill`: all of them when it is omitted, none when it is empty. An id
 * that no skill has stops the backend. `planning: required` gives the agent
 * only `update_plan` in the first step of every run. `model` names the model
 * of the agent's runs; an id that is not a model of the installation stops
 * the backend. `toolsets` limits the tools of the agent's sessions
 * (`ToolsetScope`).
 *
 * Without `aiChat.toolsets` it builds one toolset, `default`, switched on for
 * every session with all actions.
 */
export class ConfigAgentCatalog implements AgentCatalog {
  private readonly toolsetList: readonly Toolset[];
  private readonly policySettings: PolicySettings;
  private readonly agents = new Map<string, AgentDefinition>();

  constructor(
    root: Config,
    logger: LoggerService,
    registeredAgents: readonly AgentDefinition[] = [],
    knownSkills?: ReadonlySet<string>,
    knownModels?: ReadonlySet<string>,
    knownRuntimes?: ReadonlySet<string>,
    prompts?: PromptOverrides,
  ) {
    const config = root.getOptionalConfig('aiChat');
    const autoByPlugin =
      config?.getOptionalBoolean('autoToolsetsByPlugin') ?? false;
    const autoExclude =
      config?.getOptionalStringArray('autoToolsetsExclude') ?? [];
    const toolsetsConfig = config?.getOptionalConfig('toolsets');

    this.toolsetList = resolveToolsets(
      root,
      toolsetsConfig,
      autoByPlugin,
      autoExclude,
      logger,
    );
    this.policySettings = readPolicy(config?.getOptional('policy'), logger);

    const knownToolsets = new Set(this.toolsetList.map(toolset => toolset.id));
    const globalPrompt = config?.getOptionalString('systemPrompt');
    const resolvedSources = new Map<string, SystemPromptSource>();

    for (const { definition, source } of readConfiguredAgents(
      config,
      knownToolsets,
      knownSkills,
      knownModels,
      knownRuntimes,
      globalPrompt,
    )) {
      this.agents.set(definition.id, definition);
      resolvedSources.set(definition.id, source);
    }
    for (const registered of registeredAgents) {
      const agent = readExtensionAgent(registered);
      assertExternalRuntime(agent, knownRuntimes, `agent ${agent.id}`);
      assertKnownToolsets(agent.toolsets, knownToolsets, `agent ${agent.id}`);
      if (knownSkills) {
        assertKnownSkills(agent.skills, knownSkills, `agent ${agent.id}`);
      }
      if (knownModels) {
        assertKnownModel(agent.model, knownModels, `agent ${agent.id}`);
      }
      assertKnownAllowedModels(
        agent.allowedModels,
        agent.model,
        knownModels,
        `agent ${agent.id}`,
      );
      if (this.agents.has(agent.id)) {
        throw new InputError(`agent ${agent.id} is already defined`);
      }
      const hasCustom = Boolean(agent.systemPrompt.trim());
      this.agents.set(agent.id, {
        ...agent,
        systemPrompt: buildSystemPrompt(agent.systemPrompt),
      });
      resolvedSources.set(agent.id, hasCustom ? 'module' : 'built-in');
    }
    if (!this.agents.has(DEFAULT_AGENT_ID)) {
      const hasGlobal = Boolean(globalPrompt?.trim());
      this.agents.set(DEFAULT_AGENT_ID, {
        id: DEFAULT_AGENT_ID,
        systemPrompt: buildSystemPrompt(globalPrompt),
      });
      resolvedSources.set(
        DEFAULT_AGENT_ID,
        hasGlobal ? 'aiChat.systemPrompt' : 'built-in',
      );
    }

    for (const agent of this.agents.values()) {
      if (isExternalRuntime(agent)) continue;
      const source = resolvedSources.get(agent.id) ?? 'built-in';
      logger.info(
        `AI chat agent "${agent.id}" system prompt: source=${source}, chars=${agent.systemPrompt.length}`,
        {
          agentId: agent.id,
          source,
          chars: agent.systemPrompt.length,
        },
      );
      logger.debug(`AI chat agent "${agent.id}" system prompt content`, {
        agentId: agent.id,
        source,
        prompt: baseSystemPromptOf(agent, prompts),
      });
    }
  }

  defaultAgentId(): string {
    return DEFAULT_AGENT_ID;
  }

  async agent(agentId: string): Promise<AgentDefinition> {
    const found = this.agents.get(agentId);
    if (!found) throw new AgentNotFound(agentId);
    return found;
  }

  async listAgents(): Promise<readonly AgentDefinition[]> {
    return [...this.agents.values()];
  }

  async toolsets(): Promise<readonly Toolset[]> {
    return this.toolsetList;
  }

  async policy(): Promise<PolicySettings> {
    return this.policySettings;
  }
}

/**
 * `aiChat.agents`, or nothing when the block is absent. A value that is not a
 * map of agent objects throws, and so does an agent that names a toolset the
 * installation does not have.
 */
function readConfiguredAgents(
  config: Config | undefined,
  knownToolsets: ReadonlySet<string>,
  knownSkills: ReadonlySet<string> | undefined,
  knownModels: ReadonlySet<string> | undefined,
  knownRuntimes: ReadonlySet<string> | undefined,
  globalPrompt: string | undefined,
): ResolvedAgent[] {
  if (!config) return [];
  const raw = config.getOptional('agents');
  if (raw === undefined) return [];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new InputError('aiChat.agents must be a map of agent ids');
  }
  const agents = config.getOptionalConfig('agents');
  if (!agents) {
    throw new InputError('aiChat.agents must be a map of agent ids');
  }
  return agents.keys().map(id => {
    assertAgentId(id, `aiChat.agents.${id}`);
    const body = readAgentBody(agents.get(id), `aiChat.agents.${id}`);
    assertExternalRuntime(body, knownRuntimes, `aiChat.agents.${id}`);
    assertKnownToolsets(body.toolsets, knownToolsets, `aiChat.agents.${id}`);
    if (knownSkills) {
      assertKnownSkills(body.skills, knownSkills, `aiChat.agents.${id}`);
    }
    if (knownModels) {
      assertKnownModel(body.model, knownModels, `aiChat.agents.${id}`);
    }
    assertKnownAllowedModels(
      body.allowedModels,
      body.model,
      knownModels,
      `aiChat.agents.${id}`,
    );
    let source: SystemPromptSource = 'built-in';
    if (body.systemPrompt !== undefined) {
      if (body.systemPrompt.trim().length > 0) {
        source = `aiChat.agents.${id}.systemPrompt`;
      }
    } else if (globalPrompt?.trim()) {
      source = 'aiChat.systemPrompt';
    }
    return {
      definition: definitionFrom(
        id,
        body,
        buildSystemPrompt(body.systemPrompt ?? globalPrompt),
      ),
      source,
    };
  });
}

function resolveToolsets(
  root: Config,
  toolsetsConfig: Config | undefined,
  autoByPlugin: boolean,
  autoExclude: readonly string[],
  logger: LoggerService,
): Toolset[] {
  if (!autoByPlugin && !toolsetsConfig) {
    return [
      {
        id: 'default',
        actions: ['*'],
        exclude: [],
        default: true,
        egress: false,
      },
    ];
  }

  const ordered: Toolset[] = [];
  const byId = new Map<string, number>();

  if (autoByPlugin) {
    const excluded = new Set(autoExclude);
    const sources =
      root.getOptionalStringArray('backend.actions.pluginSources') ?? [];
    for (const pluginId of sources) {
      if (byId.has(pluginId) || excluded.has(pluginId)) {
        continue;
      }
      if (!TOOLSET_ID.test(pluginId)) {
        logger.warn(
          `aiChat.autoToolsetsByPlugin: skipping backend.actions.pluginSources entry "${pluginId}" because it is not a valid toolset id`,
        );
        continue;
      }
      byId.set(pluginId, ordered.length);
      ordered.push({
        id: pluginId,
        title: pluginId,
        actions: [`${pluginId}:*`],
        exclude: [],
        default: true,
        egress: false,
      });
    }
  }

  if (!toolsetsConfig) {
    return ordered;
  }

  for (const id of toolsetsConfig.keys()) {
    if (!TOOLSET_ID.test(id)) {
      throw new InputError(
        `aiChat.toolsets.${id}: the id must start with a letter and may only have letters, digits, - and _ between them`,
      );
    }
    const toolset = toolsetsConfig.getConfig(id);
    const existingIndex = byId.get(id);
    if (existingIndex !== undefined) {
      const base = ordered[existingIndex];
      const actions = toolset.getOptionalStringArray('actions');
      if (actions !== undefined && actions.length === 0) {
        throw new InputError(`aiChat.toolsets.${id}.actions must not be empty`);
      }
      ordered[existingIndex] = {
        id,
        title: toolset.getOptionalString('title') ?? base.title,
        actions: actions ?? base.actions,
        exclude: toolset.getOptionalStringArray('exclude') ?? base.exclude,
        default: toolset.getOptionalBoolean('default') ?? base.default,
        egress: toolset.getOptionalBoolean('egress') ?? base.egress,
      };
      continue;
    }

    const actions = toolset.getStringArray('actions');
    if (actions.length === 0) {
      throw new InputError(`aiChat.toolsets.${id}.actions must not be empty`);
    }
    byId.set(id, ordered.length);
    ordered.push({
      id,
      title: toolset.getOptionalString('title'),
      actions,
      exclude: toolset.getOptionalStringArray('exclude') ?? [],
      default: toolset.getOptionalBoolean('default') ?? false,
      egress: toolset.getOptionalBoolean('egress') ?? false,
    });
  }

  return ordered;
}

/** The flat `{toolId: allow|ask|deny}` of the configuration, as `byTool`. */
function readPolicy(
  value: unknown,
  logger?: Pick<LoggerService, 'warn'>,
): PolicySettings {
  if (value === undefined) return {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InputError(
      'aiChat.policy must map tool ids to allow, ask or deny',
    );
  }
  const byTool: Record<string, PolicyName> = Object.create(null);
  for (const [toolId, name] of Object.entries(value)) {
    if (typeof name !== 'string' || !POLICY_NAMES.includes(name)) {
      throw new InputError(
        `aiChat.policy.${toolId} must be allow, ask or deny`,
      );
    }
    if (toolId.includes('*')) {
      throw new InputError(
        `aiChat.policy.${toolId}: policy takes only a complete action id, not a pattern`,
      );
    }
    if (toolId === LOAD_TOOLS_TOOL_ID && name === 'ask') {
      logger?.warn(
        'aiChat.policy.load_tools: "ask" is ignored because load_tools is a read-only discovery tool',
      );
      continue;
    }
    if (toolId === READ_CURRENT_PAGE_TOOL_ID && name === 'allow') {
      logger?.warn(
        'aiChat.policy.read_current_page: "allow" is ignored because read_current_page always requires user approval',
      );
      continue;
    }
    byTool[toolId] = name as PolicyName;
  }
  return { byTool };
}
