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
 * Input passed to a {@link MemoryTextGenerator}.
 *
 * @public
 */
export interface MemoryTextGenerationInput {
  system: string;
  prompt: string;
  signal?: AbortSignal;
  timeoutSeconds?: number;
}

/**
 * Minimal model text-generation interface shared by memory extraction and
 * memory organization.
 *
 * @public
 */
export interface MemoryTextGenerator {
  generateText(input: MemoryTextGenerationInput): Promise<string>;
}

/**
 * Options for {@link OpenAiCompatibleTextGenerator}.
 *
 * @public
 */
export interface OpenAiCompatibleTextGeneratorOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  auth?: ProviderAuthConfig;
  timeoutSeconds?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Options for {@link AiChatModelTextGenerator}.
 *
 * @public
 */
export interface AiChatModelTextGeneratorOptions {
  models: AiChatModelsHandle;
  modelId?: string;
  timeoutSeconds?: number;
}

const DEFAULT_TIMEOUT_SECONDS = 30;

function createLinkedAbortController(
  timeoutMs: number,
  callerSignal?: AbortSignal,
): {
  controller: AbortController;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const onCallerAbort = () => controller.abort(callerSignal?.reason);

  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    controller,
    cleanup: () => {
      clearTimeout(timer);
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    },
  };
}

/**
 * Sends a single system+user prompt to an OpenAI-compatible Chat Completions
 * endpoint and returns the assistant message text.
 *
 * @public
 */
export class OpenAiCompatibleTextGenerator implements MemoryTextGenerator {
  private readonly endpointUrl: string;
  private readonly model: string;
  private readonly apiKey?: string;
  private readonly defaultTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenAiCompatibleTextGeneratorOptions) {
    if (options.apiKey && options.auth) {
      throw new Error(
        'OpenAiCompatibleTextGenerator cannot use both apiKey and auth',
      );
    }
    this.endpointUrl = `${options.baseUrl.replace(
      /\/+$/,
      '',
    )}/chat/completions`;
    this.model = options.model;
    this.apiKey = options.apiKey;
    this.defaultTimeoutMs =
      (options.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS) * 1000;
    const baseFetch = options.fetchImpl ?? fetch;
    this.fetchImpl = options.auth
      ? createOAuth2ClientCredentialsFetch(options.auth, {
          fetchImpl: baseFetch,
        })
      : baseFetch;
  }

  async generateText(input: MemoryTextGenerationInput): Promise<string> {
    const timeoutMs =
      input.timeoutSeconds !== undefined
        ? input.timeoutSeconds * 1000
        : this.defaultTimeoutMs;
    const { controller, cleanup } = createLinkedAbortController(
      timeoutMs,
      input.signal,
    );

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (this.apiKey) {
        headers.Authorization = `Bearer ${this.apiKey}`;
      }

      const res = await this.fetchImpl(this.endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: this.model,
          temperature: 0,
          messages: [
            { role: 'system', content: input.system },
            { role: 'user', content: input.prompt },
          ],
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(`Memory model request failed with HTTP ${res.status}`);
      }

      const body = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = body?.choices?.[0]?.message?.content;
      return typeof raw === 'string' ? raw : '';
    } finally {
      cleanup();
    }
  }
}

/**
 * Delegates a single system+user prompt to a model managed by
 * `ai-chat-backend` via `AiChatModelsHandle`.
 *
 * @public
 */
export class AiChatModelTextGenerator implements MemoryTextGenerator {
  private readonly models: AiChatModelsHandle;
  private readonly modelId?: string;
  private readonly defaultTimeoutMs: number;

  constructor(options: AiChatModelTextGeneratorOptions) {
    this.models = options.models;
    this.modelId = options.modelId;
    this.defaultTimeoutMs =
      (options.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS) * 1000;
  }

  async generateText(input: MemoryTextGenerationInput): Promise<string> {
    const timeoutMs =
      input.timeoutSeconds !== undefined
        ? input.timeoutSeconds * 1000
        : this.defaultTimeoutMs;
    const { controller, cleanup } = createLinkedAbortController(
      timeoutMs,
      input.signal,
    );

    try {
      const { text } = await this.models.generateText({
        ...(this.modelId !== undefined && { modelId: this.modelId }),
        system: input.system,
        prompt: input.prompt,
        signal: controller.signal,
      });
      return text;
    } finally {
      cleanup();
    }
  }
}
