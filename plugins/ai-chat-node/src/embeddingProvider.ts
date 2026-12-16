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

import type { ProviderAuthConfig } from './auth';

/**
 * Settings passed to a registered embedding provider factory when
 * `aiChat.embedding.provider` or `aiChat.embeddings.<id>.provider` names it.
 *
 * @public
 */
export type EmbeddingProviderSettings = {
  model: string;
  dimensions: number;
  sendDimensions?: boolean;
  apiKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
  auth?: ProviderAuthConfig;
  fetch?: typeof fetch;
};

/**
 * Minimal dense text embedding client exposed to backend modules and accepted
 * directly from custom {@link EmbeddingProviderFactory} implementations.
 *
 * @public
 */
export interface AiChatEmbeddingClient {
  readonly dimensions: number;
  embed(texts: readonly string[]): Promise<number[][]>;
}

/**
 * Builds either a Vercel AI SDK embedding model (`doEmbed`) or an
 * {@link AiChatEmbeddingClient} (`embed` + `dimensions`). The return value is
 * typed as `unknown` so this package does not depend on `@ai-sdk/provider`.
 *
 * @public
 */
export type EmbeddingProviderFactory = (
  settings: EmbeddingProviderSettings,
) => unknown;

/**
 * Registers a named factory used when `provider` is set on `aiChat.embedding`
 * or `aiChat.embeddings.<id>`. Built-in providers (`openai-compatible`,
 * `openai`, `azure`, `google`) are registered by the backend plugin.
 *
 * @public
 */
export interface AiChatEmbeddingProviders {
  /**
   * Registers a named factory used when `aiChat.embedding.provider` or
   * `aiChat.embeddings.<id>.provider` is that name.
   */
  addEmbeddingProvider(name: string, factory: EmbeddingProviderFactory): void;
}

/** The built-in embedding provider id, used when `provider` is omitted. @public */
export const DEFAULT_EMBEDDING_PROVIDER = 'openai-compatible';
