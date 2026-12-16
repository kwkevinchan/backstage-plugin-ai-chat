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

import type { LanguageModel } from 'ai';
import { InputError } from '@backstage/errors';
import {
  DEFAULT_MODEL_PROVIDER,
  type ModelProviderFactory,
  type ModelProviderSettings,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  createAnthropic,
  createAzure,
  createGoogle,
  createOpenAI,
} from './aiSdk';
import { openaiCompatibleFactory } from './openaiCompatible';

// Non-empty placeholder passed to AI SDK provider factories when OAuth 2.0
// `auth` replaces static `apiKey`; stripped unconditionally by
// `createOAuth2ClientCredentialsFetch` before requests leave the process.
const OAUTH2_PLACEHOLDER_API_KEY = 'oauth2-client-credentials';

/** Names of model providers built into the backend plugin. */
export const BUILT_IN_MODEL_PROVIDERS: ReadonlySet<string> = new Set([
  DEFAULT_MODEL_PROVIDER,
  'openai',
  'anthropic',
  'azure',
  'google',
]);

/** Whether `name` is one of the model providers built into this backend. */
export function isBuiltInModelProvider(name: string): boolean {
  return BUILT_IN_MODEL_PROVIDERS.has(name);
}

function requireModelName(provider: string, model: string): string {
  if (!model || !model.trim()) {
    throw new InputError(
      `${provider} models need aiChat.llm.model or aiChat.models.<id>.model`,
    );
  }
  return model;
}

function effectiveApiKey(settings: ModelProviderSettings): string | undefined {
  if (settings.apiKey !== undefined) return settings.apiKey;
  if (settings.auth !== undefined) return OAUTH2_PLACEHOLDER_API_KEY;
  return undefined;
}

/**
 * Built-in factory for `provider: openai` (`@ai-sdk/openai`).
 * Uses `OPENAI_API_KEY` from the environment when `apiKey` and `auth` are omitted.
 */
export function openaiFactory(settings: ModelProviderSettings): LanguageModel {
  const model = requireModelName('openai', settings.model);
  const apiKey = effectiveApiKey(settings);
  return createOpenAI({
    ...(apiKey !== undefined && { apiKey }),
    ...(settings.baseUrl !== undefined && { baseURL: settings.baseUrl }),
    ...(settings.fetch !== undefined && { fetch: settings.fetch }),
  }).languageModel(model);
}

/**
 * Built-in factory for `provider: anthropic` (`@ai-sdk/anthropic`).
 * Uses `ANTHROPIC_API_KEY` from the environment when `apiKey` and `auth` are omitted.
 */
export function anthropicFactory(
  settings: ModelProviderSettings,
): LanguageModel {
  const model = requireModelName('anthropic', settings.model);
  const apiKey = effectiveApiKey(settings);
  return createAnthropic({
    ...(apiKey !== undefined && { apiKey }),
    ...(settings.baseUrl !== undefined && { baseURL: settings.baseUrl }),
    ...(settings.fetch !== undefined && { fetch: settings.fetch }),
  }).languageModel(model);
}

/**
 * Built-in factory for `provider: azure` (`@ai-sdk/azure`).
 * `model` is the Azure deployment name and `baseUrl` is the Azure OpenAI
 * `/openai` endpoint (required). Uses `AZURE_API_KEY` from the environment
 * when `apiKey` and `auth` are omitted.
 */
export function azureFactory(settings: ModelProviderSettings): LanguageModel {
  const model = requireModelName('azure', settings.model);
  if (!settings.baseUrl || !settings.baseUrl.trim()) {
    throw new InputError(
      'azure models need aiChat.llm.baseUrl or aiChat.models.<id>.baseUrl',
    );
  }
  const apiKey = effectiveApiKey(settings);
  return createAzure({
    baseURL: settings.baseUrl,
    ...(apiKey !== undefined && { apiKey }),
    ...(settings.fetch !== undefined && { fetch: settings.fetch }),
  }).languageModel(model);
}

/**
 * Built-in factory for `provider: google` (`@ai-sdk/google`).
 * Uses `GOOGLE_GENERATIVE_AI_API_KEY` from the environment when `apiKey` and `auth` are omitted.
 */
export function googleFactory(settings: ModelProviderSettings): LanguageModel {
  const model = requireModelName('google', settings.model);
  const apiKey = effectiveApiKey(settings);
  return createGoogle({
    ...(apiKey !== undefined && { apiKey }),
    ...(settings.baseUrl !== undefined && { baseURL: settings.baseUrl }),
    ...(settings.fetch !== undefined && { fetch: settings.fetch }),
  }).languageModel(model);
}

/** Returns a fresh map containing all built-in model provider factories. */
export function builtInModelProviders(): Map<string, ModelProviderFactory> {
  return new Map<string, ModelProviderFactory>([
    [DEFAULT_MODEL_PROVIDER, openaiCompatibleFactory],
    ['openai', openaiFactory],
    ['anthropic', anthropicFactory],
    ['azure', azureFactory],
    ['google', googleFactory],
  ]);
}
