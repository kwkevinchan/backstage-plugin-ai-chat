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

import { createExtensionPoint } from '@backstage/backend-plugin-api';
import type { AiChatEmbeddingClient } from './embeddingProvider';

/**
 * Input for a single non-streaming text generation call through a model
 * managed by `ai-chat-backend`.
 *
 * @public
 */
export interface AiChatGenerateTextInput {
  /**
   * Model id (`default` for `aiChat.llm`, a key in `aiChat.models`, or an id
   * registered via `addModelClient`). Defaults to `default`.
   */
  modelId?: string;
  /** Optional system prompt. */
  system?: string;
  /** User prompt text. */
  prompt: string;
  /** Optional cancellation signal. */
  signal?: AbortSignal;
}

/**
 * Result of {@link AiChatModelsHandle.generateText}.
 *
 * @public
 */
export interface AiChatGenerateTextResult {
  readonly text: string;
}

/**
 * Lazy handle allowing backend modules to reuse LLM and embedding models
 * managed by `ai-chat-backend` (including built-in providers, custom
 * `addModelProvider` / `addModelClient` / `addEmbeddingProvider` extensions,
 * OAuth 2.0 `client_credentials`, and custom `fetch`).
 *
 * Modules run their `init()` before `ai-chat-backend`. Obtain the handle in
 * `init()` and call its methods at runtime; calls wait until `ai-chat-backend`
 * has finished initializing its providers.
 *
 * @public
 */
export interface AiChatModelsHandle {
  /** Generates text using `modelId` (or default `aiChat.llm`). */
  generateText(
    input: AiChatGenerateTextInput,
  ): Promise<AiChatGenerateTextResult>;
  /**
   * Resolves a managed embedding client by `embeddingId` (`default` for
   * `aiChat.embedding`, or a key in `aiChat.embeddings`). Returns `undefined`
   * when no embedding is configured for that id.
   */
  getEmbeddingClient(
    embeddingId?: string,
  ): Promise<AiChatEmbeddingClient | undefined>;
}

/**
 * Extension point through which a backend module obtains an
 * {@link AiChatModelsHandle} backed by `ai-chat-backend`.
 *
 * @public
 */
export interface AiChatModelsExtensionPoint {
  /** Returns the lazy handle to managed LLM and embedding models. */
  getModelsHandle(): AiChatModelsHandle;
}

/**
 * Extension point exposing managed LLM and embedding models to backend modules.
 *
 * @public
 */
export const aiChatModelsExtensionPoint =
  createExtensionPoint<AiChatModelsExtensionPoint>({
    id: 'ai-chat.models',
  });
