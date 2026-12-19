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
import {
  DEFAULT_TOKEN_EXCHANGE_TIMEOUT_MS,
  type TokenExchangeConfig,
} from './tokenExchangeConfig';

export const DEFAULT_DELEGATION_MAX_CHAINS_PER_USER = 2;
export const DEFAULT_DELEGATION_MAX_DEPTH = 2;
export const MAX_DELEGATION_DEPTH = 2;
export const DEFAULT_DELEGATION_MAX_STEPS_PER_CHAIN = 10;
export const MAX_DELEGATION_STEPS_PER_CHAIN = 10;
export const DEFAULT_DELEGATION_RENEWAL_INTERVAL_SECONDS = 600;
export const DEFAULT_DELEGATION_RENEW_BEFORE_IDLE_SECONDS = 900;
export const DEFAULT_BACKSTAGE_TOKEN_BUFFER_SECONDS = 30;
export const DEFAULT_DELEGATION_DISPATCH_INTERVAL_SECONDS = 15;
export const DEFAULT_DELEGATION_PLAN_TTL_SECONDS = 7200;
export const DEFAULT_DELEGATION_UPPER_BOUND_MAX_PLAN_TTL_SECONDS = 28_800;
export const DEFAULT_DELEGATION_AUTO_APPROVE_MAX_PLAN_TTL_SECONDS = 3600;
export const DEFAULT_DELEGATION_CIRCUIT_BREAKER_MAX_BLOCKED_CALLS = 3;
export const DEFAULT_DELEGATION_AUTO_APPROVE_COOLDOWN_HOURS = 24;
export const DEFAULT_DELEGATION_PENDING_ACTION_TTL_SECONDS = 86_400;
/** Keycloak's default SSO Session Max (10 hours). */
export const DEFAULT_DELEGATION_PROACTIVE_SSO_SESSION_MAX_SECONDS = 36_000;

