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
import type {
  DelegationBudget,
  DelegationBudgetLimit,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  FORBIDDEN_AUTO_APPROVE_TOOL_CATEGORIES,
  lowerLimit,
  type PlanAutoApproveTemplate,
  type PlanUpperBoundTemplate,
} from '../domain';
import { readRange } from './readers';

export const DEFAULT_DELEGATION_UPPER_BOUND_MAX_PLAN_TTL_SECONDS = 28_800;
export const DEFAULT_DELEGATION_AUTO_APPROVE_MAX_PLAN_TTL_SECONDS = 3600;

export const DEFAULT_DELEGATION_UPPER_BOUND_BUDGET = {
  maxTotalTokens: 500_000,
  maxToolCalls: 40,
  maxSteps: 10,
  maxWallClockSeconds: 7200,
} as const;

export const DEFAULT_DELEGATION_AUTO_APPROVE_MAX_BUDGET = {
  maxTotalTokens: 30_000,
  maxToolCalls: 15,
  maxSteps: 5,
  maxWallClockSeconds: 1800,
} as const;

export const MIN_PLAN_TTL_SECONDS = 60;
const MAX_PLAN_TTL_SECONDS = 86_400;
const MAX_BUDGET_TOKENS = 10_000_000;
const MAX_BUDGET_TOOL_CALLS = 1000;
export const MAX_BUDGET_STEPS = 1000;
const MAX_BUDGET_WALL_CLOCK_SECONDS = 86_400;

/** The administrator upper bound, applied before confirmation or execution. */
export function readUpperBound(
  block: Config | undefined,
  path: string,
  maxStepsPerChain: DelegationBudgetLimit,
): PlanUpperBoundTemplate {
  if (!block) {
    return {
      allowedTools: [],
      directWriteTools: [],
      maxPlanTtlSeconds: DEFAULT_DELEGATION_UPPER_BOUND_MAX_PLAN_TTL_SECONDS,
      budget: {
        ...DEFAULT_DELEGATION_UPPER_BOUND_BUDGET,
        maxSteps: lowerLimit(
          DEFAULT_DELEGATION_UPPER_BOUND_BUDGET.maxSteps,
          maxStepsPerChain,
        ),
      },
    };
  }
  const allowedTools = readToolPatternList(block, 'allowedTools', path, {
    allowWildcard: true,
  });
  const directWriteTools = readToolPatternList(
    block,
    'directWriteTools',
    path,
    { allowWildcard: true },
  );
  const maxPlanTtlSeconds = readRange(
    block,
    'maxPlanTtlSeconds',
    path,
    DEFAULT_DELEGATION_UPPER_BOUND_MAX_PLAN_TTL_SECONDS,
    MIN_PLAN_TTL_SECONDS,
    MAX_PLAN_TTL_SECONDS,
  );
  const budget = readBudget(
    block.getOptionalConfig('budget'),
    `${path}.budget`,
    DEFAULT_DELEGATION_UPPER_BOUND_BUDGET,
    maxStepsPerChain,
  );
  return { allowedTools, directWriteTools, maxPlanTtlSeconds, budget };
}

/**
 * The stricter template for automatic approval. Wildcards (`*`) are forbidden;
 * `merge`, `deploy`, `permission`, and untagged write tools are rejected.
 */
