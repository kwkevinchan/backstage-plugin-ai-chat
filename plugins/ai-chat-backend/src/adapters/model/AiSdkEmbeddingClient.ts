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

import type { EmbeddingModel } from 'ai';
import { InputError } from '@backstage/errors';
import type {
  AiChatEmbeddingClient,
  EmbeddingProviderSettings,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { embedMany } from './aiSdk';

const DEFAULT_EMBEDDING_TIMEOUT_MS = 30_000;
const DEFAULT_EMBEDDING_BATCH_SIZE = 64;

function validateVectors(
  vectors: number[][],
  expectedCount: number,
  expectedDimensions: number,
): number[][] {
  if (!Array.isArray(vectors) || vectors.length !== expectedCount) {
    throw new Error(
      `Embedding response returned ${
        Array.isArray(vectors) ? vectors.length : 0
      } vectors for ${expectedCount} inputs`,
    );
  }
  for (let i = 0; i < vectors.length; i++) {
    const vec = vectors[i];
    if (!Array.isArray(vec)) {
      throw new Error(`Embedding response item ${i} is not an array`);
    }
    if (vec.length !== expectedDimensions) {
      throw new Error(
        `Embedding dimension mismatch: expected ${expectedDimensions}, got ${vec.length}`,
      );
    }
    for (const v of vec) {
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        throw new Error(
          `Embedding vector at index ${i} contains a non-finite number`,
        );
      }
    }
  }
  return vectors;
}

/**
 * Wraps a Vercel AI SDK {@link EmbeddingModel} as an {@link AiChatEmbeddingClient},
 * handling batching, timeouts, optional `dimensions`, and vector validation.
 */
export class AiSdkEmbeddingClient implements AiChatEmbeddingClient {
  readonly dimensions: number;
  private readonly sendDimensions: boolean;
  private readonly timeoutMs: number;
  private readonly batchSize: number;

  constructor(
    private readonly model: EmbeddingModel,
    options: {
      dimensions: number;
      sendDimensions?: boolean;
      timeoutMs?: number;
      batchSize?: number;
    },
  ) {
    this.dimensions = options.dimensions;
    this.sendDimensions = options.sendDimensions ?? false;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_EMBEDDING_TIMEOUT_MS;
    this.batchSize = Math.max(
      1,
      options.batchSize ?? DEFAULT_EMBEDDING_BATCH_SIZE,
    );
  }

  async embed(texts: readonly string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const results: number[][] = [];
    for (let offset = 0; offset < texts.length; offset += this.batchSize) {
      const batch = texts.slice(offset, offset + this.batchSize);
      const { embeddings } = await embedMany({
        model: this.model,
        values: [...batch],
        ...(this.sendDimensions && { dimensions: this.dimensions }),
        abortSignal: AbortSignal.timeout(this.timeoutMs),
        maxRetries: 0,
      });
      results.push(
        ...validateVectors(embeddings, batch.length, this.dimensions),
      );
    }
    return results;
  }
}

/**
 * Validates and adapts the return value of an {@link EmbeddingProviderFactory}
 * (either an {@link AiChatEmbeddingClient} or a Vercel AI SDK `EmbeddingModel`).
 */
export function wrapEmbeddingProviderResult(
  value: unknown,
  settings: EmbeddingProviderSettings & { batchSize?: number },
  provider: string,
): AiChatEmbeddingClient {
  if (typeof value === 'object' && value !== null) {
    const candidate = value as {
      embed?: unknown;
      dimensions?: unknown;
      doEmbed?: unknown;
    };
    if (typeof candidate.embed === 'function') {
      const dims =
        typeof candidate.dimensions === 'number' &&
        Number.isInteger(candidate.dimensions) &&
        candidate.dimensions > 0
          ? candidate.dimensions
          : settings.dimensions;
      if (dims !== settings.dimensions) {
        throw new InputError(
          `embedding provider ${provider} reported dimensions ${dims}, expected ${settings.dimensions}`,
        );
      }
      const client = value as AiChatEmbeddingClient;
      return {
        dimensions: settings.dimensions,
        async embed(texts: readonly string[]): Promise<number[][]> {
          if (texts.length === 0) return [];
          const vectors = await client.embed(texts);
          return validateVectors(vectors, texts.length, settings.dimensions);
        },
      };
    }
    if (typeof candidate.doEmbed === 'function') {
      return new AiSdkEmbeddingClient(value as EmbeddingModel, {
        dimensions: settings.dimensions,
        sendDimensions: settings.sendDimensions,
        timeoutMs: settings.timeoutMs,
        batchSize: settings.batchSize,
      });
    }
  }
  throw new InputError(
    `embedding provider ${provider} must return an AI SDK embedding model or an AiChatEmbeddingClient`,
  );
}
