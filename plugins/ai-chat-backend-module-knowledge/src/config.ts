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

import type { RootConfigService } from '@backstage/backend-plugin-api';
import {
  readProviderAuthConfig,
  type ProviderAuthConfig,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { DEFAULT_MAX_SECTION_CHARS } from './adapters/backstage/actions';
import { DEFAULT_CHUNK_TOKEN_LIMIT } from './domain/chunking';
import { DEFAULT_STRONG_SIGNAL_RATIO } from './domain/ranking';

const DEFAULT_SYNC_INTERVAL_SECONDS = 300;
const DEFAULT_TOP_N = 20;
const DEFAULT_EMBEDDING_TIMEOUT_SECONDS = 30;

type KnowledgeEmbeddingConfig =
  | { kind: 'managed'; embeddingId?: string; dimensions: number }
  | {
      kind: 'inline';
      baseUrl: string;
      model: string;
      dimensions: number;
      sendDimensions: boolean;
      apiKey?: string;
      auth?: ProviderAuthConfig;
      timeoutSeconds: number;
    };

type KnowledgeModuleConfig = {
  syncIntervalSeconds: number;
  strongSignalRatio: number;
  topN: number;
  chunkTokenLimit: number;
  maxSectionChars: number;
  /** Omitted: full-text search only. */
  embedding?: KnowledgeEmbeddingConfig;
};

function readPositiveInt(
  value: number | undefined,
  defaultValue: number,
  key: string,
): number {
  if (value === undefined) return defaultValue;
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(
      `Invalid config ${key}: expected a positive integer, got ${value}`,
    );
  }
  return value;
}

function readPositiveNumber(
  value: number | undefined,
  defaultValue: number,
  key: string,
): number {
  if (value === undefined) return defaultValue;
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(
      `Invalid config ${key}: expected a positive number, got ${value}`,
    );
  }
  return value;
}

/** Reads the embedding that `ai-chat-backend` manages under `aiChat`. */
function readManagedEmbedding(
  rootConfig: RootConfigService,
  embeddingId?: string,
): KnowledgeEmbeddingConfig {
  const targetKey =
    !embeddingId || embeddingId === 'default'
      ? 'aiChat.embedding'
      : `aiChat.embeddings.${embeddingId}`;
  const targetConfig = rootConfig.getOptionalConfig(targetKey);
  if (!targetConfig) {
    throw new Error(
      `Invalid config aiChat.knowledge: referenced embedding "${
        embeddingId ?? 'default'
      }" is not defined at ${targetKey}`,
    );
  }
  const dimensions = readPositiveInt(
    targetConfig.getNumber('dimensions'),
    0,
    `${targetKey}.dimensions`,
  );
  return {
    kind: 'managed',
    ...(embeddingId !== undefined && { embeddingId }),
    dimensions,
  };
}

