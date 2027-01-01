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
import type { ReasoningEffort } from '@kwkevinchan/ai-chat-harness';
import type { DelegationBudgetLimit } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { DEFAULT_PLAN_DRAFT_TIMEOUT_MS } from '../application';
import {
  MAX_TOOL_SUMMARY_LENGTH,
  normalizeEntityRef,
  toOneLine,
  type DelegationGrantConfig,
  type DelegationOfflineAuthConfig,
  type PlanAutoApproveTemplate,
  type PlanUpperBoundTemplate,
} from '../domain';
import { readGrantConfig, readOfflineAuthConfig } from './delegationAuth';
import {
  DEFAULT_DELEGATION_AUTO_APPROVE_MAX_BUDGET,
  DEFAULT_DELEGATION_AUTO_APPROVE_MAX_PLAN_TTL_SECONDS,
  DEFAULT_DELEGATION_UPPER_BOUND_BUDGET,
  DEFAULT_DELEGATION_UPPER_BOUND_MAX_PLAN_TTL_SECONDS,
  MAX_BUDGET_STEPS,
  MIN_PLAN_TTL_SECONDS,
  readAutoApprove,
  readLimit,
  readToolPatternList,
  readUpperBound,
} from './delegationTemplates';
import { isHttpUrl, readRange } from './readers';
import { readReasoningEffort } from './reasoningEffort';

const MAX_DRAFT_TIMEOUT_SECONDS = 600;
const MIN_CHAINS_PER_USER = 1;
const MAX_CHAINS_PER_USER = 20;
const MIN_APPROVAL_TIMEOUT_SECONDS = 60;
const MAX_APPROVAL_TIMEOUT_SECONDS = 604_800;
const MIN_CIRCUIT_BREAKER_CALLS = 1;
const MAX_CIRCUIT_BREAKER_CALLS = 100;
const MIN_COOLDOWN_HOURS = 1;
const MAX_COOLDOWN_HOURS = 720;

/** Circuit-breaker threshold and auto-approve cooldown window. */
type DelegationCircuitBreakerConfig = {
  maxBlockedCalls: number;
  autoApproveCooldownHours: number;
};

/** Default settings for drafted plans. */
type DelegationDefaultsConfig = {
  planTtlSeconds: number;
  approvalTimeoutSeconds: number;
};

/**
 * Delegated-run configuration (`aiChat.delegation`).
 *
 * `active` is true when `enabled` is true, Backstage DCR/CIMD endpoints are
 * not enabled (or `auth.omitIdentityTokenOwnershipClaim` is explicitly
 * `false`), and `offlineAuth.enabled` is true. At plugin init time, a
 * `DelegationWorkflowClient` must also be registered via
 * `aiChatDelegationExtensionPoint` (for example by
 * `@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation`).
 */
export type DelegationConfig = {
  enabled: boolean;
  active: boolean;
  disabledReason?: string;
  maxChainsPerUser: number;
  maxStepsPerChain: DelegationBudgetLimit;
  /** How long the model call that drafts a plan may take. */
  draftTimeoutSeconds: number;
  /** Reasoning effort of that call; the default of the model when unset. */
  draftReasoningEffort?: ReasoningEffort;
  defaults: DelegationDefaultsConfig;
  toolCategories: Record<string, string>;
  toolSummaries: Record<string, string>;
  deny: string[];
  denyEntities: string[];
  /** Workflows that the drafting model gets a description of. */
  workflows: string[];
  upperBound: PlanUpperBoundTemplate;
  autoApprove: PlanAutoApproveTemplate;
  circuitBreaker: DelegationCircuitBreakerConfig;
  /** Base URL or URL template of the page of a delegation workflow. */
  workflowUiBaseUrl?: string;
  grant?: DelegationGrantConfig;
  offlineAuth?: DelegationOfflineAuthConfig;
};

