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
  AiChatEmbeddingClient,
  EmbeddingProviderFactory,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { wrapEmbeddingProviderResult } from '../adapters/model/AiSdkEmbeddingClient';
import type { AiChatHarnessRegistry } from '../adapters/backstage/AiChatHarnessRegistry';
import { builtInEmbeddingProviders } from '../adapters/model/builtInEmbeddingProviders';
import { DEFAULT_MODEL_ID } from '../application';
import type { AiChatConfig } from '../config';
import type { EmbeddingSettings } from '../config/embeddings';
import { providerFactories, resolveFetch } from './providers';

/** The configured embedding clients by id; `aiChat.embedding` is `default`. */
export function wireEmbeddingClients(
  aiChat: AiChatConfig,
  extensions: AiChatHarnessRegistry,
): Map<string, AiChatEmbeddingClient> {
  const configured = new Map<string, EmbeddingSettings>();
  if (aiChat.embedding) configured.set(DEFAULT_MODEL_ID, aiChat.embedding);
  for (const [id, settings] of aiChat.embeddings) configured.set(id, settings);
  const factories = providerFactories(
    'embedding',
    builtInEmbeddingProviders(),
    extensions.embeddingProviders(),
    configured,
  );
  return new Map(
    [...configured].map(([id, settings]) => [
      id,
      embeddingClientOf(
        settings,
        factories.get(settings.provider)!,
        extensions.modelFetch(),
      ),
    ]),
  );
}

function embeddingClientOf(
  settings: EmbeddingSettings,
  factory: EmbeddingProviderFactory,
  baseFetch: typeof fetch | undefined,
): AiChatEmbeddingClient {
  const fetchImpl = resolveFetch(baseFetch, settings.auth);
  const providerSettings = {
    model: settings.model,
    dimensions: settings.dimensions,
    sendDimensions: settings.sendDimensions,
    ...(settings.apiKey !== undefined && { apiKey: settings.apiKey }),
    ...(settings.baseUrl !== undefined && { baseUrl: settings.baseUrl }),
    timeoutMs: settings.timeoutMs,
    ...(settings.auth !== undefined && { auth: settings.auth }),
    ...(fetchImpl !== undefined && { fetch: fetchImpl }),
  };
  return wrapEmbeddingProviderResult(
    factory(providerSettings),
    { ...providerSettings, batchSize: settings.batchSize },
    settings.provider,
  );
}