export const DEFAULT_DELEGATION_UPPER_BOUND_BUDGET = {
  maxTotalTokens: 100_000,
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

const MIN_CHAINS_PER_USER = 1;
const MAX_CHAINS_PER_USER = 20;
const MIN_RENEWAL_SECONDS = 30;
const MAX_RENEWAL_SECONDS = 86_400;
const MIN_DISPATCH_INTERVAL_SECONDS = 5;
const MAX_DISPATCH_INTERVAL_SECONDS = 3600;
const MIN_BUFFER_SECONDS = 0;
const MAX_BUFFER_SECONDS = 600;
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 60_000;
const MIN_PLAN_TTL_SECONDS = 60;
const MAX_PLAN_TTL_SECONDS = 86_400;
const MIN_PENDING_ACTION_TTL_SECONDS = 60;
const MAX_PENDING_ACTION_TTL_SECONDS = 604_800;
const MIN_SSO_SESSION_MAX_SECONDS = 300;
const MAX_SSO_SESSION_MAX_SECONDS = 2_592_000;
const MIN_CIRCUIT_BREAKER_CALLS = 1;
const MAX_CIRCUIT_BREAKER_CALLS = 100;
const MIN_COOLDOWN_HOURS = 1;
const MAX_COOLDOWN_HOURS = 720;
const MAX_BUDGET_TOKENS = 10_000_000;
const MAX_BUDGET_TOOL_CALLS = 1000;
const MAX_BUDGET_WALL_CLOCK_SECONDS = 86_400;

/**
 * Dedicated OAuth 2.0 Token Exchange client for delegated runs. Must use a
 * different `clientId` and `encryptionKey` from `aiChat.tokenExchange` so
 * revoking a delegation cannot invalidate orchestrator tickets in the same SSO
 * session.
 */
export type DelegationTokenExchangeConfig = {
  tokenUrl: string;
  revocationUrl: string;
  clientId: string;
  clientSecret: string;
  audience: string;
  /** 32-byte key used for direct JWE (`A256GCM`) refresh-token storage. */
  encryptionKey: Buffer;
  timeoutMs: number;
};

/** Optional dedicated client or narrow scopes for sub-delegation exchanges. */
export type DelegationSubDelegationConfig = {
  clientId?: string;
  clientSecret?: string;
  audience?: string;
  scopes: string[];
};

/** Background refresh-token renewal settings. */
export type DelegationRenewalConfig = {
  intervalSeconds: number;
  renewBeforeIdleSeconds: number;
};

/** Budget caps shared by a delegation chain. */
export type DelegationBudgetConfig = {
  maxTotalTokens: number;
  maxToolCalls: number;
  maxSteps: number;
  maxWallClockSeconds: number;
};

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

/** Default settings for drafted plans and pending actions. */
export type DelegationDefaultsConfig = {
  planTtlSeconds: number;
};

/** Pending action expiry settings. */
export type DelegationPendingActionsConfig = {
  ttlSeconds: number;
};

/**
 * Proactive report settings. When enabled, a task dispatched from a
 * user-present request also issues a fixed one-step delegation that lets the
 * assistant report the task's result once it ends.
 */
export type DelegationProactiveReportConfig = {
  enabled: boolean;
  /**
   * The identity provider's SSO Session Max for the signed-in user. A
   * proactive grant never outlives it.
   */
  ssoSessionMaxSeconds: number;
};

/** Delegation scheduler dispatch interval settings. */
export type DelegationSchedulerConfig = {
  dispatchIntervalSeconds: number;
};

/**
 * Delegated-run configuration (`aiChat.delegation`).
 *
 * `active` is true only when `enabled` is true, `aiChat.tokenExchange.enabled`
 * is true, and `aiChat.delegation.tokenExchange` is configured with an
 * independent `clientId` and `encryptionKey`. When `enabled` is true but any
 * prerequisite is missing or shared, `active` is false and `disabledReason`
 * explains why (without secrets) so startup logs a warning and keeps
 * delegation inactive.
 */
export type DelegationConfig = {
  enabled: boolean;
  active: boolean;
  disabledReason?: string;
  maxChainsPerUser: number;
  maxDepth: number;
  maxStepsPerChain: number;
  tokenExchange?: DelegationTokenExchangeConfig;
  subDelegation: DelegationSubDelegationConfig;
  renewal: DelegationRenewalConfig;
  scheduler: DelegationSchedulerConfig;
  backstageTokenBufferSeconds: number;
  defaults: DelegationDefaultsConfig;
  toolCategories: Record<string, string>;
  deny: string[];
  upperBound: DelegationUpperBoundConfig;
  autoApprove: DelegationAutoApproveConfig;
  circuitBreaker: DelegationCircuitBreakerConfig;
  pendingActions: DelegationPendingActionsConfig;
  proactiveReport: DelegationProactiveReportConfig;
};

/** Reads and validates `aiChat.delegation`. */
export function readDelegationConfig(
  root: Config,
  orchestratorTokenExchange: TokenExchangeConfig,
): DelegationConfig {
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
  const maxDepth = readRange(
    block,
    'maxDepth',
    path,
    DEFAULT_DELEGATION_MAX_DEPTH,
    1,
    MAX_DELEGATION_DEPTH,
  );
  const maxStepsPerChain = readRange(
    block,
    'maxStepsPerChain',
    path,
    DEFAULT_DELEGATION_MAX_STEPS_PER_CHAIN,
    1,
    MAX_DELEGATION_STEPS_PER_CHAIN,
  );
  const renewalBlock = block.getOptionalConfig('renewal');
  const renewal: DelegationRenewalConfig = {
    intervalSeconds: renewalBlock
      ? readRange(
          renewalBlock,
          'intervalSeconds',
          `${path}.renewal`,
          DEFAULT_DELEGATION_RENEWAL_INTERVAL_SECONDS,
          MIN_RENEWAL_SECONDS,
          MAX_RENEWAL_SECONDS,
        )
      : DEFAULT_DELEGATION_RENEWAL_INTERVAL_SECONDS,
    renewBeforeIdleSeconds: renewalBlock
      ? readRange(
          renewalBlock,
          'renewBeforeIdleSeconds',
          `${path}.renewal`,
          DEFAULT_DELEGATION_RENEW_BEFORE_IDLE_SECONDS,
          MIN_RENEWAL_SECONDS,
          MAX_RENEWAL_SECONDS,
        )
      : DEFAULT_DELEGATION_RENEW_BEFORE_IDLE_SECONDS,
  };
  const schedulerBlock = block.getOptionalConfig('scheduler');
  const scheduler: DelegationSchedulerConfig = {
    dispatchIntervalSeconds: schedulerBlock
      ? readRange(
          schedulerBlock,
          'dispatchIntervalSeconds',
          `${path}.scheduler`,
          DEFAULT_DELEGATION_DISPATCH_INTERVAL_SECONDS,
          MIN_DISPATCH_INTERVAL_SECONDS,
          MAX_DISPATCH_INTERVAL_SECONDS,
        )
      : DEFAULT_DELEGATION_DISPATCH_INTERVAL_SECONDS,
  };
  const backstageTokenBufferSeconds = readRange(
    block,
    'backstageTokenBufferSeconds',
    path,
    DEFAULT_BACKSTAGE_TOKEN_BUFFER_SECONDS,
    MIN_BUFFER_SECONDS,
    MAX_BUFFER_SECONDS,
  );
  const subDelegation = readSubDelegation(
    block.getOptionalConfig('subDelegation'),
  );
  const toolCategories = readToolCategories(
    block.getOptionalConfig('toolCategories'),
    `${path}.toolCategories`,
  );
  const deny = readToolPatternList(block, 'deny', path, {
    allowWildcard: true,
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
  const pendingActionsBlock = block.getOptionalConfig('pendingActions');
  const pendingActions: DelegationPendingActionsConfig = {
    ttlSeconds: pendingActionsBlock
      ? readRange(
          pendingActionsBlock,
          'ttlSeconds',
          `${path}.pendingActions`,
          DEFAULT_DELEGATION_PENDING_ACTION_TTL_SECONDS,
          MIN_PENDING_ACTION_TTL_SECONDS,
          MAX_PENDING_ACTION_TTL_SECONDS,
        )
      : DEFAULT_DELEGATION_PENDING_ACTION_TTL_SECONDS,
  };

  const proactiveBlock = block.getOptionalConfig('proactiveReport');
  const proactiveReport: DelegationProactiveReportConfig = {
    enabled: proactiveBlock?.getOptionalBoolean('enabled') === true,
    ssoSessionMaxSeconds: proactiveBlock
      ? readRange(
          proactiveBlock,
          'ssoSessionMaxSeconds',
          `${path}.proactiveReport`,
          DEFAULT_DELEGATION_PROACTIVE_SSO_SESSION_MAX_SECONDS,
          MIN_SSO_SESSION_MAX_SECONDS,
          MAX_SSO_SESSION_MAX_SECONDS,
        )
      : DEFAULT_DELEGATION_PROACTIVE_SSO_SESSION_MAX_SECONDS,
  };

  const shared = {
    maxChainsPerUser,
    maxDepth,
    maxStepsPerChain,
    subDelegation,
    renewal,
    scheduler,
    backstageTokenBufferSeconds,
    defaults,
    toolCategories,
    deny,
    upperBound,
    autoApprove,
    circuitBreaker,
    pendingActions,
    proactiveReport,
  };

  const inactive = (disabledReason: string): DelegationConfig => ({
    enabled: true,
    active: false,
    disabledReason,
    ...shared,
  });

  if (!orchestratorTokenExchange.enabled) {
    return inactive(
      'aiChat.delegation.enabled is true, but aiChat.tokenExchange.enabled is false; delegation will remain inactive',
    );
  }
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
    return inactive(
      'aiChat.delegation.enabled is true, but Backstage DCR/CIMD OIDC endpoints are enabled (which allow delegated user tokens to mint tokens without the delegated claim); delegation will remain inactive',
    );
  }

  const exchangeBlock = block.getOptionalConfig('tokenExchange');
  if (!exchangeBlock) {
    return inactive(
      'aiChat.delegation.enabled is true, but aiChat.delegation.tokenExchange is not configured; delegation will remain inactive',
    );
  }

  const rawClientId = exchangeBlock.getOptionalString('clientId')?.trim();
  if (
    rawClientId &&
    orchestratorTokenExchange.clientId &&
    rawClientId === orchestratorTokenExchange.clientId
  ) {
    return inactive(
      'aiChat.delegation.tokenExchange.clientId must differ from aiChat.tokenExchange.clientId; delegation will remain inactive',
    );
  }

  if (
    subDelegation.clientId &&
    orchestratorTokenExchange.clientId &&
    subDelegation.clientId === orchestratorTokenExchange.clientId
  ) {
    return inactive(
      'aiChat.delegation.subDelegation.clientId must differ from aiChat.tokenExchange.clientId; delegation will remain inactive',
    );
  }

  const exchangePath = `${path}.tokenExchange`;
  const tokenUrl = readTokenUrl(exchangeBlock, exchangePath);
  const revocationUrl = readRevocationUrl(
    exchangeBlock,
    exchangePath,
    tokenUrl,
  );
  const clientId = requiredString(exchangeBlock, 'clientId', exchangePath);
  const clientSecret = requiredString(
    exchangeBlock,
    'clientSecret',
    exchangePath,
  );
  const audience = requiredString(exchangeBlock, 'audience', exchangePath);
  const encryptionKey = readEncryptionKey(exchangeBlock, exchangePath);
  const timeoutMs = readRange(
    exchangeBlock,
    'timeoutMs',
    exchangePath,
    DEFAULT_TOKEN_EXCHANGE_TIMEOUT_MS,
    MIN_TIMEOUT_MS,
    MAX_TIMEOUT_MS,
  );

  if (
    orchestratorTokenExchange.encryptionKey &&
    encryptionKey.equals(orchestratorTokenExchange.encryptionKey)
  ) {
    return inactive(
      'aiChat.delegation.tokenExchange.encryptionKey must differ from aiChat.tokenExchange.encryptionKey; delegation will remain inactive',
    );
  }

  return {
    enabled: true,
    active: true,
    ...shared,
    tokenExchange: {
      tokenUrl,
      revocationUrl,
      clientId,
      clientSecret,
      audience,
      encryptionKey,
      timeoutMs,
    },
  };
}

function disabled(): DelegationConfig {
  return {
    enabled: false,
    active: false,
    maxChainsPerUser: DEFAULT_DELEGATION_MAX_CHAINS_PER_USER,
    maxDepth: DEFAULT_DELEGATION_MAX_DEPTH,
    maxStepsPerChain: DEFAULT_DELEGATION_MAX_STEPS_PER_CHAIN,
    subDelegation: { scopes: [] },
    renewal: {
      intervalSeconds: DEFAULT_DELEGATION_RENEWAL_INTERVAL_SECONDS,
      renewBeforeIdleSeconds: DEFAULT_DELEGATION_RENEW_BEFORE_IDLE_SECONDS,
    },
    scheduler: {
      dispatchIntervalSeconds: DEFAULT_DELEGATION_DISPATCH_INTERVAL_SECONDS,
    },
    backstageTokenBufferSeconds: DEFAULT_BACKSTAGE_TOKEN_BUFFER_SECONDS,
    defaults: {
      planTtlSeconds: DEFAULT_DELEGATION_PLAN_TTL_SECONDS,
    },
    toolCategories: {},
    deny: [],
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
    pendingActions: {
      ttlSeconds: DEFAULT_DELEGATION_PENDING_ACTION_TTL_SECONDS,
    },
    proactiveReport: {
      enabled: false,
      ssoSessionMaxSeconds:
        DEFAULT_DELEGATION_PROACTIVE_SSO_SESSION_MAX_SECONDS,
    },
  };
}

function readSubDelegation(
  block: Config | undefined,
): DelegationSubDelegationConfig {
  if (!block) {
    return { scopes: [] };
  }
  const path = 'aiChat.delegation.subDelegation';
  const clientId = block.getOptionalString('clientId')?.trim();
  const clientSecret = block.getOptionalString('clientSecret')?.trim();
  const audience = block.getOptionalString('audience')?.trim();
  const hasAnyClientField = Boolean(clientId || clientSecret || audience);
  if (hasAnyClientField && (!clientId || !clientSecret || !audience)) {
    throw new InputError(
      `${path}.clientId, ${path}.clientSecret, and ${path}.audience must all be set together`,
    );
  }
  const rawScopes = block.getOptionalStringArray('scopes') ?? [];
  const scopes: string[] = [];
  for (const raw of rawScopes) {
    const scope = raw.trim();
    if (!scope || /\s/.test(scope)) {
      throw new InputError(
        `${path}.scopes must contain non-empty scope names without whitespace`,
      );
    }
    scopes.push(scope);
  }
  return {
    ...(clientId ? { clientId, clientSecret, audience } : {}),
    scopes,
  };
}

function readTokenUrl(block: Config, path: string): string {
  const tokenUrl = block.getOptionalString('tokenUrl')?.trim();
  const baseUrl = block.getOptionalString('baseUrl')?.trim();
  const realm = block.getOptionalString('realm')?.trim();
  if (tokenUrl && (baseUrl || realm)) {
    throw new InputError(
      `${path}.tokenUrl cannot be combined with ${path}.baseUrl or ${path}.realm`,
    );
  }
  if (tokenUrl) {
    assertHttpUrl(tokenUrl, `${path}.tokenUrl`);
    return tokenUrl.replace(/\/+$/, '');
  }
  if (!baseUrl || !realm) {
    throw new InputError(
      `${path}.tokenUrl or both ${path}.baseUrl and ${path}.realm are required when aiChat.delegation.enabled is true`,
    );
  }
  assertHttpUrl(baseUrl, `${path}.baseUrl`);
  const base = baseUrl.replace(/\/+$/, '');
  return `${base}/realms/${encodeURIComponent(
    realm,
  )}/protocol/openid-connect/token`;
}

function readRevocationUrl(
  block: Config,
  path: string,
  tokenUrl: string,
): string {
  const explicit = block.getOptionalString('revocationUrl')?.trim();
  if (explicit) {
    assertHttpUrl(explicit, `${path}.revocationUrl`);
    return explicit.replace(/\/+$/, '');
  }
  if (tokenUrl.endsWith('/token')) {
    return `${tokenUrl.slice(0, -'/token'.length)}/revoke`;
  }
  throw new InputError(
    `${path}.revocationUrl is required when ${path}.tokenUrl does not end with /token`,
  );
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
      `${path}.${key} is required when aiChat.delegation.enabled is true`,
    );
  }
  return value;
}

