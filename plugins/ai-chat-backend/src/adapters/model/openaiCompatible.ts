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
import type { ModelProviderSettings } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { createOpenAICompatible } from './aiSdk';

/**
 * The built-in factory for `provider: openai-compatible` (the default): the
 * same baseUrl, apiKey, model, usage and parallel-tool-call semantics as the
 * previous OpenAI-compatible client.
 */
export function openaiCompatibleFactory(
  settings: ModelProviderSettings,
): LanguageModel {
  if (!settings.baseUrl) {
    throw new InputError(
      'openai-compatible models need aiChat.llm.baseUrl or aiChat.models.<id>.baseUrl',
    );
  }
  const parallel = settings.parallelToolCalls === true;
  return createOpenAICompatible({
    name: 'openai-compatible',
    baseURL: settings.baseUrl,
    ...(settings.apiKey !== undefined && { apiKey: settings.apiKey }),
    ...(settings.headers !== undefined && { headers: settings.headers }),
    includeUsage: settings.reportUsage !== false,
    ...(parallel && {
      transformRequestBody: (args: Record<string, unknown>) => {
        const tools = args.tools;
        if (!Array.isArray(tools) || tools.length === 0) return args;
        return { ...args, parallel_tool_calls: true };
      },
    }),
  }).chatModel(settings.model);
}
