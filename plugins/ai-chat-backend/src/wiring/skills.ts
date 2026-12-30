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
  LoggerService,
  UrlReaderService,
} from '@backstage/backend-plugin-api';
import type { CatalogService } from '@backstage/plugin-catalog-node';
import type { Skill, SkillProvider } from '@kwkevinchan/ai-chat-harness';
import type { AiChatHarnessRegistry } from '../adapters/backstage/AiChatHarnessRegistry';
import { createCatalogSkillProvider } from '../adapters/skills/catalogSkillProvider';
import { limitSkillContent } from '../adapters/skills/limitSkillContent';
import {
  loadSkillsFromDirectories,
  mergeSkills,
} from '../adapters/skills/loadSkillDirectories';
import type { AiChatConfig } from '../config';

export type WiredSkills = {
  /** The skills of the directories and of the modules. */
  skills: Skill[];
  /** The Catalog loader, when it is enabled. */
  providers: SkillProvider[];
  staticIds: ReadonlySet<string>;
  /** `undefined` when a provider can add skills that are not known yet. */
  knownIds: ReadonlySet<string> | undefined;
};

export async function wireSkills(deps: {
  aiChat: AiChatConfig;
  extensions: AiChatHarnessRegistry;
  catalogService: CatalogService;
  urlReader: UrlReaderService;
  logger: LoggerService;
}): Promise<WiredSkills> {
  const { aiChat, extensions, catalogService, urlReader, logger } = deps;
  const { directories, catalog } = aiChat.skills;
  const skills = mergeSkills(
    await loadSkillsFromDirectories(directories, logger),
    extensions.skills(),
  ).map(skill => limitSkillContent(skill, aiChat.maxToolOutputChars));
  const providers = catalog.enabled
    ? [
        createCatalogSkillProvider({
          catalog: catalogService,
          urlReader,
          logger,
          agents: catalog.agents,
          lifecycle: catalog.lifecycle,
          allowedUrls: catalog.allowedUrls,
          cacheTtlSeconds: catalog.cacheTtlSeconds,
        }),
      ]
    : [];
  const staticIds = new Set(skills.map(skill => skill.id));
  const hasProviders =
    providers.length > 0 || extensions.skillProviderCount() > 0;
  return {
    skills,
    providers,
    staticIds,
    knownIds: hasProviders ? undefined : staticIds,
  };
}
