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
import {
  ASYNC_TASK_GRANT_MAX_TTL_SECONDS,
  type DelegationBudget,
  type DelegationBudgetLimit,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { DEFAULT_PLAN_DRAFT_TIMEOUT_MS } from './application';
import {
  lowerLimit,
  MAX_TOOL_SUMMARY_LENGTH,
  normalizeEntityRef,
  toOneLine,
} from './domain';
import { readReasoningEffort } from './reasoningEffortConfig';
import { DEFAULT_TOKEN_EXCHANGE_TIMEOUT_MS } from './tokenExchangeConfig';

const DEFAULT_DELEGATION_TICKET_TTL_SECONDS = 300;

export const DEFAULT_DELEGATION_MAX_CHAINS_PER_USER = 2;
export const DEFAULT_DELEGATION_MAX_STEPS_PER_CHAIN = 10;
export const DEFAULT_DELEGATION_PLAN_TTL_SECONDS = 7200;
export const DEFAULT_DELEGATION_APPROVAL_TIMEOUT_SECONDS = 86_400;
export const DEFAULT_DELEGATION_UPPER_BOUND_MAX_PLAN_TTL_SECONDS = 28_800;
export const DEFAULT_DELEGATION_AUTO_APPROVE_MAX_PLAN_TTL_SECONDS = 3600;
export const DEFAULT_DELEGATION_CIRCUIT_BREAKER_MAX_BLOCKED_CALLS = 3;
export const DEFAULT_DELEGATION_AUTO_APPROVE_COOLDOWN_HOURS = 24;
export const DEFAULT_DELEGATION_GRANT_AUDIENCE = 'code-agent-worker';
export const DEFAULT_DELEGATION_GRANT_ACTION = 'temporal:start-workflow';
export const DEFAULT_DELEGATION_GRANT_TTL_SECONDS = 300;
export const DEFAULT_DELEGATION_OFFLINE_READ_SCOPES = [
  'openid',
  'offline_access',
  'backstage-actions:read',
  'backstage-actions:deliver',
] as const;
export const DEFAULT_DELEGATION_OFFLINE_WRITE_SCOPES = [
  'backstage-actions:write',
] as const;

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

/** Tool categories that can never enter the auto-approve template. */
export const FORBIDDEN_AUTO_APPROVE_CATEGORIES: ReadonlySet<string> = new Set([
  'merge',
  'deploy',
  'permission',
]);

const DEFAULT_DRAFT_TIMEOUT_SECONDS = DEFAULT_PLAN_DRAFT_TIMEOUT_MS / 1000;
const MAX_DRAFT_TIMEOUT_SECONDS = 600;
const MIN_CHAINS_PER_USER = 1;
const MAX_CHAINS_PER_USER = 20;
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 60_000;
const MIN_PLAN_TTL_SECONDS = 60;
const MAX_PLAN_TTL_SECONDS = 86_400;
const MIN_APPROVAL_TIMEOUT_SECONDS = 60;
const MAX_APPROVAL_TIMEOUT_SECONDS = 604_800;
const MIN_CIRCUIT_BREAKER_CALLS = 1;
const MAX_CIRCUIT_BREAKER_CALLS = 100;
const MIN_COOLDOWN_HOURS = 1;
const MAX_COOLDOWN_HOURS = 720;
const MAX_BUDGET_TOKENS = 10_000_000;
const MAX_BUDGET_TOOL_CALLS = 1000;
const MAX_BUDGET_STEPS = 1000;
const MAX_BUDGET_WALL_CLOCK_SECONDS = 86_400;

/** Budget caps frozen into a delegation workflow. */
export type DelegationBudgetConfig = DelegationBudget;

/** Administrator upper-bound template applied before confirmation or execution. */
export type DelegationUpperBoundConfig = {
  allowedTools: string[];
  directWriteTools: string[];
  maxPlanTtlSeconds: number;
  budget: DelegationBudgetConfig;
};

/**
 * Stricter template for automatic approval. Wildcards (`*`) are forbidden;
 * `merge`, `deploy`, `permission`, and untagged write tools are rejected.
 */
export type DelegationAutoApproveConfig = {
  allowedTools: string[];
  directWriteTools: string[];
  maxPlanTtlSeconds: number;
  maxBudget: DelegationBudgetConfig;
};

/** Circuit-breaker threshold and auto-approve cooldown window. */
export type DelegationCircuitBreakerConfig = {
  maxBlockedCalls: number;
  autoApproveCooldownHours: number;
};

/** Default settings for drafted plans. */
export type DelegationDefaultsConfig = {
  planTtlSeconds: number;
  approvalTimeoutSeconds: number;
};

import type {
  DelegationGrantConfig,
  DelegationOfflineAuthConfig,
} from './application/ports/DelegationStore';

export type { DelegationGrantConfig, DelegationOfflineAuthConfig };

/**
 * Delegated-run configuration (`aiChat.delegation`).
 *
 * `active` is true when `enabled` is true, Backstage DCR/CIMD endpoints are
 * not enabled, and `offlineAuth.enabled` is true. At plugin init time, a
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
  upperBound: DelegationUpperBoundConfig;
  autoApprove: DelegationAutoApproveConfig;
  circuitBreaker: DelegationCircuitBreakerConfig;
  workflowUiBaseUrl?: string;
  grant?: DelegationGrantConfig;
  offlineAuth?: DelegationOfflineAuthConfig;
};

/** Reads and validates `aiChat.delegation`. */
export function readDelegationConfig(root: Config): DelegationConfig {
  const block = root
    .getOptionalConfig('aiChat')
    ?.getOptionalConfig('delegation');
  const base = disabled();
  if (!block || block.getOptionalBoolean('enabled') !== true) {
    return base;
  }

  const path = 'aiChat.delegation';
  const maxChainsPerUser = readRange(
    block,
    'maxChainsPerUser',
    path,
    DEFAULT_DELEGATION_MAX_CHAINS_PER_USER,
    MIN_CHAINS_PER_USER,
    MAX_CHAINS_PER_USER,
  );
  const maxStepsPerChain = readLimit(
    block,
    'maxStepsPerChain',
    path,
    DEFAULT_DELEGATION_MAX_STEPS_PER_CHAIN,
    1,
    MAX_BUDGET_STEPS,
  );
  const draftTimeoutSeconds = readRange(
    block,
    'draftTimeoutSeconds',
    path,
    DEFAULT_DRAFT_TIMEOUT_SECONDS,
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
    DEFAULT_DELEGATION_PLAN_TTL_SECONDS,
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
          DEFAULT_DELEGATION_APPROVAL_TIMEOUT_SECONDS,
          MIN_APPROVAL_TIMEOUT_SECONDS,
          MAX_APPROVAL_TIMEOUT_SECONDS,
        )
      : DEFAULT_DELEGATION_APPROVAL_TIMEOUT_SECONDS,
  };
  const circuitBreakerBlock = block.getOptionalConfig('circuitBreaker');
  const circuitBreaker: DelegationCircuitBreakerConfig = {
    maxBlockedCalls: circuitBreakerBlock
      ? readRange(
          circuitBreakerBlock,
          'maxBlockedCalls',
          `${path}.circuitBreaker`,
          DEFAULT_DELEGATION_CIRCUIT_BREAKER_MAX_BLOCKED_CALLS,
          MIN_CIRCUIT_BREAKER_CALLS,
          MAX_CIRCUIT_BREAKER_CALLS,
        )
      : DEFAULT_DELEGATION_CIRCUIT_BREAKER_MAX_BLOCKED_CALLS,
    autoApproveCooldownHours: circuitBreakerBlock
      ? readRange(
          circuitBreakerBlock,
          'autoApproveCooldownHours',
          `${path}.circuitBreaker`,
          DEFAULT_DELEGATION_AUTO_APPROVE_COOLDOWN_HOURS,
          MIN_COOLDOWN_HOURS,
          MAX_COOLDOWN_HOURS,
        )
      : DEFAULT_DELEGATION_AUTO_APPROVE_COOLDOWN_HOURS,
  };

  const rawWorkflowUiBaseUrl = block
    .getOptionalString('workflowUiBaseUrl')
    ?.trim();
  if (rawWorkflowUiBaseUrl) {
    assertHttpUrl(rawWorkflowUiBaseUrl, `${path}.workflowUiBaseUrl`);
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

  const dcrEnabled =
    root.getOptionalBoolean(
      'auth.experimentalDynamicClientRegistration.enabled',
    ) === true;
  const cimdEnabled =
    root.getOptionalBoolean('auth.clientIdMetadataDocuments.enabled') ===
      true ||
    root.getOptionalBoolean(
      'auth.experimentalClientIdMetadataDocuments.enabled',
    ) === true;
  if (dcrEnabled || cimdEnabled) {
    return {
      enabled: true,
      active: false,
      disabledReason:
        'aiChat.delegation.enabled is true, but Backstage DCR/CIMD OIDC endpoints are enabled (which allow delegated user tokens to mint tokens without the delegated claim); delegation will remain inactive',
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

function disabled(): DelegationConfig {
  return {
    enabled: false,
    active: false,
    maxChainsPerUser: DEFAULT_DELEGATION_MAX_CHAINS_PER_USER,
    maxStepsPerChain: DEFAULT_DELEGATION_MAX_STEPS_PER_CHAIN,
    draftTimeoutSeconds: DEFAULT_DRAFT_TIMEOUT_SECONDS,
    defaults: {
      planTtlSeconds: DEFAULT_DELEGATION_PLAN_TTL_SECONDS,
      approvalTimeoutSeconds: DEFAULT_DELEGATION_APPROVAL_TIMEOUT_SECONDS,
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
      maxBlockedCalls: DEFAULT_DELEGATION_CIRCUIT_BREAKER_MAX_BLOCKED_CALLS,
      autoApproveCooldownHours: DEFAULT_DELEGATION_AUTO_APPROVE_COOLDOWN_HOURS,
    },
  };
}

function readGrantConfig(
  block: Config | undefined,
  path: string,
): DelegationGrantConfig | undefined {
  if (!block) return undefined;
  const secret = block.getOptionalString('secret')?.trim();
  if (!secret) {
    throw new InputError(`${path}.secret must be a non-empty string`);
  }
  if (Buffer.byteLength(secret, 'utf8') < 32) {
    throw new InputError(`${path}.secret must be at least 32 bytes`);
  }
  const audience =
    block.getOptionalString('audience')?.trim() ||
    DEFAULT_DELEGATION_GRANT_AUDIENCE;
  const action =
    block.getOptionalString('action')?.trim() ||
    DEFAULT_DELEGATION_GRANT_ACTION;
  const ttlSeconds = readRange(
    block,
    'ttlSeconds',
    path,
    DEFAULT_DELEGATION_GRANT_TTL_SECONDS,
    30,
    ASYNC_TASK_GRANT_MAX_TTL_SECONDS,
  );
  return { secret, audience, action, ttlSeconds };
}

function readOfflineAuthConfig(
  block: Config | undefined,
  path: string,
  root: Config,
): DelegationOfflineAuthConfig | undefined {
  if (!block || block.getOptionalBoolean('enabled') !== true) {
    return undefined;
  }
  const { authorizationUrl, tokenUrl } = readOAuthEndpoints(block, path);
  const clientId = requiredString(block, 'clientId', path);
  const clientSecret = requiredString(block, 'clientSecret', path);
  const rawRedirectUri = block.getOptionalString('redirectUri')?.trim();
  const backendBase = root
    .getOptionalString('backend.baseUrl')
    ?.trim()
    ?.replace(/\/+$/, '');
  const redirectUri =
    rawRedirectUri ??
    (backendBase
      ? `${backendBase}/api/ai-chat/delegations/oauth/callback`
      : '');
  if (!redirectUri) {
    throw new InputError(
      `${path}.redirectUri (or backend.baseUrl) is required when ${path}.enabled is true`,
    );
  }
  assertHttpUrl(redirectUri, `${path}.redirectUri`);

  const encryptionKey = readEncryptionKey(block, path);
  const readScopes = readScopeList(
    block,
    'readScopes',
    path,
    DEFAULT_DELEGATION_OFFLINE_READ_SCOPES,
  );
  const writeScopes = readScopeList(
    block,
    'writeScopes',
    path,
    DEFAULT_DELEGATION_OFFLINE_WRITE_SCOPES,
  );
  const ticketTtlSeconds = readRange(
    block,
    'ticketTtlSeconds',
    path,
    DEFAULT_DELEGATION_TICKET_TTL_SECONDS,
    60,
    86_400,
  );
  const timeoutMs = readRange(
    block,
    'timeoutMs',
    path,
    DEFAULT_TOKEN_EXCHANGE_TIMEOUT_MS,
    MIN_TIMEOUT_MS,
    MAX_TIMEOUT_MS,
  );
  const rawReturnBase =
    block.getOptionalString('frontendReturnBaseUrl')?.trim() ??
    root.getOptionalString('app.baseUrl')?.trim();
  if (rawReturnBase) {
    assertHttpUrl(rawReturnBase, `${path}.frontendReturnBaseUrl`);
  }

  return {
    enabled: true,
    authorizationUrl,
    tokenUrl,
    clientId,
    clientSecret,
    redirectUri,
    encryptionKey,
    readScopes,
    writeScopes,
    ticketTtlSeconds,
    timeoutMs,
    ...(rawReturnBase
      ? { frontendReturnBaseUrl: rawReturnBase.replace(/\/+$/, '') }
      : {}),
  };
}

function readOAuthEndpoints(
  block: Config,
  path: string,
): { authorizationUrl: string; tokenUrl: string } {
  const authorizationUrl = block.getOptionalString('authorizationUrl')?.trim();
  const tokenUrl = block.getOptionalString('tokenUrl')?.trim();
  const baseUrl = block.getOptionalString('baseUrl')?.trim();
  const realm = block.getOptionalString('realm')?.trim();

  if ((authorizationUrl || tokenUrl) && (baseUrl || realm)) {
    throw new InputError(
      `${path}.authorizationUrl/${path}.tokenUrl cannot be combined with ${path}.baseUrl or ${path}.realm`,
    );
  }
  if (authorizationUrl || tokenUrl) {
    if (!authorizationUrl || !tokenUrl) {
      throw new InputError(
        `${path}.authorizationUrl and ${path}.tokenUrl must both be set when ${path}.baseUrl/${path}.realm are omitted`,
      );
    }
    assertHttpUrl(authorizationUrl, `${path}.authorizationUrl`);
    assertHttpUrl(tokenUrl, `${path}.tokenUrl`);
    return {
      authorizationUrl: authorizationUrl.replace(/\/+$/, ''),
      tokenUrl: tokenUrl.replace(/\/+$/, ''),
    };
  }
  if (!baseUrl || !realm) {
    throw new InputError(
      `${path}.baseUrl and ${path}.realm (or ${path}.authorizationUrl and ${path}.tokenUrl) are required when ${path}.enabled is true`,
    );
  }
  assertHttpUrl(baseUrl, `${path}.baseUrl`);
  const base = baseUrl.replace(/\/+$/, '');
  const encodedRealm = encodeURIComponent(realm);
  return {
    authorizationUrl: `${base}/realms/${encodedRealm}/protocol/openid-connect/auth`,
    tokenUrl: `${base}/realms/${encodedRealm}/protocol/openid-connect/token`,
  };
}

function readScopeList(
  block: Config,
  key: string,
  path: string,
  defaults: readonly string[],
): string[] {
  const raw = block.getOptionalStringArray(key);
  if (!raw) return [...defaults];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const scope = item.trim();
    if (!scope || /\s/.test(scope)) {
      throw new InputError(
        `${path}.${key} must contain non-empty scope names without whitespace`,
      );
    }
    if (!seen.has(scope)) {
      seen.add(scope);
      out.push(scope);
    }
  }
  return out;
}

function assertHttpUrl(value: string, key: string): void {
  try {
    const { protocol } = new URL(value);
    if (protocol !== 'http:' && protocol !== 'https:') {
      throw new Error('unsupported protocol');
    }
  } catch {
    throw new InputError(`${key} must be an http or https URL`);
  }
}

function requiredString(block: Config, key: string, path: string): string {
  const value = block.getOptionalString(key)?.trim();
  if (!value) {
    throw new InputError(
      `${path}.${key} is required when ${path}.enabled is true`,
    );
  }
  return value;
}

function readEncryptionKey(block: Config, path: string): Buffer {
  const setting = `${path}.encryptionKey`;
  const value = block.getOptionalString('encryptionKey')?.trim();
  if (!value) {
    throw new InputError(`${setting} is required when ${path}.enabled is true`);
  }
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) {
    throw new InputError(`${setting} must be base64 or base64url`);
  }
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const pad =
    normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const key = Buffer.from(normalized + pad, 'base64');
  if (key.length !== 32) {
    throw new InputError(
      `${setting} must decode to 32 bytes, got ${key.length}`,
    );
  }
  return key;
}

function readRange(
  block: Config,
  key: string,
  path: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = block.getOptionalNumber(key);
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new InputError(
      `${path}.${key} must be an integer from ${min} to ${max}`,
    );
  }
  return value;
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

function readToolPatternList(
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

/** Like `readRange`, and also accepts `unlimited`. */
function readLimit(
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

function readBudget(
  block: Config | undefined,
  path: string,
  defaults: DelegationBudgetConfig,
  maxStepsCap: DelegationBudgetLimit,
): DelegationBudgetConfig {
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

function readUpperBound(
  block: Config | undefined,
  path: string,
  maxStepsPerChain: DelegationBudgetLimit,
): DelegationUpperBoundConfig {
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

function readAutoApprove(
  block: Config | undefined,
  path: string,
  maxStepsPerChain: DelegationBudgetLimit,
  upperBoundMaxPlanTtlSeconds: number,
  toolCategories: Record<string, string>,
): DelegationAutoApproveConfig {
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
    if (category && FORBIDDEN_AUTO_APPROVE_CATEGORIES.has(category)) {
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
    if (FORBIDDEN_AUTO_APPROVE_CATEGORIES.has(category)) {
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