function readEncryptionKey(block: Config, path: string): Buffer {
  const setting = `${path}.encryptionKey`;
  const value = block.getOptionalString('encryptionKey')?.trim();
  if (!value) {
    throw new InputError(
      `${setting} is required when aiChat.delegation.enabled is true`,
    );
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

function readBudget(
  block: Config | undefined,
  path: string,
  defaults: DelegationBudgetConfig,
  maxStepsCap: number,
): DelegationBudgetConfig {
  const defaultMaxSteps = Math.min(defaults.maxSteps, maxStepsCap);
  if (!block) {
    return { ...defaults, maxSteps: defaultMaxSteps };
  }
  return {
    maxTotalTokens: readRange(
      block,
      'maxTotalTokens',
      path,
      defaults.maxTotalTokens,
      1,
      MAX_BUDGET_TOKENS,
    ),
    maxToolCalls: readRange(
      block,
      'maxToolCalls',
      path,
      defaults.maxToolCalls,
      1,
      MAX_BUDGET_TOOL_CALLS,
    ),
    maxSteps: readRange(
      block,
      'maxSteps',
      path,
      defaultMaxSteps,
      1,
      maxStepsCap,
    ),
    maxWallClockSeconds: readRange(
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
  maxStepsPerChain: number,
): DelegationUpperBoundConfig {
  if (!block) {
    return {
      allowedTools: [],
      directWriteTools: [],
      maxPlanTtlSeconds: DEFAULT_DELEGATION_UPPER_BOUND_MAX_PLAN_TTL_SECONDS,
      budget: {
        ...DEFAULT_DELEGATION_UPPER_BOUND_BUDGET,
        maxSteps: Math.min(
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
  return {
    allowedTools,
    directWriteTools,
    maxPlanTtlSeconds,
    budget,
  };
}

function readAutoApprove(
  block: Config | undefined,
  path: string,
  maxStepsPerChain: number,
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
        maxSteps: Math.min(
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
        `${path}.allowedTools cannot include tool "${toolId}" with forbidden category "${category}"`,
      );
    }
  }

  for (const toolId of directWriteTools) {
    const category = toolCategories[toolId];
    if (!category) {
      throw new InputError(
        `${path}.directWriteTools cannot include untagged write tool "${toolId}"; assign an allowed category in aiChat.delegation.toolCategories`,
      );
    }
    if (FORBIDDEN_AUTO_APPROVE_CATEGORIES.has(category)) {
      throw new InputError(
        `${path}.directWriteTools cannot include tool "${toolId}" with forbidden category "${category}"`,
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
  return {
    allowedTools,
    directWriteTools,
    maxPlanTtlSeconds,
    maxBudget,
  };
}