/** Reads and validates `aiChat.delegation`. */
export function readDelegationConfig(root: Config): DelegationConfig {
  const block = root
    .getOptionalConfig('aiChat')
    ?.getOptionalConfig('delegation');
  const base = delegationDefaults();
  if (!block || block.getOptionalBoolean('enabled') !== true) {
    return base;
  }

  const path = 'aiChat.delegation';
  const maxChainsPerUser = readRange(
    block,
    'maxChainsPerUser',
    path,
    base.maxChainsPerUser,
    MIN_CHAINS_PER_USER,
    MAX_CHAINS_PER_USER,
  );
  const maxStepsPerChain = readLimit(
    block,
    'maxStepsPerChain',
    path,
    base.maxStepsPerChain,
    1,
    MAX_BUDGET_STEPS,
  );
  const draftTimeoutSeconds = readRange(
    block,
    'draftTimeoutSeconds',
    path,
    base.draftTimeoutSeconds,
    1,
    MAX_DRAFT_TIMEOUT_SECONDS,
  );
  const draftReasoningEffort = readReasoningEffort(
    block,
    'draftReasoningEffort',
    path,
  );
  const toolCategories = readToolCategories(
    block.getOptionalConfig('toolCategories'),
    `${path}.toolCategories`,
  );
  const toolSummaries = readToolSummaries(
    block.getOptionalConfig('toolSummaries'),
    `${path}.toolSummaries`,
  );
  const deny = readToolPatternList(block, 'deny', path, {
    allowWildcard: true,
  });
  const denyEntities = readToolPatternList(block, 'denyEntities', path, {
    allowWildcard: true,
  });
  const workflows = readToolPatternList(block, 'workflows', path, {
    allowWildcard: false,
  }).map(entry => {
    const ref = normalizeEntityRef(entry);
    if (!ref) {
      throw new InputError(
        `${path}.workflows entries must be full entity references: "${entry}"`,
      );
    }
    return ref;
  });
  const upperBound = readUpperBound(
    block.getOptionalConfig('upperBound'),
    `${path}.upperBound`,
    maxStepsPerChain,
  );
  const autoApprove = readAutoApprove(
    block.getOptionalConfig('autoApprove'),
    `${path}.autoApprove`,
    maxStepsPerChain,
    upperBound.maxPlanTtlSeconds,
    toolCategories,
  );
  const defaultsBlock = block.getOptionalConfig('defaults');
  const defaultPlanTtlFallback = Math.min(
    base.defaults.planTtlSeconds,
    upperBound.maxPlanTtlSeconds,
  );
  const defaults: DelegationDefaultsConfig = {
    planTtlSeconds: defaultsBlock
      ? readRange(
          defaultsBlock,
          'planTtlSeconds',
          `${path}.defaults`,
          defaultPlanTtlFallback,
          MIN_PLAN_TTL_SECONDS,
          upperBound.maxPlanTtlSeconds,
        )
      : defaultPlanTtlFallback,
    approvalTimeoutSeconds: defaultsBlock
      ? readRange(
          defaultsBlock,
          'approvalTimeoutSeconds',
          `${path}.defaults`,
          base.defaults.approvalTimeoutSeconds,
          MIN_APPROVAL_TIMEOUT_SECONDS,
          MAX_APPROVAL_TIMEOUT_SECONDS,
        )
      : base.defaults.approvalTimeoutSeconds,
  };
  const circuitBreakerBlock = block.getOptionalConfig('circuitBreaker');
  const circuitBreaker: DelegationCircuitBreakerConfig = {
    maxBlockedCalls: circuitBreakerBlock
      ? readRange(
          circuitBreakerBlock,
          'maxBlockedCalls',
          `${path}.circuitBreaker`,
          base.circuitBreaker.maxBlockedCalls,
          MIN_CIRCUIT_BREAKER_CALLS,
          MAX_CIRCUIT_BREAKER_CALLS,
        )
      : base.circuitBreaker.maxBlockedCalls,
    autoApproveCooldownHours: circuitBreakerBlock
      ? readRange(
          circuitBreakerBlock,
          'autoApproveCooldownHours',
          `${path}.circuitBreaker`,
          base.circuitBreaker.autoApproveCooldownHours,
          MIN_COOLDOWN_HOURS,
          MAX_COOLDOWN_HOURS,
        )
      : base.circuitBreaker.autoApproveCooldownHours,
  };

  const rawWorkflowUiBaseUrl = block
    .getOptionalString('workflowUiBaseUrl')
    ?.trim();
  if (rawWorkflowUiBaseUrl) {
    assertWorkflowUiUrl(rawWorkflowUiBaseUrl, `${path}.workflowUiBaseUrl`);
  }
  const workflowUiBaseUrl = rawWorkflowUiBaseUrl?.replace(/\/+$/, '');

  const grant = readGrantConfig(
    block.getOptionalConfig('grant'),
    `${path}.grant`,
  );
  const offlineAuth = readOfflineAuthConfig(
    block.getOptionalConfig('offlineAuth'),
    `${path}.offlineAuth`,
    root,
  );

  const shared = {
    maxChainsPerUser,
    maxStepsPerChain,
    draftTimeoutSeconds,
    ...(draftReasoningEffort ? { draftReasoningEffort } : {}),
    defaults,
    toolCategories,
    toolSummaries,
    deny,
    denyEntities,
    workflows,
    upperBound,
    autoApprove,
    circuitBreaker,
    ...(workflowUiBaseUrl ? { workflowUiBaseUrl } : {}),
    ...(grant ? { grant } : {}),
    ...(offlineAuth ? { offlineAuth } : {}),
  };

  if (dcrTokensPassAsSignIn(root)) {
    return {
      enabled: true,
      active: false,
      disabledReason:
        'aiChat.delegation.enabled is true, but Backstage DCR/CIMD OIDC endpoints are enabled and their tokens cannot be told apart from an interactive sign-in, so external clients can also call the write and approval APIs of AI Chat; turn DCR/CIMD off or set auth.omitIdentityTokenOwnershipClaim: false; delegation will remain inactive',
      ...shared,
    };
  }

  if (!offlineAuth) {
    return {
      enabled: true,
      active: false,
      disabledReason:
        'aiChat.delegation.enabled is true, but aiChat.delegation.offlineAuth.enabled is not true; delegation will remain inactive',
      ...shared,
    };
  }

  return {
    enabled: true,
    active: true,
    ...shared,
  };
}

