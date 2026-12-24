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

export { aiChatMemoryModule as default, aiChatMemoryModule } from './module';
export {
  registerMemoryActions,
  type RegisterMemoryActionsDeps,
} from './actions';
export {
  DEFAULT_CORE_MAX_CHARS,
  DEFAULT_SHORT_TERM_SEARCH_LIMIT,
  createMemoryContextProvider,
  selectCoreMemories,
  type MemoryContextProviderDeps,
} from './context/memoryContextProvider';
export {
  InMemoryExtractionQueue,
  MemoryExtractionWorker,
  PgExtractionQueue,
  type ExtractionQueueItem,
  type MemoryExtractionQueue,
  type MemoryExtractionWorkerDeps,
} from './extraction/ExtractionQueue';
export {
  AiChatModelMemoryExtractor,
  HeuristicMemoryExtractor,
  OpenAiCompatibleMemoryExtractor,
  enforceSourceTrustBoundary,
  partitionRunItemsForExtraction,
  type AiChatModelMemoryExtractorOptions,
  type ExtractedMemoryCandidate,
  type MemoryExtractionInput,
  type MemoryExtractor,
  type OpenAiCompatibleMemoryExtractorOptions,
} from './extraction/MemoryExtractor';
export {
  AiChatModelTextGenerator,
  OpenAiCompatibleTextGenerator,
  type AiChatModelTextGeneratorOptions,
  type MemoryTextGenerationInput,
  type MemoryTextGenerator,
  type OpenAiCompatibleTextGeneratorOptions,
} from './extraction/textGenerator';
export {
  DEFAULT_ORGANIZE_TIMEOUT_SECONDS,
  LlmMemoryOrganizer,
  MAX_ORGANIZE_PROMPT_CHARS,
  MemoryOrganizeUnavailableError,
  type LlmMemoryOrganizerOptions,
  type MemoryOrganizePreview,
  type MemoryOrganizePreviewChange,
  type MemoryOrganizeSource,
  type MemoryOrganizer,
} from './organize/MemoryOrganizer';
export {
  REPO_MEMORY_STALE_DAYS,
  isRepoMemoryStale,
  matchesRepoMemoryGlob,
  parseRepoMemoryFile,
  type ParsedRepoMemoryFile,
} from './repo/repoMemoryParser';
export {
  DEFAULT_REPO_MEMORY_CACHE_TTL_SECONDS,
  DEFAULT_REPO_MEMORY_MAX_CHARS,
  createRepoMemoryContextProvider,
  type RepoMemoryContextProviderDeps,
} from './repo/repoMemoryProvider';
export { createMemoryRouter, type CreateMemoryRouterDeps } from './router';
export {
  MemoryMemoryStore,
  type MemoryMemoryStoreOptions,
} from './store/MemoryMemoryStore';
export {
  DEFAULT_MAX_MEMORIES_PER_USER,
  DEFAULT_MERGE_SIMILARITY_THRESHOLD,
  DEFAULT_PROMOTION_THRESHOLD,
  DEFAULT_SHORT_TERM_TTL_DAYS,
  MAX_MEMORY_CONTENT_CHARS,
  assertUserRef,
  computeMemoryRevision,
  type ApplyOrganizationResult,
  type MemoryClock,
  type MemoryKind,
  type MemoryRecord,
  type MemorySearchOptions,
  type MemorySource,
  type MemorySourceRef,
  type MemoryStore,
  type MemoryStoreCapabilities,
  type OrganizeChangeInput,
  type UpdateMemoryPatch,
  type UpsertMemoryInput,
  type UpsertMemoryResult,
} from './store/MemoryStore';
export {
  MEMORY_MIGRATIONS_TABLE,
  PgMemoryStore,
  assertPostgresMemoryDatabase,
  type PgMemoryStoreOptions,
} from './store/PgMemoryStore';
