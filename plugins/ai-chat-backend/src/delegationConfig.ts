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

const MIN_CHAINS_PER_USER = 1;
const MAX_CHAINS_PER_USER = 20;
const MIN_RENEWAL_SECONDS = 30;
const MAX_RENEWAL_SECONDS = 86_400;
const MIN_BUFFER_SECONDS = 0;
const MAX_BUFFER_SECONDS = 600;
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 60_000;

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
  backstageTokenBufferSeconds: number;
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

  const inactive = (disabledReason: string): DelegationConfig => ({
    enabled: true,
    active: false,
    disabledReason,
    maxChainsPerUser,
    maxDepth,
    maxStepsPerChain,
    subDelegation,
    renewal,
    backstageTokenBufferSeconds,
  });

  if (!orchestratorTokenExchange.enabled) {
    return inactive(
      'aiChat.delegation.enabled is true, but aiChat.tokenExchange.enabled is false; delegation will remain inactive',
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
    maxChainsPerUser,
    maxDepth,
    maxStepsPerChain,
    tokenExchange: {
      tokenUrl,
      revocationUrl,
      clientId,
      clientSecret,
      audience,
      encryptionKey,
      timeoutMs,
    },
    subDelegation,
    renewal,
    backstageTokenBufferSeconds,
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
    backstageTokenBufferSeconds: DEFAULT_BACKSTAGE_TOKEN_BUFFER_SECONDS,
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
