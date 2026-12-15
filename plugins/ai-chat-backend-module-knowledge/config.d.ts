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
    /** Configuration for the knowledge retrieval module. */
    knowledge?: {
      /**
       * Interval in seconds between incremental TechDocs and Catalog sync runs.
       * Defaults to `300`.
       */
      syncIntervalSeconds?: number;
      /**
       * Ratio between the top full-text score and the second full-text score
       * above which full-text results are returned directly without RRF fusion.
       * Defaults to `2`.
       */
      strongSignalRatio?: number;
      /**
       * Number of candidate rows fetched per retrieval branch before fusion
       * and truncation. Defaults to `20`.
       */
      topN?: number;
      /**
       * Target token budget for each indexed search chunk. Defaults to `256`.
       */
      chunkTokenLimit?: number;
      /**
       * Maximum characters returned by a single `knowledge.read_section` call
       * when `limit` is not specified. Defaults to `12000`.
       */
      maxSectionChars?: number;
    };
  };
}
