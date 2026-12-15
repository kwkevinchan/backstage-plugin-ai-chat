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
     * Configuration for the optional knowledge retrieval backend module.
     */
    knowledge?: {
      /**
       * Interval in seconds between incremental TechDocs and Catalog sync runs.
       * Positive integer. Default: 300.
       */
      syncIntervalSeconds?: number;
      /**
       * Ratio between rank #1 and rank #2 full-text scores above which full-text
       * results are returned directly without RRF fusion. Default: 2.
       */
      strongSignalRatio?: number;
      /**
       * Candidate pool size fetched per retrieval channel before RRF fusion and
       * section deduplication. Positive integer. Default: 20.
       */
      topN?: number;
      /**
       * Target token budget per indexed small search chunk. Positive integer.
       * Default: 256.
       */
      chunkTokenLimit?: number;
      /**
       * Maximum characters returned per page by `knowledge.read_section`.
       * Positive integer. Default: 12000.
       */
      maxSectionChars?: number;
      /**
       * Optional OpenAI-compatible embedding configuration for pgvector hybrid
       * search. When omitted, only PostgreSQL full-text search is used.
       */
      embedding?: {
        /**
         * Base URL of an OpenAI-compatible embeddings endpoint (without trailing
         * `/embeddings`). Must start with `http://` or `https://`.
         */
        baseUrl: string;
        /**
         * Embedding model name sent to the embeddings endpoint.
         */
        model: string;
        /**
         * Vector dimensionality produced by the model (e.g. 1536). Positive integer.
         */
        dimensions: number;
        /**
         * Whether to include the `dimensions` parameter in requests to the
         * embeddings endpoint. Some models/servers reject this parameter.
         * Default: false.
         */
        sendDimensions?: boolean;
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
