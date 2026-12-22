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
  DEFAULT_TOKENS_PER_IMAGE,
  type ContextBudget,
  type ModelMessage,
} from './types';

/**
 * The size of a text in tokens, by its characters (V-04): the models of an
 * OpenAI compatible endpoint do not always report their usage, so this is an
 * estimate. A character of ASCII counts a quarter, any other character one,
 * which does not fall short for text in Chinese, Japanese or Korean.
 *
 * @public
 */
export function estimateTokens(text: string): number {
  let ascii = 0;
  let other = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) < 128) ascii++;
    else other++;
  }
  return Math.ceil(ascii / 4) + other;
}

export function tokensPerImageOf(budget: ContextBudget): number {
  return budget.tokensPerImage ?? DEFAULT_TOKENS_PER_IMAGE;
}

export function tokensOfMessage(
  message: ModelMessage,
  perImage: number,
): number {
  // Opaque provider payloads are not counted, for calls as for reasoning.
  const calls =
    message.role === 'assistant'
      ? JSON.stringify(
          message.toolCalls.map(
            ({ providerMetadata: _ignored, ...call }) => call,
          ),
        )
      : '';
  const reasoning =
    message.role === 'assistant' && message.reasoning
      ? estimateTokens(message.reasoning.text)
      : 0;
  const images =
    message.role === 'user' ? (message.images?.length ?? 0) * perImage : 0;
  return (
    estimateTokens(message.content) + estimateTokens(calls) + reasoning + images
  );
}