export function readAutoApprove(
  block: Config | undefined,
  path: string,
  maxStepsPerChain: DelegationBudgetLimit,
  upperBoundMaxPlanTtlSeconds: number,
  toolCategories: Record<string, string>,
): PlanAutoApproveTemplate {
  const defaultTtl = Math.min(
    DEFAULT_DELEGATION_AUTO_APPROVE_MAX_PLAN_TTL_SECONDS,
    upperBoundMaxPlanTtlSeconds,
  );
  if (!block) {
    return {
      allowedTools: [],
      directWriteTools: [],
      maxPlanTtlSeconds: defaultTtl,
      maxBudget: {
        ...DEFAULT_DELEGATION_AUTO_APPROVE_MAX_BUDGET,
        maxSteps: lowerLimit(
          DEFAULT_DELEGATION_AUTO_APPROVE_MAX_BUDGET.maxSteps,
          maxStepsPerChain,
        ),
      },
    };
  }
  const allowedTools = readToolPatternList(block, 'allowedTools', path, {
    allowWildcard: false,
  });
  const directWriteTools = readToolPatternList(
    block,
    'directWriteTools',
    path,
    { allowWildcard: false },
  );
  for (const toolId of allowedTools) {
    const category = toolCategories[toolId];
    if (category && FORBIDDEN_AUTO_APPROVE_TOOL_CATEGORIES.has(category)) {
      throw new InputError(
        `${path}.allowedTools cannot include tool "${toolId}" in forbidden category "${category}"`,
      );
    }
  }
  for (const toolId of directWriteTools) {
    const category = toolCategories[toolId];
    if (!category) {
      throw new InputError(
        `${path}.directWriteTools tool "${toolId}" must declare a category in aiChat.delegation.toolCategories`,
      );
    }
    if (FORBIDDEN_AUTO_APPROVE_TOOL_CATEGORIES.has(category)) {
      throw new InputError(
        `${path}.directWriteTools cannot include tool "${toolId}" in forbidden category "${category}"`,
      );
    }
  }
  const maxPlanTtlSeconds = readRange(
    block,
    'maxPlanTtlSeconds',
    path,
    defaultTtl,
    MIN_PLAN_TTL_SECONDS,
    upperBoundMaxPlanTtlSeconds,
  );
  const maxBudget = readBudget(
    block.getOptionalConfig('maxBudget'),
    `${path}.maxBudget`,
    DEFAULT_DELEGATION_AUTO_APPROVE_MAX_BUDGET,
    maxStepsPerChain,
  );
  return { allowedTools, directWriteTools, maxPlanTtlSeconds, maxBudget };
}

function readBudget(
  block: Config | undefined,
  path: string,
  defaults: DelegationBudget,
  maxStepsCap: DelegationBudgetLimit,
): DelegationBudget {
  const defaultMaxSteps = lowerLimit(defaults.maxSteps, maxStepsCap);
  if (!block) {
    return { ...defaults, maxSteps: defaultMaxSteps };
  }
  return {
    maxTotalTokens: readLimit(
      block,
      'maxTotalTokens',
      path,
      defaults.maxTotalTokens,
      1,
      MAX_BUDGET_TOKENS,
    ),
    maxToolCalls: readLimit(
      block,
      'maxToolCalls',
      path,
      defaults.maxToolCalls,
      1,
      MAX_BUDGET_TOOL_CALLS,
    ),
    maxSteps: readLimit(
      block,
      'maxSteps',
      path,
      defaultMaxSteps,
      1,
      maxStepsCap === 'unlimited' ? MAX_BUDGET_STEPS : maxStepsCap,
    ),
    maxWallClockSeconds: readLimit(
      block,
      'maxWallClockSeconds',
      path,
      defaults.maxWallClockSeconds,
      MIN_PLAN_TTL_SECONDS,
      MAX_BUDGET_WALL_CLOCK_SECONDS,
    ),
  };
}

/** Like `readRange`, and also accepts `unlimited`. */
export function readLimit(
  block: Config,
  key: string,
  path: string,
  fallback: DelegationBudgetLimit,
  min: number,
  max: number,
): DelegationBudgetLimit {
  if (block.getOptional(key) === 'unlimited') return 'unlimited';
  const value = block.getOptionalNumber(key);
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new InputError(
      `${path}.${key} must be an integer from ${min} to ${max}, or "unlimited"`,
    );
  }
  return value;
}

export function readToolPatternList(
  block: Config | undefined,
  key: string,
  path: string,
  options: { allowWildcard: boolean },
): string[] {
  if (!block) return [];
  const raw = block.getOptionalStringArray(key);
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    const trimmed = entry.trim();
    if (!trimmed) {
      throw new InputError(`${path}.${key} entries must be non-empty strings`);
    }
    if (!options.allowWildcard && trimmed.includes('*')) {
      throw new InputError(
        `${path}.${key} cannot contain wildcards ("*"): "${trimmed}"`,
      );
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}
