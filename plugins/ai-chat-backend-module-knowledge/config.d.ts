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
       * Interval in seconds between incremental sync runs. Positive integer.
       * Default: 300.
       */
      syncIntervalSeconds?: number;
      /**
       * Sources to index. A non-empty list of `techdocs` and `catalog`.
       * Default: `['techdocs']`.
       */
      sources?: Array<'techdocs' | 'catalog'>;
      /**
       * Settings of the `catalog` source. Used only when `sources` includes
       * `catalog`.
       */
      catalog?: {
        /**
         * Entity kinds to index. A non-empty list of non-empty strings.
         * Default: `['Component', 'API', 'System', 'Domain', 'Resource']`.
         */
        kinds?: string[];
      };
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
       * Optional id of a managed embedding provider configured in
       * `aiChat.embedding` (`default`) or `aiChat.embeddings.<id>`. When both
       * this and `aiChat.knowledge.embedding` are omitted, `aiChat.embedding`
       * is reused automatically when configured; otherwise only PostgreSQL
       * full-text search is used.
       */
      embeddingId?: string;
      /**
       * Optional embedding configuration for pgvector hybrid search. Either
       * reference a managed embedding via `embeddingId` (or leave empty to
       * reuse `aiChat.embedding`), or provide inline OpenAI-compatible
       * settings (`baseUrl`, `model`, `dimensions`). Set `false` to use only
       * full-text search, even when `aiChat.embedding` is configured; it cannot
       * be combined with `aiChat.knowledge.embeddingId`.
       */
      embedding?:
        | false
        | {
            /**
             * Sources that get vectors. A non-empty list of `techdocs` and
             * `catalog`; other indexed sources use full-text search only.
             * Default: every source in `aiChat.knowledge.sources`.
             */
            sources?: Array<'techdocs' | 'catalog'>;
            /**
             * Optional id of a managed embedding provider configured in
             * `aiChat.embedding` (`default`) or `aiChat.embeddings.<id>`. Cannot be
             * combined with `aiChat.knowledge.embeddingId` or inline
             * `baseUrl`/`model`/`dimensions`/`apiKey`/`auth`.
             */
            embeddingId?: string;
            /**
             * Base URL of an inline OpenAI-compatible embeddings endpoint (without
             * trailing `/embeddings`). Must start with `http://` or `https://`.
             * Required when configuring an inline endpoint.
             */
            baseUrl?: string;
            /**
             * Embedding model name sent to the inline embeddings endpoint. Required
             * when configuring an inline endpoint.
             */
            model?: string;
            /**
             * Vector dimensionality produced by the inline model (e.g. 1536).
             * Positive integer. Required when configuring an inline endpoint.
             */
            dimensions?: number;
            /**
             * Whether to include the `dimensions` parameter in requests to the
             * inline embeddings endpoint. Some models/servers reject this
             * parameter. Default: false.
             */
            sendDimensions?: boolean;
            /**
             * Optional API key sent as `Authorization: Bearer` for an inline
             * endpoint. Cannot be combined with `auth`.
             * @visibility secret
             */
            apiKey?: string;
            /**
             * Optional OAuth 2.0 `client_credentials` authentication for an inline
             * endpoint. Mutually exclusive with `apiKey`.
             */
            auth?: {
              /** Authentication grant type. Must be `oauth2-client-credentials`. */
              type: 'oauth2-client-credentials';
              /** OAuth 2.0 token endpoint URL (`http://` or `https://`). */
              tokenUrl: string;
              /** OAuth 2.0 client identifier. */
              clientId: string;
              /**
               * OAuth 2.0 client secret.
               * @visibility secret
               */
              clientSecret: string;
              /** Optional space-delimited OAuth 2.0 scopes. */
              scope?: string;
              /** Optional OAuth 2.0 `audience` token parameter. */
              audience?: string;
              /**
               * Seconds before token expiry to proactively refresh the cached
               * access token. Non-negative integer. Defaults to 60.
               */
              refreshSkewSeconds?: number;
            };
            /**
             * Request timeout in seconds. Positive integer. Default: 30.
             */
            timeoutSeconds?: number;
          };
    };
  };
}
