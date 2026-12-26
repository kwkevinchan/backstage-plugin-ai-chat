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

import { InputError } from '@backstage/errors';
import type { LanguageModel } from 'ai';
import type { ModelClient } from '@kwkevinchan/ai-chat-harness';
import type { ModelProviderFactory } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { AiChatHarnessRegistry } from '../adapters/backstage/AiChatHarnessRegistry';
import { AiSdkModelClient } from '../adapters/model/AiSdkModelClient';
import { builtInModelProviders } from '../adapters/model/builtInProviders';
import { DEFAULT_MODEL_ID, type ModelMetadata } from '../application';
import type { ToolLoadingOverride } from '../application/toolLoading';
import type { AiChatConfig } from '../config';
import type { ModelSettings } from '../config/models';
import { providerFactories, resolveFetch } from './providers';

/**
 * The settings of every configured model by id, `default` first. A module
 * must not add a client under one of these ids.
 */
export function modelSettingsOf(
  aiChat: AiChatConfig,
  extensions: AiChatHarnessRegistry,
): Map<string, ModelSettings> {
  const settings = new Map([[DEFAULT_MODEL_ID, aiChat.llm], ...aiChat.models]);
  for (const id of extensions.modelClients().keys()) {
    if (settings.has(id)) {
      throw new InputError(
        `model client ${id} is already defined in the configuration`,
      );
    }
  }
  return settings;
}

/** The client of `default` and, by id, those of the other models. */
export function wireModelClients(
  configured: ReadonlyMap<string, ModelSettings>,
  extensions: AiChatHarnessRegistry,
): { model: ModelClient; models: Map<string, ModelClient> } {
  const factories = providerFactories(
    'model',
    builtInModelProviders(),
    extensions.modelProviders(),
    configured,
  );
  const models = new Map<string, ModelClient>();
  for (const [id, settings] of configured) {
    const factory = factories.get(settings.provider)!;
    models.set(id, modelClientOf(settings, factory, extensions));
  }
  const model = models.get(DEFAULT_MODEL_ID)!;
  models.delete(DEFAULT_MODEL_ID);
  for (const [id, client] of extensions.modelClients()) models.set(id, client);
  return { model, models };
}

function modelClientOf(
  settings: ModelSettings,
  factory: ModelProviderFactory,
  extensions: AiChatHarnessRegistry,
): ModelClient {
  const fetchImpl = resolveFetch(extensions.modelFetch(), settings.auth);
  return new AiSdkModelClient(
    asLanguageModel(
      factory({
        ...settings,
        ...(fetchImpl !== undefined && { fetch: fetchImpl }),
      }),
      settings.provider,
    ),
    {
      provider: settings.provider,
      images: settings.images,
      reasoning: settings.reasoning,
      parallelToolCalls: settings.parallelToolCalls,
      timeoutMs: settings.timeoutMs,
      reportUsage: settings.reportUsage,
    },
  );
}

function asLanguageModel(value: unknown, provider: string): LanguageModel {
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as { doStream?: unknown }).doStream !== 'function'
  ) {
    throw new InputError(
      `model provider ${provider} must return an AI SDK language model`,
    );
  }
  return value as LanguageModel;
}

/** What the host needs to know of the configured models, by id. */
export function modelTables(configured: ReadonlyMap<string, ModelSettings>) {
  const metadata = new Map<string, ModelMetadata>();
  const requestsPerMinute = new Map<string, number>();
  // Module clients are not in this map, so the host does not retry them.
  const maxRetries = new Map<string, number>();
  const toolLoading = new Map<string, ToolLoadingOverride>();
  for (const [id, settings] of configured) {
    metadata.set(id, {
      id,
      ...(settings.title !== undefined && { title: settings.title }),
      images: settings.images,
      reasoning: settings.reasoning,
      ...(settings.contextWindow !== undefined && {
        contextWindow: settings.contextWindow,
      }),
      ...(settings.toolLoading !== undefined && {
        toolLoading: settings.toolLoading,
      }),
    });
    if (settings.requestsPerMinute !== undefined) {
      requestsPerMinute.set(id, settings.requestsPerMinute);
    }
    maxRetries.set(id, settings.maxRetries);
    if (settings.toolLoading !== undefined) {
      toolLoading.set(id, settings.toolLoading);
    }
  }
  return { metadata, requestsPerMinute, maxRetries, toolLoading };
}
