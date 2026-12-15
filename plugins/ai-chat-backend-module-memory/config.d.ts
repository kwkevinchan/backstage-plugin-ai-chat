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

export interface Config {
  aiChat?: {
    /**
     * Configuration for the optional personal memory backend module.
     */
    memory?: {
      /**
       * Maximum total memories (short-term + long-term) stored per user.
       * Positive integer. Default: 200.
       */
      maxMemoriesPerUser?: number;
      /**
       * Lifetime in days for short-term memories before expiration (extended
       * on each run in which the memory is used). Positive integer. Default: 30.
       */
      shortTermTtlDays?: number;
      /**
       * Number of distinct runs a short-term memory must be used in before it
       * is promoted to long-term. Positive integer. Default: 3.
       */
      promotionThreshold?: number;
      /**
       * Maximum total characters of core long-term memories injected by the
       * ContextProvider per call. Positive integer. Default: 4000.
       */
      coreMaxChars?: number;
      /**
       * Maximum number of short-term memories retrieved per step for context
       * injection. Positive integer. Default: 5.
       */
      shortTermSearchLimit?: number;
      /**
       * Interval in seconds between background memory extraction scheduler runs.
       * Positive integer. Default: 60.
       */
      extractionIntervalSeconds?: number;
      /**
       * Optional OpenAI-compatible Chat Completions endpoint used for
       * background memory extraction. When omitted, a deterministic local
       * extractor handles explicit user preference statements.
       */
      extractionModel?: {
        /**
         * Base URL of the OpenAI-compatible API (without trailing
         * `/chat/completions`). Must start with `http://` or `https://`.
         */
        baseUrl: string;
        /**
         * Model name sent to the extraction endpoint.
         */
        model: string;
        /**
         * Optional API key sent as `Authorization: Bearer`.
         * @visibility secret
         */
        apiKey?: string;
        /**
         * Request timeout in seconds. Positive integer. Default: 30.
         */
        timeoutSeconds?: number;
      };
    };
  };
}
