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
  LoggerService,
  RootConfigService,
} from '@backstage/backend-plugin-api';
import {
  readProviderAuthConfig,
  type ProviderAuthConfig,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { DEFAULT_MODEL_TIMEOUT_SECONDS } from './adapters/model/textGenerators';
import { normalizeExtractionInstructions } from './application/extraction/prompt';
import { DEFAULT_ORGANIZE_TIMEOUT_SECONDS } from './application/organizeMemories';
import {
  DEFAULT_CORE_MAX_CHARS,
  DEFAULT_SHORT_TERM_SEARCH_LIMIT,
  normalizeMemoryNotice,
} from './domain/injection';
import {
  DEFAULT_MAX_MEMORIES_PER_USER,
  DEFAULT_PROMOTION_THRESHOLD,
  DEFAULT_SHORT_TERM_TTL_DAYS,
} from './domain/memory';

const DEFAULT_EXTRACTION_INTERVAL_SECONDS = 60;
const DEFAULT_EMBEDDING_TIMEOUT_SECONDS = 30;

/** @public */
export type MemoryExtractionModelConfig =
  | {
      kind: 'managed';
      modelId?: string;
      timeoutSeconds: number;
    }
  | {
      kind: 'inline';
      baseUrl: string;
      model: string;
      apiKey?: string;
      auth?: ProviderAuthConfig;
      timeoutSeconds: number;
    };

/** @public */
export type MemoryEmbeddingConfig =
  | {
      kind: 'managed';
      embeddingId?: string;
      dimensions: number;
    }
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

/** @public */
export interface MemoryModuleConfig {
  maxMemoriesPerUser: number;
  shortTermTtlDays: number;
  promotionThreshold: number;
  coreMaxChars: number;
  shortTermSearchLimit: number;
  extractionIntervalSeconds: number;
  organizeTimeoutSeconds: number;
  personalNotice?: string | false;
  repositoryNotice?: string | false;
  extractionInstructions?: string;
  extractionPrompt?: string;
  extractionModel?: MemoryExtractionModelConfig;
  embedding?: MemoryEmbeddingConfig;
}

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

function readNoticeOption(
  memConfig: RootConfigService | undefined,
  key: 'personalNotice' | 'repositoryNotice',
): string | false | undefined {
  const raw = memConfig?.getOptional(key);
  if (raw === undefined || raw === true) return undefined;
  if (raw === false) return false;
  if (typeof raw !== 'string') {
    throw new Error(
      `Invalid config aiChat.memory.${key}: must be a string or boolean`,
    );
  }
  const trimmed = raw.trim();
  if (/^(?:true|false)$/i.test(trimmed)) {
    throw new Error(
      `Invalid config aiChat.memory.${key}: must be a boolean (${trimmed.toLowerCase()}), not the string "${trimmed}"`,
    );
  }
  return normalizeMemoryNotice(raw, `config aiChat.memory.${key}`);
}

function readManagedMemoryEmbedding(
  rootConfig: RootConfigService,
  embeddingId?: string,
): MemoryEmbeddingConfig {
  const targetKey =
    !embeddingId || embeddingId === 'default'
      ? 'aiChat.embedding'
      : `aiChat.embeddings.${embeddingId}`;
  const targetConfig = rootConfig.getOptionalConfig(targetKey);
  if (!targetConfig) {
    throw new Error(
      `Invalid config aiChat.memory.embedding: referenced embedding "${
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

function readMemoryEmbeddingConfig(
  rootConfig: RootConfigService,
  memConfig: RootConfigService | undefined,
): MemoryEmbeddingConfig | undefined {
  const embeddingConfig = memConfig?.getOptionalConfig('embedding');
  if (!embeddingConfig) return undefined;

  const rawEmbeddingId = embeddingConfig.getOptionalString('embeddingId');
  const embeddingId = rawEmbeddingId?.trim();
  if (rawEmbeddingId !== undefined && !embeddingId) {
    throw new Error(
      'Invalid config aiChat.memory.embedding.embeddingId: must be a non-empty string',
    );
  }

  const rawBaseUrl = embeddingConfig.getOptionalString('baseUrl');
  const rawModel = embeddingConfig.getOptionalString('model');
  const rawDimensions = embeddingConfig.getOptionalNumber('dimensions');
  const apiKey = embeddingConfig.getOptionalString('apiKey');
  const auth = readProviderAuthConfig(
    embeddingConfig,
    'aiChat.memory.embedding',
    apiKey,
  );
  const hasInline = Boolean(
    rawBaseUrl !== undefined ||
      rawModel !== undefined ||
      rawDimensions !== undefined ||
      apiKey !== undefined ||
      auth !== undefined,
  );

  if (embeddingId !== undefined && hasInline) {
    throw new Error(
      'Invalid config aiChat.memory.embedding: cannot combine embeddingId with inline baseUrl/model/dimensions/apiKey/auth',
    );
  }

  if (embeddingId !== undefined || !hasInline) {
    return readManagedMemoryEmbedding(rootConfig, embeddingId);
  }

  const baseUrl = (rawBaseUrl ?? '').trim();
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new Error(
      'Invalid config aiChat.memory.embedding.baseUrl: must start with http:// or https://',
    );
  }
  const model = (rawModel ?? '').trim();
  if (!model) {
    throw new Error(
      'Invalid config aiChat.memory.embedding.model: must be a non-empty string',
    );
  }
  const dimensions = readPositiveInt(
    embeddingConfig.getNumber('dimensions'),
    0,
    'aiChat.memory.embedding.dimensions',
  );
  const sendDimensions =
    embeddingConfig.getOptionalBoolean('sendDimensions') ?? false;
  const timeoutSeconds = readPositiveInt(
    embeddingConfig.getOptionalNumber('timeoutSeconds'),
    DEFAULT_EMBEDDING_TIMEOUT_SECONDS,
    'aiChat.memory.embedding.timeoutSeconds',
  );

  return {
    kind: 'inline',
    baseUrl,
    model,
    dimensions,
    sendDimensions,
    ...(apiKey !== undefined && { apiKey }),
    ...(auth !== undefined && { auth }),
    timeoutSeconds,
  };
}

export function readMemoryModuleConfig(
  rootConfig: RootConfigService,
  logger?: Pick<LoggerService, 'info' | 'warn'>,
): MemoryModuleConfig {
  const memConfig = rootConfig.getOptionalConfig('aiChat.memory');

  const maxMemoriesPerUser = readPositiveInt(
    memConfig?.getOptionalNumber('maxMemoriesPerUser'),
    DEFAULT_MAX_MEMORIES_PER_USER,
    'aiChat.memory.maxMemoriesPerUser',
  );
  const shortTermTtlDays = readPositiveInt(
    memConfig?.getOptionalNumber('shortTermTtlDays'),
    DEFAULT_SHORT_TERM_TTL_DAYS,
    'aiChat.memory.shortTermTtlDays',
  );
  const promotionThreshold = readPositiveInt(
    memConfig?.getOptionalNumber('promotionThreshold'),
    DEFAULT_PROMOTION_THRESHOLD,
    'aiChat.memory.promotionThreshold',
  );
  const coreMaxChars = readPositiveInt(
    memConfig?.getOptionalNumber('coreMaxChars'),
    DEFAULT_CORE_MAX_CHARS,
    'aiChat.memory.coreMaxChars',
  );
  const shortTermSearchLimit = readPositiveInt(
    memConfig?.getOptionalNumber('shortTermSearchLimit'),
    DEFAULT_SHORT_TERM_SEARCH_LIMIT,
    'aiChat.memory.shortTermSearchLimit',
  );
  const extractionIntervalSeconds = readPositiveInt(
    memConfig?.getOptionalNumber('extractionIntervalSeconds'),
    DEFAULT_EXTRACTION_INTERVAL_SECONDS,
    'aiChat.memory.extractionIntervalSeconds',
  );
  const organizeTimeoutSeconds = readPositiveInt(
    memConfig?.getOptionalNumber('organizeTimeoutSeconds'),
    DEFAULT_ORGANIZE_TIMEOUT_SECONDS,
    'aiChat.memory.organizeTimeoutSeconds',
  );

  const personalNotice = readNoticeOption(memConfig, 'personalNotice');
  const repositoryNotice = readNoticeOption(memConfig, 'repositoryNotice');

  const extractionInstructions = normalizeExtractionInstructions(
    memConfig?.getOptionalString('extractionInstructions'),
    'config aiChat.memory.extractionInstructions',
  );
  const extractionPrompt = normalizeExtractionInstructions(
    memConfig?.getOptionalString('extractionPrompt'),
    'config aiChat.memory.extractionPrompt',
  );

  if (extractionPrompt !== undefined && extractionInstructions !== undefined) {
    throw new Error(
      'Invalid config aiChat.memory: cannot set both extractionPrompt and extractionInstructions; keep only one',
    );
  }

  let extractionModel: MemoryExtractionModelConfig | undefined;
  const modelConfig = memConfig?.getOptionalConfig('extractionModel');
  if (modelConfig) {
    const rawModelId = modelConfig.getOptionalString('modelId');
    const modelId = rawModelId?.trim();
    if (rawModelId !== undefined && !modelId) {
      throw new Error(
        'Invalid config aiChat.memory.extractionModel.modelId: must be a non-empty string',
      );
    }
    const rawBaseUrl = modelConfig.getOptionalString('baseUrl')?.trim();
    const rawModel = modelConfig.getOptionalString('model')?.trim();
    const apiKey = modelConfig.getOptionalString('apiKey');
    const auth = readProviderAuthConfig(
      modelConfig,
      'aiChat.memory.extractionModel',
      apiKey,
    );
    const hasInline = Boolean(
      rawBaseUrl !== undefined ||
        rawModel !== undefined ||
        apiKey !== undefined ||
        auth !== undefined,
    );
    const timeoutSeconds = readPositiveInt(
      modelConfig.getOptionalNumber('timeoutSeconds'),
      DEFAULT_MODEL_TIMEOUT_SECONDS,
      'aiChat.memory.extractionModel.timeoutSeconds',
    );

    if (modelId !== undefined && hasInline) {
      throw new Error(
        'Invalid config aiChat.memory.extractionModel: cannot set both modelId and inline baseUrl/model/apiKey/auth',
      );
    }

    if (modelId !== undefined || !hasInline) {
      extractionModel = {
        kind: 'managed',
        ...(modelId !== undefined && { modelId }),
        timeoutSeconds,
      };
    } else {
      const baseUrl = (rawBaseUrl ?? '').trim();
      if (!/^https?:\/\//i.test(baseUrl)) {
        throw new Error(
          'Invalid config aiChat.memory.extractionModel.baseUrl: must start with http:// or https://',
        );
      }
      const model = (rawModel ?? '').trim();
      if (!model) {
        throw new Error(
          'Invalid config aiChat.memory.extractionModel.model: must be a non-empty string',
        );
      }
      extractionModel = {
        kind: 'inline',
        baseUrl,
        model,
        ...(apiKey !== undefined && { apiKey }),
        ...(auth !== undefined && { auth }),
        timeoutSeconds,
      };
    }
  }

  const embedding = readMemoryEmbeddingConfig(rootConfig, memConfig);

  if (logger) {
    const disabledNotices: string[] = [];
    if (personalNotice === false) {
      disabledNotices.push('aiChat.memory.personalNotice');
    }
    if (repositoryNotice === false) {
      disabledNotices.push('aiChat.memory.repositoryNotice');
    }
    if (disabledNotices.length > 0) {
      logger.info(
        `Memory prompt notices disabled: ${disabledNotices.join(', ')}`,
      );
    }

    if (
      (extractionPrompt !== undefined ||
        extractionInstructions !== undefined) &&
      !extractionModel
    ) {
      const configuredKey =
        extractionPrompt !== undefined
          ? 'aiChat.memory.extractionPrompt'
          : 'aiChat.memory.extractionInstructions';
      logger.warn(
        `${configuredKey} is set, but aiChat.memory.extractionModel is not configured; the local heuristic extractor ignores custom extraction prompts.`,
      );
    }
  }

  return {
    maxMemoriesPerUser,
    shortTermTtlDays,
    promotionThreshold,
    coreMaxChars,
    shortTermSearchLimit,
    extractionIntervalSeconds,
    organizeTimeoutSeconds,
    ...(personalNotice !== undefined && { personalNotice }),
    ...(repositoryNotice !== undefined && { repositoryNotice }),
    ...(extractionInstructions !== undefined && { extractionInstructions }),
    ...(extractionPrompt !== undefined && { extractionPrompt }),
    ...(extractionModel !== undefined && { extractionModel }),
    ...(embedding !== undefined && { embedding }),
  };
}