/**
 * True when Backstage DCR or CIMD is on and its tokens pass as an interactive
 * sign-in. Such a token carries no `delegated` claim. Only a missing `ent`
 * claim tells it apart, so that claim must be in the sign-in tokens.
 */
function dcrTokensPassAsSignIn(root: Config): boolean {
  const enabled = [
    'auth.experimentalDynamicClientRegistration.enabled',
    'auth.clientIdMetadataDocuments.enabled',
    'auth.experimentalClientIdMetadataDocuments.enabled',
  ].some(key => root.getOptionalBoolean(key) === true);
  return (
    enabled &&
    root.getOptionalBoolean('auth.omitIdentityTokenOwnershipClaim') !== false
  );
}

/**
 * Warns at startup about DCR or CIMD tokens that pass as a sign-in. With
 * delegation enabled, its `disabledReason` already says so.
 */
export function warnOfUnmarkedDcrTokens(
  root: Config,
  logger: { warn(message: string): void },
): void {
  if (root.getOptionalBoolean('aiChat.delegation.enabled') === true) return;
  if (!dcrTokensPassAsSignIn(root)) return;
  logger.warn(
    'Backstage DCR/CIMD OIDC endpoints are enabled and auth.omitIdentityTokenOwnershipClaim is not false: their tokens cannot be told apart from an interactive sign-in, so external MCP or OIDC clients can call the write and approval APIs of AI Chat. Set auth.omitIdentityTokenOwnershipClaim: false, or turn DCR/CIMD off',
  );
}

/**
 * A workflow link is an http(s) URL or a path on the app's own origin. A
 * browser reads `//host` and `/\host` as another origin, so neither is a path.
 */
function assertWorkflowUiUrl(value: string, path: string): void {
  const unsafe = /[\s\p{Cc}\\]/u.test(value);
  const sitePath = value.startsWith('/') && !value.startsWith('//');
  if (unsafe || !(sitePath || isHttpUrl(value))) {
    throw new InputError(
      `${path} must be an http or https URL, or a path that starts with a single "/"`,
    );
  }
}

/** Delegation switched off, with the default of every other setting. */
export function delegationDefaults(): DelegationConfig {
  return {
    enabled: false,
    active: false,
    maxChainsPerUser: 2,
    maxStepsPerChain: 10,
    draftTimeoutSeconds: DEFAULT_PLAN_DRAFT_TIMEOUT_MS / 1000,
    defaults: {
      planTtlSeconds: 7200,
      approvalTimeoutSeconds: 86_400,
    },
    toolCategories: {},
    toolSummaries: {},
    deny: [],
    denyEntities: [],
    workflows: [],
    upperBound: {
      allowedTools: [],
      directWriteTools: [],
      maxPlanTtlSeconds: DEFAULT_DELEGATION_UPPER_BOUND_MAX_PLAN_TTL_SECONDS,
      budget: { ...DEFAULT_DELEGATION_UPPER_BOUND_BUDGET },
    },
    autoApprove: {
      allowedTools: [],
      directWriteTools: [],
      maxPlanTtlSeconds: DEFAULT_DELEGATION_AUTO_APPROVE_MAX_PLAN_TTL_SECONDS,
      maxBudget: { ...DEFAULT_DELEGATION_AUTO_APPROVE_MAX_BUDGET },
    },
    circuitBreaker: {
      maxBlockedCalls: 3,
      autoApproveCooldownHours: 24,
    },
  };
}

function readToolCategories(
  block: Config | undefined,
  path: string,
): Record<string, string> {
  if (!block) return {};
  const result: Record<string, string> = {};
  for (const key of block.keys()) {
    const toolId = key.trim();
    const raw = block.getOptionalString(key)?.trim().toLowerCase();
    if (!toolId || !raw) {
      throw new InputError(
        `${path}.${key} must be a non-empty category string`,
      );
    }
    result[toolId] = raw;
  }
  return result;
}

function readToolSummaries(
  block: Config | undefined,
  path: string,
): Record<string, string> {
  if (!block) return {};
  return Object.fromEntries(
    block.keys().map(key => {
      const summary = toOneLine(block.getOptionalString(key) ?? '');
      if (!summary || [...summary].length > MAX_TOOL_SUMMARY_LENGTH) {
        throw new InputError(
          `${path}.${key} must be a text of 1 to ${MAX_TOOL_SUMMARY_LENGTH} characters`,
        );
      }
      return [key.trim(), summary];
    }),
  );
}