function readEmbeddingConfig(
  rootConfig: RootConfigService,
): KnowledgeEmbeddingConfig | undefined {
  const knowledgeConfig = rootConfig.getOptionalConfig('aiChat.knowledge');
  const rawTopEmbeddingId = knowledgeConfig?.getOptionalString('embeddingId');
  const topEmbeddingId = rawTopEmbeddingId?.trim();
  if (rawTopEmbeddingId !== undefined && !topEmbeddingId) {
    throw new Error(
      'Invalid config aiChat.knowledge.embeddingId: must be a non-empty string',
    );
  }

  const embeddingConfig = knowledgeConfig?.getOptionalConfig('embedding');
  const managedDefaultEmbedding =
    rootConfig.getOptionalConfig('aiChat.embedding');

  if (!embeddingConfig) {
    if (topEmbeddingId !== undefined) {
      return readManagedEmbedding(rootConfig, topEmbeddingId);
    }
    return managedDefaultEmbedding
      ? readManagedEmbedding(rootConfig)
      : undefined;
  }

  const rawNestedId = embeddingConfig.getOptionalString('embeddingId');
  const nestedEmbeddingId = rawNestedId?.trim();
  if (rawNestedId !== undefined && !nestedEmbeddingId) {
    throw new Error(
      'Invalid config aiChat.knowledge.embedding.embeddingId: must be a non-empty string',
    );
  }
  if (topEmbeddingId && nestedEmbeddingId) {
    throw new Error(
      'Invalid config aiChat.knowledge: cannot set both embeddingId and embedding.embeddingId',
    );
  }
  const resolvedId = topEmbeddingId ?? nestedEmbeddingId;
  const rawBaseUrl = embeddingConfig.getOptionalString('baseUrl');
  const rawModel = embeddingConfig.getOptionalString('model');
  const rawDimensions = embeddingConfig.getOptionalNumber('dimensions');
  const apiKey = embeddingConfig.getOptionalString('apiKey');
  const providerAuth = readProviderAuthConfig(
    embeddingConfig,
    'aiChat.knowledge.embedding',
    apiKey,
  );
  const hasInline = Boolean(
    rawBaseUrl !== undefined ||
      rawModel !== undefined ||
      rawDimensions !== undefined ||
      apiKey !== undefined ||
      providerAuth !== undefined,
  );
  if (resolvedId !== undefined && hasInline) {
    throw new Error(
      'Invalid config aiChat.knowledge.embedding: cannot combine embeddingId with inline baseUrl/model/dimensions/apiKey/auth',
    );
  }
  if (resolvedId !== undefined || !hasInline) {
    return readManagedEmbedding(rootConfig, resolvedId);
  }

  const baseUrl = (rawBaseUrl ?? '').trim();
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new Error(
      'Invalid config aiChat.knowledge.embedding.baseUrl: must start with http:// or https://',
    );
  }
  const model = (rawModel ?? '').trim();
  if (!model) {
    throw new Error(
      'Invalid config aiChat.knowledge.embedding.model: must be a non-empty string',
    );
  }
  const dimensions = readPositiveInt(
    embeddingConfig.getNumber('dimensions'),
    0,
    'aiChat.knowledge.embedding.dimensions',
  );
  const sendDimensions =
    embeddingConfig.getOptionalBoolean('sendDimensions') ?? false;
  const timeoutSeconds = readPositiveInt(
    embeddingConfig.getOptionalNumber('timeoutSeconds'),
    DEFAULT_EMBEDDING_TIMEOUT_SECONDS,
    'aiChat.knowledge.embedding.timeoutSeconds',
  );

  return {
    kind: 'inline',
    baseUrl,
    model,
    dimensions,
    sendDimensions,
    apiKey,
    ...(providerAuth !== undefined && { auth: providerAuth }),
    timeoutSeconds,
  };
}

export function readKnowledgeModuleConfig(
  rootConfig: RootConfigService,
): KnowledgeModuleConfig {
  const knowledgeConfig = rootConfig.getOptionalConfig('aiChat.knowledge');
  const syncIntervalSeconds = readPositiveInt(
    knowledgeConfig?.getOptionalNumber('syncIntervalSeconds'),
    DEFAULT_SYNC_INTERVAL_SECONDS,
    'aiChat.knowledge.syncIntervalSeconds',
  );
  const strongSignalRatio = readPositiveNumber(
    knowledgeConfig?.getOptionalNumber('strongSignalRatio'),
    DEFAULT_STRONG_SIGNAL_RATIO,
    'aiChat.knowledge.strongSignalRatio',
  );
  const topN = readPositiveInt(
    knowledgeConfig?.getOptionalNumber('topN'),
    DEFAULT_TOP_N,
    'aiChat.knowledge.topN',
  );
  const chunkTokenLimit = readPositiveInt(
    knowledgeConfig?.getOptionalNumber('chunkTokenLimit'),
    DEFAULT_CHUNK_TOKEN_LIMIT,
    'aiChat.knowledge.chunkTokenLimit',
  );
  const maxSectionChars = readPositiveInt(
    knowledgeConfig?.getOptionalNumber('maxSectionChars'),
    DEFAULT_MAX_SECTION_CHARS,
    'aiChat.knowledge.maxSectionChars',
  );

  return {
    syncIntervalSeconds,
    strongSignalRatio,
    topN,
    chunkTokenLimit,
    maxSectionChars,
    embedding: readEmbeddingConfig(rootConfig),
  };
}
