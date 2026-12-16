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

import {
  createOAuth2ClientCredentialsFetch,
  type AiChatModelsHandle,
  type ProviderAuthConfig,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';

/**
 * Client interface for generating dense text embeddings.
 *
 * @public
 */
export interface EmbeddingClient {
  readonly dimensions: number;
  embed(texts: readonly string[]): Promise<number[][]>;
}

/**
 * Options for {@link OpenAiCompatibleEmbeddingClient}.
 *
 * @public
 */
export interface OpenAiCompatibleEmbeddingClientOptions {
  baseUrl: string;
  model: string;
  dimensions: number;
  sendDimensions?: boolean;
  apiKey?: string;
  auth?: ProviderAuthConfig;
  timeoutSeconds?: number;
  batchSize?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_TIMEOUT_SECONDS = 30;
const DEFAULT_BATCH_SIZE = 64;

/**
 * Calls an OpenAI-compatible `POST /embeddings` endpoint to produce dense
 * vectors for knowledge chunks and search queries.
 *
 * @public
 */
export class OpenAiCompatibleEmbeddingClient implements EmbeddingClient {
  readonly dimensions: number;
  private readonly endpointUrl: string;
  private readonly model: string;
  private readonly sendDimensions: boolean;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;
  private readonly batchSize: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenAiCompatibleEmbeddingClientOptions) {
    if (options.apiKey && options.auth) {
      throw new Error(
        'OpenAiCompatibleEmbeddingClient cannot use both apiKey and auth',
      );
    }
    this.dimensions = options.dimensions;
    this.endpointUrl = `${options.baseUrl.replace(/\/+$/, '')}/embeddings`;
    this.model = options.model;
    this.sendDimensions = options.sendDimensions ?? false;
    this.apiKey = options.apiKey;
    this.timeoutMs = (options.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS) * 1000;
    this.batchSize = Math.max(1, options.batchSize ?? DEFAULT_BATCH_SIZE);
    const baseFetch = options.fetchImpl ?? fetch;
    this.fetchImpl = options.auth
      ? createOAuth2ClientCredentialsFetch(options.auth, {
          fetchImpl: baseFetch,
        })
      : baseFetch;
  }

  async embed(texts: readonly string[]): Promise<number[][]> {
    if (texts.length === 0) return [];

    const results: number[][] = [];
    for (let offset = 0; offset < texts.length; offset += this.batchSize) {
      const batch = texts.slice(offset, offset + this.batchSize);
      const batchVectors = await this.embedBatch(batch);
      results.push(...batchVectors);
    }
    return results;
  }

  private async embedBatch(batch: readonly string[]): Promise<number[][]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (this.apiKey) {
        headers.Authorization = `Bearer ${this.apiKey}`;
      }

      const requestBody: Record<string, unknown> = {
        model: this.model,
        input: batch,
      };
      if (this.sendDimensions) {
        requestBody.dimensions = this.dimensions;
      }

      const res = await this.fetchImpl(this.endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(
          `Embedding request failed with HTTP ${res.status} from ${this.endpointUrl}`,
        );
      }

      const body = (await res.json()) as {
        data?: Array<{ index?: number; embedding?: unknown }>;
      };
      if (!Array.isArray(body?.data) || body.data.length !== batch.length) {
        throw new Error(
          `Embedding response returned ${body?.data?.length ?? 0} vectors for ${
            batch.length
          } inputs`,
        );
      }

      const sorted = [...body.data].sort(
        (a, b) => (a.index ?? 0) - (b.index ?? 0),
      );
      return sorted.map((item, idx) => {
        if (!Array.isArray(item.embedding)) {
          throw new Error(`Embedding response item ${idx} is not an array`);
        }
        const vec = item.embedding as number[];
        if (vec.length !== this.dimensions) {
          throw new Error(
            `Embedding dimension mismatch: expected ${this.dimensions}, got ${vec.length}`,
          );
        }
        for (const v of vec) {
          if (typeof v !== 'number' || !Number.isFinite(v)) {
            throw new Error(
              `Embedding vector at index ${idx} contains a non-finite number`,
            );
          }
        }
        return vec;
      });
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Options for {@link DeferredBackendEmbeddingClient}.
 *
 * @public
 */
export interface DeferredBackendEmbeddingClientOptions {
  /** Expected vector dimensionality (matches pgvector column width). */
  dimensions: number;
  /** Lazy handle provided by `ai-chat-backend` via `aiChatModelsExtensionPoint`. */
  models: AiChatModelsHandle;
  /** Optional embedding id (`default` for `aiChat.embedding`, or a key in `aiChat.embeddings`). */
  embeddingId?: string;
}

/**
 * Delegates embedding calls at runtime to an embedding provider managed by
 * `ai-chat-backend` (including built-in providers, custom
 * `addEmbeddingProvider`, OAuth 2.0 `client_credentials`, and custom `fetch`).
 *
 * @public
 */
export class DeferredBackendEmbeddingClient implements EmbeddingClient {
  readonly dimensions: number;
  private readonly models: AiChatModelsHandle;
  private readonly embeddingId?: string;

  constructor(options: DeferredBackendEmbeddingClientOptions) {
    this.dimensions = options.dimensions;
    this.models = options.models;
    this.embeddingId = options.embeddingId;
  }

  async embed(texts: readonly string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const client = await this.models.getEmbeddingClient(this.embeddingId);
    if (!client) {
      throw new Error(
        `Managed embedding client "${
          this.embeddingId ?? 'default'
        }" is not configured in ai-chat-backend`,
      );
    }
    return client.embed(texts);
  }
}
