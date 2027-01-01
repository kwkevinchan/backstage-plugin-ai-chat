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

import type { ReasoningEffort } from '@kwkevinchan/ai-chat-harness';
import {
  defaultToolsetIds,
  UnknownEntity,
  UnknownToolset,
  type Principal,
  type Session,
} from '../../domain';
import { readableEntityRef } from '../page/entityContext';
import type { ModelCatalog } from '../models/ModelCatalog';
import type {
  AccessControl,
  AgentCatalog,
  EntityReader,
  SessionRepository,
} from '../ports';
import { usableToolsets } from '../ToolsetScope';

/** Makes a session for the signed-in user (SE-01). */
export class CreateSession {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      agents: AgentCatalog;
      entities: EntityReader;
      access: Pick<AccessControl, 'usableToolsets'>;
      models?: ModelCatalog;
    },
  ) {}

  /**
   * The session has the toolsets the user gave, or else the ones that are on
   * by default and that the user may use (D-24, T-08). They are always stored: a session never has "no
   * choice", so a later change of the defaults does not change it.
   *
   * `entityRef` binds the session to that entity (SE-02), stored normalized.
   * It must have a kind, and the user must be able to read it; else
   * `UnknownEntity`, and no session is made.
   */
  async execute(input: {
    principal: Principal;
    agentId?: string;
    modelId?: string;
    reasoningEffort?: ReasoningEffort;
    title?: string;
    entityRef?: string;
    enabledToolsets?: string[];
    /** Only `AiChatConversations` gives one. */
    origin?: string;
  }): Promise<Session> {
    const { sessions, agents, models } = this.deps;
    const agentId = input.agentId ?? agents.defaultAgentId();
    const agent = await agents.agent(agentId);
    if (
      models &&
      (input.modelId !== undefined || input.reasoningEffort !== undefined)
    ) {
      models.resolveForAgent(agent, {
        ...(input.modelId !== undefined && { modelId: input.modelId }),
        ...(input.reasoningEffort !== undefined && {
          reasoningEffort: input.reasoningEffort,
        }),
      });
    }
    // A toolset the user may not use is the same as one that does not exist
    // (T-08).
    const toolsets = await usableToolsets(this.deps, input.principal);
    const enabledToolsets =
      input.enabledToolsets ?? defaultToolsetIds(toolsets);
    for (const id of enabledToolsets) {
      if (!toolsets.some(toolset => toolset.id === id)) {
        throw new UnknownToolset(id);
      }
    }
    const entityRef =
      input.entityRef === undefined
        ? undefined
        : await readableEntityRef(
            this.deps.entities,
            input.entityRef,
            input.principal,
          );
    if (input.entityRef !== undefined && entityRef === undefined) {
      throw new UnknownEntity();
    }
    return sessions.create({
      ownerRef: input.principal.userRef,
      agentId,
      ...(input.modelId !== undefined && { modelId: input.modelId }),
      ...(input.reasoningEffort !== undefined && {
        reasoningEffort: input.reasoningEffort,
      }),
      ...(input.title !== undefined && { title: input.title }),
      ...(entityRef !== undefined && { entityRef }),
      ...(input.origin !== undefined && { origin: input.origin }),
      enabledToolsets,
    });
  }
}
