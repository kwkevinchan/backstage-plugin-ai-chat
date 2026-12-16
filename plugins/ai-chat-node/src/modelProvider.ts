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
 * Settings passed to a registered model provider factory when
 * `aiChat.llm.provider` or `aiChat.models.<id>.provider` names it.
 *
 * @public
 */
export type ModelProviderSettings = {
  model: string;
  apiKey?: string;
  baseUrl?: string;
  /** Ask the server for token usage of a streamed answer. */
  reportUsage?: boolean;
  /** Ask the server for parallel tool calls when tools are sent. */
  parallelToolCalls?: boolean;
  /** Optional OAuth 2.0 `client_credentials` authentication settings. */
  auth?: ProviderAuthConfig;
  /**
   * Optional custom `fetch` transport (already wrapped with `auth` when
   * configured, or provided via `setModelFetch` for mTLS / SigV4 / custom
   * headers).
   */
  fetch?: typeof fetch;
};

/**
 * Builds a language model for the Vercel AI SDK `streamText({ model })`.
 * The return value is typed as `unknown` so this package does not depend on
 * `@ai-sdk/provider` (workspace-deps: `ai-chat-node` may only depend on the
 * harness of this repository). The backend plugin checks that the value is a
 * language model before it calls the SDK.
 *
 * @public
 */
export type ModelProviderFactory = (settings: ModelProviderSettings) => unknown;

/**
 * Registers a named factory used when `provider` is set on `aiChat.llm` or
 * `aiChat.models.<id>`. The built-in providers (`openai-compatible`, `openai`,
 * `anthropic`, `azure`, `google`) are registered by the backend plugin.
 *
 * @public
 */
export interface AiChatModelProviders {
  /**
   * Registers a named factory used when `aiChat.llm.provider` or
   * `aiChat.models.<id>.provider` is that name.
   */
  addModelProvider(name: string, factory: ModelProviderFactory): void;
}

/**
 * Registers a custom `fetch` implementation used by `ai-chat-backend` when
 * calling built-in/custom model and embedding providers (and OAuth2 token
 * endpoints), enabling mTLS, AWS SigV4, or custom authentication headers.
 *
 * @public
 */
export interface AiChatModelFetch {
  /** Sets the base `fetch` implementation for LLM and embedding requests. */
  setModelFetch(fetchImpl: typeof fetch): void;
}

/** The built-in provider id, used when `provider` is omitted. @public */
export const DEFAULT_MODEL_PROVIDER = 'openai-compatible';
