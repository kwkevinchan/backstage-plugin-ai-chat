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
  AiChatModelsHandle,
  ProviderAuthConfig,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { extractWithModel } from '../../application/extraction/extractWithModel';
import {
  readExtractionPrompts,
  type ExtractionPrompts,
} from '../../application/extraction/prompt';
import type { MemoryExtractor } from '../../application/ports';
import type {
  ExtractedMemoryCandidate,
  MemoryExtractionInput,
} from '../../domain/trustBoundary';
import {
  AiChatModelTextGenerator,
  OpenAiCompatibleTextGenerator,
} from './textGenerators';

/**
 * Options for {@link OpenAiCompatibleMemoryExtractor}.
 *
 * @public
 */
export interface OpenAiCompatibleMemoryExtractorOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  auth?: ProviderAuthConfig;
  timeoutSeconds?: number;
  /**
   * Optional additional instructions appended to the extraction prompt after
   * the built-in format, language, and trust-boundary rules. Non-empty string,
   * up to 4000 characters. Cannot be combined with `extractionPrompt`.
   */
  extractionInstructions?: string;
  /**
   * Optional full replacement for the memory extraction system prompt. When
   * set, this text is sent as the `system` message and the `user` message
   * contains only `<user_messages>` and `<untrusted_content>`. Non-empty
   * string, up to 4000 characters. Cannot be combined with
   * `extractionInstructions`.
   */
  extractionPrompt?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Extracts personal memories via an OpenAI-compatible Chat Completions API,
 * wrapping tool outputs / references / agent text in `<untrusted_content>` tags
 * and enforcing {@link enforceSourceTrustBoundary} on every returned item.
 *
 * @public
 */
export class OpenAiCompatibleMemoryExtractor implements MemoryExtractor {
  private readonly textGenerator: OpenAiCompatibleTextGenerator;
  private readonly prompts: ExtractionPrompts;

  constructor(options: OpenAiCompatibleMemoryExtractorOptions) {
    if (options.apiKey && options.auth) {
      throw new Error(
        'OpenAiCompatibleMemoryExtractor cannot use both apiKey and auth',
      );
    }
    this.prompts = readExtractionPrompts(
      'OpenAiCompatibleMemoryExtractor',
      options,
    );
    this.textGenerator = new OpenAiCompatibleTextGenerator({
      baseUrl: options.baseUrl,
      model: options.model,
      apiKey: options.apiKey,
      auth: options.auth,
      timeoutSeconds: options.timeoutSeconds,
      fetchImpl: options.fetchImpl,
    });
  }

  async extract(
    input: MemoryExtractionInput,
    options?: { signal?: AbortSignal },
  ): Promise<ExtractedMemoryCandidate[]> {
    return extractWithModel(this.textGenerator, this.prompts, input, options);
  }
}

/**
 * Options for {@link AiChatModelMemoryExtractor}.
 *
 * @public
 */
export interface AiChatModelMemoryExtractorOptions {
  /** Lazy handle provided by `ai-chat-backend` via `aiChatModelsExtensionPoint`. */
  models: AiChatModelsHandle;
  /** Optional model id (`default`, a key in `aiChat.models`, or registered via `addModelClient`). */
  modelId?: string;
  /** Timeout in seconds. Defaults to 30. */
  timeoutSeconds?: number;
  /**
   * Optional additional instructions appended to the extraction prompt after
   * the built-in format, language, and trust-boundary rules. Non-empty string,
   * up to 4000 characters. Cannot be combined with `extractionPrompt`.
   */
  extractionInstructions?: string;
  /**
   * Optional full replacement for the memory extraction system prompt. When
   * set, this text is sent as the `system` message and the `user` message
   * contains only `<user_messages>` and `<untrusted_content>`. Non-empty
   * string, up to 4000 characters. Cannot be combined with
   * `extractionInstructions`.
   */
  extractionPrompt?: string;
}

/**
 * Extracts personal memories through a model managed by `ai-chat-backend`
 * (reusing built-in providers, custom `addModelProvider` / `addModelClient`,
 * OAuth 2.0 `client_credentials`, and custom `fetch`).
 *
 * @public
 */
export class AiChatModelMemoryExtractor implements MemoryExtractor {
  private readonly textGenerator: AiChatModelTextGenerator;
  private readonly prompts: ExtractionPrompts;

  constructor(options: AiChatModelMemoryExtractorOptions) {
    this.prompts = readExtractionPrompts('AiChatModelMemoryExtractor', options);
    this.textGenerator = new AiChatModelTextGenerator({
      models: options.models,
      modelId: options.modelId,
      timeoutSeconds: options.timeoutSeconds,
    });
  }

  async extract(
    input: MemoryExtractionInput,
    options?: { signal?: AbortSignal },
  ): Promise<ExtractedMemoryCandidate[]> {
    return extractWithModel(this.textGenerator, this.prompts, input, options);
  }
}
