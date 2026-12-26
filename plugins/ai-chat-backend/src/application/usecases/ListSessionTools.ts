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
  DESCRIBE_PORTAL_TOOL_ID,
  LOAD_SKILL_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
  UPDATE_PLAN_TOOL_ID,
  decidePolicy,
  describePortalDescriptor,
  loadSkillDescriptor,
  loadToolsDescriptor,
  partitionToolsForLoading,
  readCurrentPageDescriptor,
  resolveStepSkills,
  updatePlanDescriptor,
  type PolicySettings,
  type Skill,
  type SkillProvider,
  type ToolDescriptor,
  type ToolGateway,
} from '@kwkevinchan/ai-chat-harness';
import { DEFAULT_AGENT_RUNTIME } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  AgentNotFound,
  ModelNotAllowed,
  ModelSelectionNotSupported,
  type PageSnapshotSettings,
  type Principal,
} from '../../domain';
import {
  resolveToolLoadingOptions,
  type ToolLoadingOverride,
  type ToolLoadingSettings,
} from '../toolLoading';
import type { ModelCatalog } from '../models';
import { assertOwnerCanRead } from '../sessionRead';
import type { AccessControl, AgentCatalog, SessionRepository } from '../ports';

/** A tool of a session, as the screen shows it. */
export type SessionTool = {
  id: string;
  title?: string;
  description: string;
  summary?: string;
  readOnly: boolean;
  onDemand?: boolean;
};

/** Tool list plus metadata for `GET /sessions/:id/tools`. */
export type SessionToolList = {
  items: SessionTool[];
  externalRuntime?: boolean;
};

/**
 * The tools that the session offers to the model now, listed with the
 * credentials of the user. The screen shows a call with them: the title, what
 * it does, and whether it changes anything.
 */
export class ListSessionTools {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      access: Pick<AccessControl, 'canReadSession'>;
      tools: ToolGateway;
      agents?: Pick<AgentCatalog, 'agent' | 'policy'>;
      models?: Pick<ModelCatalog, 'resolveForAgent'>;
      toolLoading?: ToolLoadingSettings;
      pageSnapshot?: PageSnapshotSettings;
      skills?: readonly Skill[];
      skillProviders?: readonly SkillProvider[];
    },
  ) {}

  async execute(input: {
    principal: Principal;
    sessionId: string;
  }): Promise<SessionTool[]> {
    return (await this.describe(input)).items;
  }

  async describe(input: {
    principal: Principal;
    sessionId: string;
  }): Promise<SessionToolList> {
    const {
      sessions,
      tools,
      agents,
      models,
      toolLoading,
      pageSnapshot,
      skills,
      skillProviders,
    } = this.deps;
    const session = await sessions.get(input.sessionId);
    await assertOwnerCanRead(this.deps, session, input.principal);
    const agent = agents
      ? await agentOrUndefined(agents, session.agentId)
      : undefined;
    if (agent?.runtime && agent.runtime !== DEFAULT_AGENT_RUNTIME) {
      return { items: [], externalRuntime: true };
    }
    const policy: PolicySettings = agents ? await agents.policy() : {};
    const listed = (
      await tools.list({
        sessionId: input.sessionId,
        runId: '',
        principal: input.principal,
      })
    ).filter(
      // The tools the model is not offered are not listed: not the ones the
      // policy denies either, as in `callModel`.
      tool =>
        tool.id !== DESCRIBE_PORTAL_TOOL_ID &&
        tool.id !== LOAD_SKILL_TOOL_ID &&
        tool.id !== LOAD_TOOLS_TOOL_ID &&
        tool.id !== READ_CURRENT_PAGE_TOOL_ID &&
        tool.id !== UPDATE_PLAN_TOOL_ID &&
        decidePolicy(tool, policy) !== 'deny',
    );

    const describePortal = describePortalDescriptor();
    const describePortalOffered =
      decidePolicy(describePortal, policy) !== 'deny';
    const partitionCandidates = describePortalOffered
      ? [...listed, describePortal]
      : listed;

    const modelOverride = resolveModelOverride(models, agent, session.modelId);
    const loadingOptions =
      toolLoading !== undefined
        ? resolveToolLoadingOptions({
            global: toolLoading,
            modelOverride,
            policy,
          })
        : undefined;
    const partition = partitionToolsForLoading(
      partitionCandidates,
      loadingOptions,
    );
    const onDemandIds = new Set(partition.onDemand.map(tool => tool.id));

    const toSessionTool = (descriptor: ToolDescriptor): SessionTool => ({
      id: descriptor.id,
      ...(descriptor.title !== undefined && { title: descriptor.title }),
      description: withoutTitle(descriptor.description, descriptor.title),
      ...(descriptor.summary !== undefined && { summary: descriptor.summary }),
      readOnly: descriptor.readOnly === true,
      ...(onDemandIds.has(descriptor.id) && { onDemand: true }),
    });

    const result: SessionTool[] = listed.map(toSessionTool);

    const builtIn = (descriptor: ToolDescriptor) => {
      if (decidePolicy(descriptor, policy) === 'deny') return;
      result.push(toSessionTool(descriptor));
    };

    const hasAnySkills =
      (skills && skills.length > 0) ||
      (skillProviders && skillProviders.length > 0);
    if (agents && agent && hasAnySkills) {
      // An agent removed from the configuration offers no skill; the session
      // still lists its other tools.
      const controller = new AbortController();
      const activeSkills = await resolveStepSkills(
        agent,
        { skills, skillProviders },
        {
          sessionId: input.sessionId,
          runId: '',
          principal: input.principal,
          agentId: agent.id,
          step: 0,
          signal: controller.signal,
        },
      );
      if (activeSkills && activeSkills.length > 0) {
        builtIn(loadSkillDescriptor(activeSkills));
      }
    }
    if (partition.active) {
      builtIn(loadToolsDescriptor());
    }
    builtIn(describePortal);
    if (pageSnapshot?.enabled === true) {
      builtIn(readCurrentPageDescriptor());
    }
    // Every agent may write a plan (D-07), in the order the model gets it.
    builtIn(updatePlanDescriptor());

    return { items: result };
  }
}

function resolveModelOverride(
  models: Pick<ModelCatalog, 'resolveForAgent'> | undefined,
  agent: Awaited<ReturnType<AgentCatalog['agent']>> | undefined,
  sessionModelId: string | undefined,
): ToolLoadingOverride | undefined {
  if (!models || !agent) return undefined;
  try {
    return models.resolveForAgent(agent, {
      ...(sessionModelId !== undefined && { modelId: sessionModelId }),
    }).metadata.toolLoading;
  } catch (error) {
    if (
      error instanceof ModelNotAllowed ||
      error instanceof ModelSelectionNotSupported
    ) {
      return undefined;
    }
    throw error;
  }
}

async function agentOrUndefined(
  agents: Pick<AgentCatalog, 'agent'>,
  agentId: string,
) {
  try {
    return await agents.agent(agentId);
  } catch (error) {
    if (error instanceof AgentNotFound) return undefined;
    throw error;
  }
}

/** The description for the model starts with the title; the screen has the title apart. */
function withoutTitle(description: string, title?: string): string {
  const prefix = title === undefined ? '' : `${title}: `;
  return prefix && description.startsWith(prefix)
    ? description.slice(prefix.length)
    : description;
}
