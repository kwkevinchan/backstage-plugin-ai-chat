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
import type { ProviderAuthConfig } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { readNamedEntries, readProvider, readProviderAuth } from './providers';
import { positiveInt } from './readers';

/** Built-in embedding provider id used when `provider` is omitted. */
export const DEFAULT_EMBEDDING_PROVIDER = 'openai-compatible';

const DEFAULT_EMBEDDING_TIMEOUT_SECONDS = 30;
const DEFAULT_EMBEDDING_BATCH_SIZE = 64;

/** One embedding server: `aiChat.embedding`, or an entry of `aiChat.embeddings`. */
export interface EmbeddingSettings {
  /** Named factory; `openai-compatible`, `openai`, `azure`, `google` are built in. */
  provider: string;
  /** Required when `provider` is `openai-compatible` or `azure`. */
  baseUrl?: string;
  apiKey?: string;
  /** Optional OAuth 2.0 `client_credentials` auth (mutually exclusive with `apiKey`). */
  auth?: ProviderAuthConfig;
  model: string;
  dimensions: number;
  sendDimensions: boolean;
  timeoutMs: number;
  batchSize: number;
}

/**
 * One embedding server, at `key` of the `aiChat` section: `embedding`, or
 * `embeddings.<id>`.
 */
export function readEmbedding(config: Config, key: string): EmbeddingSettings {
  const provider = readProvider(config, key, DEFAULT_EMBEDDING_PROVIDER);
  const requiresBaseUrl =
    provider === DEFAULT_EMBEDDING_PROVIDER || provider === 'azure';
  const rawBaseUrl = requiresBaseUrl
    ? config.getString(`${key}.baseUrl`)
    : config.getOptionalString(`${key}.baseUrl`);
  const baseUrl = rawBaseUrl?.trim().replace(/\/+$/, '');
  if (baseUrl !== undefined && !/^https?:\/\//i.test(baseUrl)) {
    throw new InputError(
      `aiChat.${key}.baseUrl must start with http:// or https://`,
    );
  }
  const model = config.getString(`${key}.model`).trim();
  if (!model) {
    throw new InputError(`aiChat.${key}.model must be a non-empty string`);
  }
  const dimensions = config.getNumber(`${key}.dimensions`);
  if (!Number.isInteger(dimensions) || dimensions <= 0) {
    throw new InputError(
      `aiChat.${key}.dimensions must be a positive integer, got ${dimensions}`,
    );
  }
  const apiKey = config.getOptionalString(`${key}.apiKey`);
  const auth = readProviderAuth(config, key, apiKey);
  return {
    provider,
    ...(baseUrl !== undefined && { baseUrl }),
    ...(apiKey !== undefined && { apiKey }),
    ...(auth !== undefined && { auth }),
    model,
    dimensions,
    sendDimensions: config.getOptionalBoolean(`${key}.sendDimensions`) ?? false,
    timeoutMs:
      positiveInt(
        config,
        `${key}.timeoutSeconds`,
        DEFAULT_EMBEDDING_TIMEOUT_SECONDS,
      ) * 1000,
    batchSize: positiveInt(
      config,
      `${key}.batchSize`,
      DEFAULT_EMBEDDING_BATCH_SIZE,
    ),
  };
}

/**
 * `aiChat.embeddings`: named embedding models besides `aiChat.embedding`
 * (`default`).
 */
export function readEmbeddings(config: Config): Map<string, EmbeddingSettings> {
  return readNamedEntries(
    config,
    'embeddings',
    'the embedding default is aiChat.embedding',
    key => readEmbedding(config, key),
  );
}
