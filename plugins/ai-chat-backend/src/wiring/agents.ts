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

import type { LoggerService } from '@backstage/backend-plugin-api';
import type { Config } from '@backstage/config';
import type { AiChatHarnessRegistry } from '../adapters/backstage/AiChatHarnessRegistry';
import { ConfigAgentCatalog } from '../adapters/backstage/ConfigAgentCatalog';
import type { AiChatConfig } from '../config';
import { disabledPromptNotices } from '../config/prompts';
import type { WiredSkills } from './skills';

/** The agents, toolsets and policy, and the log lines of what is installed. */
export async function wireAgentCatalog(deps: {
  config: Config;
  aiChat: AiChatConfig;
  extensions: AiChatHarnessRegistry;
  skills: WiredSkills;
  modelIds: ReadonlySet<string>;
  logger: LoggerService;
}): Promise<ConfigAgentCatalog> {
  const { config, aiChat, extensions, skills, modelIds, logger } = deps;
  const agentRuntimes = extensions.agentRuntimes();
  const catalog = new ConfigAgentCatalog(
    config,
    logger,
    extensions.agents(),
    skills.knownIds,
    modelIds,
    new Set(agentRuntimes.keys()),
    aiChat.prompts,
  );
  const disabledNotices = disabledPromptNotices(aiChat.prompts);
  if (disabledNotices.length > 0) {
    logger.info(
      `AI chat disabled prompt notices: ${disabledNotices.join(', ')}`,
      { disabledNotices },
    );
  }
  logger.info(
    `AI chat extensions: ${extensions.agents().length} agent(s), ${
      agentRuntimes.size
    } runtime(s), ${extensions.hookCount()} hook(s), ${
      skills.skills.length
    } skill(s), ${
      extensions.skillProviderCount() + skills.providers.length
    } skill provider(s), ${
      extensions.modelClients().size
    } model client(s), ${extensions.contextProviderCount()} context provider(s)`,
  );
  const toolsets = await catalog.toolsets();
  logger.info(
    `AI chat toolsets: ${toolsets.map(t => t.id).join(', ') || 'none'}`,
  );
  return catalog;
}
