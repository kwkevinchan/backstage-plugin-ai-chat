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

import type { Config } from '@backstage/config';
import { InputError } from '@backstage/errors';
import {
  DEFAULT_MODEL_PROVIDER,
  type ProviderAuthConfig,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { ToolLoadingOverride } from '../application/toolLoading';
import { readNamedEntries, readProvider, readProviderAuth } from './providers';
import { positiveInt, trimmedText } from './readers';
import { readModelToolLoadingOverride } from './toolLoading';

const DEFAULT_TIMEOUT_SECONDS = 120;
const MAX_MODEL_TITLE_LENGTH = 120;

/** One model server (X-09): `aiChat.llm`, or an entry of `aiChat.models`. */
export interface ModelSettings {
  /** Named factory; `openai-compatible` is built in. */
  provider: string;
  /** Required when `provider` is `openai-compatible`; optional for other providers. */
  baseUrl?: string;
  apiKey?: string;
  /** Optional OAuth 2.0 `client_credentials` auth (mutually exclusive with `apiKey`). */
  auth?: ProviderAuthConfig;
  model: string;
  timeoutMs: number;
  /**
   * Extra attempts after a failed request that produced no output yet.
   * `0` sends the request once.
   */
  maxRetries: number;
  /** The model reads images (IN-05). */
  images: boolean;
  /** The model may ask for more than one tool in one answer. */
  parallelToolCalls: boolean;
  /** Model calls per minute, over all backends (P-06). No limit when absent. */
  requestsPerMinute?: number;
  /** Ask the server for the tokens of each streamed answer (O-01). */
  reportUsage: boolean;
  /** Optional display name shown in the model selector. */
  title?: string;
  /** Whether the model supports configurable reasoning effort (`low`, `medium`, `high`). */
  reasoning: boolean;
  /** Optional context window size in tokens. */
  contextWindow?: number;
  /** Optional progressive tool loading overrides for this model. */
  toolLoading?: ToolLoadingOverride;
}

/**
 * One model server, at `key` of the `aiChat` section: `llm`, or
 * `models.<id>`.
 */
export function readModel(config: Config, key: string): ModelSettings {
  const rateKey = `${key}.requestsPerMinute`;
  const provider = readProvider(config, key, DEFAULT_MODEL_PROVIDER);
  const rawBaseUrl =
    provider === DEFAULT_MODEL_PROVIDER
      ? config.getString(`${key}.baseUrl`)
      : config.getOptionalString(`${key}.baseUrl`);
  const baseUrl = rawBaseUrl?.replace(/\/+$/, '');
  if (baseUrl !== undefined && !/^https?:\/\//.test(baseUrl)) {
    throw new InputError(
      `aiChat.${key}.baseUrl must start with http:// or https://`,
    );
  }
  const rawTitle = config.getOptionalString(`${key}.title`);
  const title =
    rawTitle === undefined
      ? undefined
      : trimmedText(rawTitle, `aiChat.${key}.title`, MAX_MODEL_TITLE_LENGTH);
  const apiKey = config.getOptionalString(`${key}.apiKey`);
  const auth = readProviderAuth(config, key, apiKey);
  const contextWindowKey = `${key}.contextWindow`;
  const toolLoading = readModelToolLoadingOverride(config, key);
  return {
    provider,
    ...(baseUrl !== undefined && { baseUrl }),
    apiKey,
    ...(auth !== undefined && { auth }),
    model: config.getString(`${key}.model`),
    timeoutMs:
      positiveInt(config, `${key}.timeoutSeconds`, DEFAULT_TIMEOUT_SECONDS) *
      1000,
    maxRetries: positiveInt(config, `${key}.maxRetries`, 2, 0, 5),
    images: config.getOptionalBoolean(`${key}.images`) ?? false,
    parallelToolCalls:
      config.getOptionalBoolean(`${key}.parallelToolCalls`) ?? false,
    reportUsage: config.getOptionalBoolean(`${key}.reportUsage`) ?? true,
    ...(title !== undefined && { title }),
    reasoning: config.getOptionalBoolean(`${key}.reasoning`) ?? false,
    ...(config.getOptional(contextWindowKey) !== undefined && {
      contextWindow: positiveInt(config, contextWindowKey, 1),
    }),
    ...(config.getOptional(rateKey) !== undefined && {
      requestsPerMinute: positiveInt(config, rateKey, 1),
    }),
    ...(toolLoading !== undefined && { toolLoading }),
  };
}

/** `aiChat.models`: the models besides `aiChat.llm`, which is `default`. */
export function readModels(config: Config): Map<string, ModelSettings> {
  return readNamedEntries(
    config,
    'models',
    'the model default is aiChat.llm',
    key => readModel(config, key),
  );
}
