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

import type { Skill, SkillProvider } from '@kwkevinchan/ai-chat-harness';
import type { Logger } from '../../application/ports';
import { limitSkillContent } from './limitSkillContent';
import { readExtensionSkill } from './skillShape';

function errorNameOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

/**
 * Validates, deduplicates, filters static-skill conflicts, and truncates
 * skills returned by a dynamic `SkillProvider`.
 */
export function guardedSkillProvider(
  provider: SkillProvider,
  opts: {
    logger: Logger;
    maxToolOutputChars: number;
    staticSkillIds?: ReadonlySet<string>;
  },
): SkillProvider {
  const { logger, maxToolOutputChars, staticSkillIds } = opts;
  return {
    id: provider.id,
    async provide(ctx) {
      const provided = await provider.provide(ctx);
      if (!Array.isArray(provided)) {
        logger.warn('An AI chat skill provider returned a non-array result', {
          skillProvider: provider.id,
          runId: ctx.runId,
        });
        return [];
      }
      const accepted: Skill[] = [];
      const seen = new Set<string>();
      for (const candidate of provided) {
        let checked: Skill;
        try {
          checked = readExtensionSkill(candidate);
        } catch (error) {
          logger.warn('Ignoring invalid skill from skill provider', {
            skillProvider: provider.id,
            runId: ctx.runId,
            errorName: errorNameOf(error),
          });
          continue;
        }
        if (staticSkillIds?.has(checked.id)) {
          logger.warn(
            'Ignoring dynamic skill that conflicts with a static skill',
            {
              skillId: checked.id,
              skillProvider: provider.id,
              runId: ctx.runId,
            },
          );
          continue;
        }
        if (seen.has(checked.id)) {
          logger.warn('Ignoring duplicate skill id from skill provider', {
            skillId: checked.id,
            skillProvider: provider.id,
            runId: ctx.runId,
          });
          continue;
        }
        seen.add(checked.id);
        accepted.push(limitSkillContent(checked, maxToolOutputChars));
      }
      return accepted;
    },
  };
}
