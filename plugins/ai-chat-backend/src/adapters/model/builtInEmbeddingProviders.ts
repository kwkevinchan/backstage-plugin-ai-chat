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
  EmbeddingProviderFactory,
  EmbeddingProviderSettings,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  createAzure,
  createGoogle,
  createOpenAI,
  createOpenAICompatible,
} from './aiSdk';

/** Built-in embedding provider id used when `provider` is omitted. */
export const DEFAULT_EMBEDDING_PROVIDER = 'openai-compatible';

// Non-empty placeholder passed to AI SDK provider factories when OAuth 2.0
// `auth` replaces static `apiKey`; stripped unconditionally by
// `createOAuth2ClientCredentialsFetch` before requests leave the process.
const OAUTH2_PLACEHOLDER_API_KEY = 'oauth2-client-credentials';

/** Names of embedding providers built into the backend plugin. */
export const BUILT_IN_EMBEDDING_PROVIDERS: ReadonlySet<string> = new Set([
  DEFAULT_EMBEDDING_PROVIDER,
  'openai',
  'azure',
  'google',
]);

/** Whether `name` is one of the embedding providers built into this backend. */
export function isBuiltInEmbeddingProvider(name: string): boolean {
  return BUILT_IN_EMBEDDING_PROVIDERS.has(name);
}

function requireEmbeddingModelName(provider: string, model: string): string {
  if (!model || !model.trim()) {
    throw new InputError(
      `${provider} embeddings need aiChat.embedding.model or aiChat.embeddings.<id>.model`,
    );
  }
  return model;
}

function effectiveApiKey(
  settings: EmbeddingProviderSettings,
): string | undefined {
  if (settings.apiKey !== undefined) return settings.apiKey;
  if (settings.auth !== undefined) return OAUTH2_PLACEHOLDER_API_KEY;
  return undefined;
}

/** Built-in embedding factory for `provider: openai-compatible`. */
export function openaiCompatibleEmbeddingFactory(
  settings: EmbeddingProviderSettings,
): EmbeddingModel {
  const model = requireEmbeddingModelName(
    DEFAULT_EMBEDDING_PROVIDER,
    settings.model,
  );
  if (!settings.baseUrl || !settings.baseUrl.trim()) {
    throw new InputError(
      'openai-compatible embeddings need aiChat.embedding.baseUrl or aiChat.embeddings.<id>.baseUrl',
    );
  }
  return createOpenAICompatible({
    name: 'openai-compatible',
    baseURL: settings.baseUrl,
    ...(settings.apiKey !== undefined && { apiKey: settings.apiKey }),
    ...(settings.fetch !== undefined && { fetch: settings.fetch }),
  }).embeddingModel(model);
}

/** Built-in embedding factory for `provider: openai`. */
export function openaiEmbeddingFactory(
  settings: EmbeddingProviderSettings,
): EmbeddingModel {
  const model = requireEmbeddingModelName('openai', settings.model);
  const apiKey = effectiveApiKey(settings);
  return createOpenAI({
    ...(apiKey !== undefined && { apiKey }),
    ...(settings.baseUrl !== undefined && { baseURL: settings.baseUrl }),
    ...(settings.fetch !== undefined && { fetch: settings.fetch }),
  }).embeddingModel(model);
}

/** Built-in embedding factory for `provider: azure`. */
export function azureEmbeddingFactory(
  settings: EmbeddingProviderSettings,
): EmbeddingModel {
  const model = requireEmbeddingModelName('azure', settings.model);
  if (!settings.baseUrl || !settings.baseUrl.trim()) {
    throw new InputError(
      'azure embeddings need aiChat.embedding.baseUrl or aiChat.embeddings.<id>.baseUrl',
    );
  }
  const apiKey = effectiveApiKey(settings);
  return createAzure({
    baseURL: settings.baseUrl,
    ...(apiKey !== undefined && { apiKey }),
    ...(settings.fetch !== undefined && { fetch: settings.fetch }),
  }).embeddingModel(model);
}

/** Built-in embedding factory for `provider: google`. */
export function googleEmbeddingFactory(
  settings: EmbeddingProviderSettings,
): EmbeddingModel {
  const model = requireEmbeddingModelName('google', settings.model);
  const apiKey = effectiveApiKey(settings);
  return createGoogle({
    ...(apiKey !== undefined && { apiKey }),
    ...(settings.baseUrl !== undefined && { baseURL: settings.baseUrl }),
    ...(settings.fetch !== undefined && { fetch: settings.fetch }),
  }).embeddingModel(model);
}

/** Returns a fresh map containing all built-in embedding provider factories. */
export function builtInEmbeddingProviders(): Map<
  string,
  EmbeddingProviderFactory
> {
  return new Map<string, EmbeddingProviderFactory>([
    [DEFAULT_EMBEDDING_PROVIDER, openaiCompatibleEmbeddingFactory],
    ['openai', openaiEmbeddingFactory],
    ['azure', azureEmbeddingFactory],
    ['google', googleEmbeddingFactory],
  ]);
}
