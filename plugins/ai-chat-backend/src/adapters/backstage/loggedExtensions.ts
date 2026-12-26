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
  ContextProvider,
  HookName,
  Hooks,
  Skill,
  SkillProvider,
} from '@kwkevinchan/ai-chat-harness';
import type { Logger } from '../../application/ports';
import { limitSkillContent } from '../skills/limitSkillContent';
import { readExtensionSkill } from '../skills/skillShape';

/**
 * What the log says of an error of a hook or a context provider: its name.
 * Not its message: the code of a module may put what it read in it.
 */
function errorNameOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

export function loggedProvider(
  provider: ContextProvider,
  logger: Logger,
): ContextProvider {
  return {
    id: provider.id,
    ...(provider.placement !== undefined && { placement: provider.placement }),
    async provide(ctx) {
      try {
        return await provider.provide(ctx);
      } catch (error) {
        logger.warn('An AI chat context provider failed', {
          contextProvider: provider.id,
          runId: ctx.runId,
          errorName: errorNameOf(error),
        });
        throw error;
      }
    },
  };
}

export function loggedSkillProvider(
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
      let provided: readonly Skill[];
      try {
        provided = await provider.provide(ctx);
      } catch (error) {
        logger.warn('An AI chat skill provider failed', {
          skillProvider: provider.id,
          runId: ctx.runId,
          errorName: errorNameOf(error),
        });
        throw error;
      }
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

export function logged<K extends HookName>(
  name: K,
  hook: Hooks[K],
  logger: Logger,
): Hooks[K] {
  const call = hook as (...args: unknown[]) => unknown;
  const wrapped = async (...args: unknown[]) => {
    try {
      return await call(...args);
    } catch (error) {
      logger.warn(`An AI chat ${name} hook failed`, {
        hook: name,
        ...definedOf(whereOf(name, args)),
        errorName: errorNameOf(error),
      });
      throw error;
    }
  };
  return wrapped as unknown as Hooks[K];
}

/**
 * Which run, or which call, a failed hook was called for. `afterToolCall`
 * gets no context, so its call id stands for the run.
 */
function whereOf(
  name: HookName,
  args: unknown[],
): { runId?: string; callId?: string } {
  const field = (value: unknown, key: string): string | undefined => {
    const found =
      typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)[key]
        : undefined;
    return typeof found === 'string' ? found : undefined;
  };
  switch (name) {
    case 'beforeModelCall':
    case 'onRunEnd':
      return { runId: field(args[0], 'runId') };
    case 'beforeToolCall':
      return {
        runId: field(args[1], 'runId'),
        callId: field(args[0], 'callId'),
      };
    case 'afterToolCall':
      return { callId: field(args[0], 'callId') };
    default:
      return name satisfies never;
  }
}

function definedOf(fields: Record<string, string | undefined>) {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  );
}
