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
  DEFAULT_AGENT_RUNTIME,
  type AgentRuntime,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { AgentDefinition } from '@kwkevinchan/ai-chat-harness';
import { AgentNotFound, InsertNotSupported } from '../../domain';
import type { AgentCatalog } from '../ports';

/** Whether an external runtime answers for the agent, not the loop of this backend. */
export function isExternalAgent<T extends { runtime?: string }>(
  agent: T,
): agent is T & { runtime: string } {
  return agent.runtime !== undefined && agent.runtime !== DEFAULT_AGENT_RUNTIME;
}

/** The agent, or `undefined` when it is no longer configured. */
export async function agentOrUndefined(
  agents: Pick<AgentCatalog, 'agent'>,
  agentId: string,
): Promise<AgentDefinition | undefined> {
  try {
    return await agents.agent(agentId);
  } catch (error) {
    if (error instanceof AgentNotFound) return undefined;
    throw error;
  }
}

/**
 * Throws `InsertNotSupported` when the agent of the session uses an external
 * runtime that does not declare `capabilities.insertMessage: true`.
 */
export async function assertInsertSupported(
  deps: {
    agents?: Pick<AgentCatalog, 'agent'>;
    runtimes?: ReadonlyMap<string, AgentRuntime>;
  },
  agentId: string,
): Promise<void> {
  if (!deps.agents || !deps.runtimes) return;
  const agent = await agentOrUndefined(deps.agents, agentId);
  if (!agent || !isExternalAgent(agent)) return;
  const runtime = deps.runtimes.get(agent.runtime);
  if (runtime?.capabilities?.insertMessage !== true) {
    throw new InsertNotSupported();
  }
}
