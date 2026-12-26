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
import { readEncryptionKey, readRange, requiredString } from './readers';

const DEFAULT_TICKET_TTL_SECONDS = 300;
export const DEFAULT_TOKEN_EXCHANGE_TIMEOUT_MS = 10_000;
const DEFAULT_TEMPORAL_PLUGIN_ID = 'temporal';
const DEFAULT_REAUTH_SIGNAL = 'reauth';

const MIN_TICKET_TTL_SECONDS = 60;
const MAX_TICKET_TTL_SECONDS = 86_400;
export const MIN_TIMEOUT_MS = 1000;
export const MAX_TIMEOUT_MS = 60_000;
const PLUGIN_ID = /^[a-z][a-z0-9-]{0,62}$/;

/**
 * Global token exchange. Off unless `aiChat.tokenExchange.enabled` is true.
 * The per-source HMAC grant stays on `humanIdentity` and is unrelated.
 */
export type TokenExchangeConfig = {
  enabled: boolean;
  /** Set only when `enabled` is true. */
  tokenUrl?: string;
  clientId?: string;
  clientSecret?: string;
  audience?: string;
  /** 32-byte key. Present only when `enabled` is true. */
  encryptionKey?: Buffer;
  ticketTtlSeconds: number;
  timeoutMs: number;
  temporalPluginId: string;
  reauthSignal: string;
};

/** Reads `aiChat.tokenExchange`. A missing block is off and needs no secrets. */
export function readTokenExchange(root: Config): TokenExchangeConfig {
  const block = root
    .getOptionalConfig('aiChat')
    ?.getOptionalConfig('tokenExchange');
  const defaults = disabled();
  if (!block || block.getOptionalBoolean('enabled') !== true) {
    return defaults;
  }
  const path = 'aiChat.tokenExchange';
  return {
    enabled: true,
    tokenUrl: readTokenUrl(block, path),
    clientId: requiredString(block, 'clientId', path),
    clientSecret: requiredString(block, 'clientSecret', path),
    audience: requiredString(block, 'audience', path),
    encryptionKey: readEncryptionKey(block, path),
    ticketTtlSeconds: readRange(
      block,
      'ticketTtlSeconds',
      path,
      defaults.ticketTtlSeconds,
      MIN_TICKET_TTL_SECONDS,
      MAX_TICKET_TTL_SECONDS,
    ),
    timeoutMs: readRange(
      block,
      'timeoutMs',
      path,
      defaults.timeoutMs,
      MIN_TIMEOUT_MS,
      MAX_TIMEOUT_MS,
    ),
    temporalPluginId: readPluginId(block, path),
    reauthSignal: readSignalName(block, path),
  };
}

function disabled(): TokenExchangeConfig {
  return {
    enabled: false,
    ticketTtlSeconds: DEFAULT_TICKET_TTL_SECONDS,
    timeoutMs: DEFAULT_TOKEN_EXCHANGE_TIMEOUT_MS,
    temporalPluginId: DEFAULT_TEMPORAL_PLUGIN_ID,
    reauthSignal: DEFAULT_REAUTH_SIGNAL,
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
  if (tokenUrl) return tokenUrl.replace(/\/+$/, '');
  if (!baseUrl || !realm) {
    throw new InputError(
      `${path}.tokenUrl or both ${path}.baseUrl and ${path}.realm are required when ${path}.enabled is true`,
    );
  }
  const base = baseUrl.replace(/\/+$/, '');
  return `${base}/realms/${encodeURIComponent(
    realm,
  )}/protocol/openid-connect/token`;
}

function readPluginId(block: Config, path: string): string {
  const value = block.getOptionalString('temporalPluginId')?.trim();
  if (!value) return DEFAULT_TEMPORAL_PLUGIN_ID;
  if (!PLUGIN_ID.test(value)) {
    throw new InputError(
      `${path}.temporalPluginId must be a plugin id of lowercase letters, digits and "-"`,
    );
  }
  return value;
}

function readSignalName(block: Config, path: string): string {
  const value = block.getOptionalString('reauthSignal')?.trim();
  if (!value) return DEFAULT_REAUTH_SIGNAL;
  if (value.length > 200 || !/^[A-Za-z0-9_.:-]+$/.test(value)) {
    throw new InputError(
      `${path}.reauthSignal must be 1 to 200 characters of letters, digits, ":", "_", "-" and "."`,
    );
  }
  return value;
}
