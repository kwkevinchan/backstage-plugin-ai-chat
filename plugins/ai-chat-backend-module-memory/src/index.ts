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

export {
  aiChatMemoryModule as default,
  aiChatMemoryModule,
  createAiChatMemoryModule,
  type CreateAiChatMemoryModuleOptions,
  type CreateMemoryStoreContext,
} from './module';
export type {
  MemoryEmbeddingConfig,
  MemoryExtractionModelConfig,
  MemoryModuleConfig,
} from './config';
export {
  registerMemoryActions,
  type RegisterMemoryActionsDeps,
} from './adapters/backstage/actions';
export {
  DEFAULT_CORE_MAX_CHARS,
  DEFAULT_SHORT_TERM_SEARCH_LIMIT,
  selectCoreMemories,
} from './domain/injection';
export {
  createMemoryContextProvider,
  createPersonalMemoryContextProviders,
  createPersonalMemoryCoreProvider,
  createPersonalMemoryRecallProvider,
  type MemoryContextProviderDeps,
} from './application/personalMemoryContext';
export { InMemoryExtractionQueue } from './adapters/inMemory/InMemoryExtractionQueue';
export {
  MemoryExtractionWorker,
  type MemoryExtractionWorkerDeps,
} from './application/extraction/MemoryExtractionWorker';
export { PgExtractionQueue } from './adapters/persistence/PgExtractionQueue';
export type {
  ExtractionQueueItem,
  MemoryEmbeddingClient,
  MemoryExtractionQueue,
} from './application/ports';
export {
  DeferredBackendMemoryEmbeddingClient,
  OpenAiCompatibleMemoryEmbeddingClient,
  type DeferredBackendMemoryEmbeddingClientOptions,
  type OpenAiCompatibleMemoryEmbeddingClientOptions,
} from './adapters/model/embeddingClients';
export {
  AiChatModelMemoryExtractor,
  OpenAiCompatibleMemoryExtractor,
  type AiChatModelMemoryExtractorOptions,
  type OpenAiCompatibleMemoryExtractorOptions,
} from './adapters/model/memoryExtractors';
export { HeuristicMemoryExtractor } from './application/extraction/HeuristicMemoryExtractor';
export {
  enforceSourceTrustBoundary,
  partitionRunItemsForExtraction,
  type ExtractedMemoryCandidate,
  type MemoryExtractionInput,
} from './domain/trustBoundary';
export type { MemoryExtractor } from './application/ports';
export {
  AiChatModelTextGenerator,
  OpenAiCompatibleTextGenerator,
  type AiChatModelTextGeneratorOptions,
  type OpenAiCompatibleTextGeneratorOptions,
} from './adapters/model/textGenerators';
export type {
  MemoryTextGenerationInput,
  MemoryTextGenerator,
} from './application/ports';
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
} from './application/organizeMemories';
export {
  REPO_MEMORY_STALE_DAYS,
  isRepoMemoryStale,
  matchesRepoMemoryGlob,
  parseRepoMemoryFile,
  type ParsedRepoMemoryFile,
} from './domain/repoMemoryFile';
export {
  DEFAULT_REPO_MEMORY_CACHE_TTL_SECONDS,
  DEFAULT_REPO_MEMORY_MAX_CHARS,
  createRepoMemoryContextProvider,
  type RepoMemoryContextProviderDeps,
} from './adapters/backstage/repoMemoryContext';
export {
  createMemoryRouter,
  type CreateMemoryRouterDeps,
} from './adapters/http/router';
export {
  MemoryMemoryStore,
  type MemoryMemoryStoreOptions,
} from './adapters/inMemory/MemoryMemoryStore';
export {
  DEFAULT_MAX_MEMORIES_PER_USER,
  DEFAULT_MERGE_SIMILARITY_THRESHOLD,
  DEFAULT_PROMOTION_THRESHOLD,
  DEFAULT_SHORT_TERM_TTL_DAYS,
  MAX_MEMORY_CONTENT_CHARS,
  assertUserRef,
  computeMemoryRevision,
  type MemoryKind,
  type MemoryRecord,
  type MemorySearchOptions,
  type MemorySource,
  type UpdateMemoryPatch,
  type UpsertMemoryInput,
  type UpsertMemoryResult,
} from './domain/memory';
export type {
  ApplyOrganizationResult,
  MemorySourceRef,
  OrganizeChangeInput,
} from './domain/organization';
export type {
  MemoryClock,
  MemoryStore,
  MemoryStoreCapabilities,
} from './application/ports';
export {
  MEMORY_MIGRATIONS_TABLE,
  PgMemoryStore,
  assertPostgresMemoryDatabase,
  type PgMemoryStoreOptions,
} from './adapters/persistence/PgMemoryStore';
export {
  ensureMemoryPgVectorSchema,
  isMemoryPgVectorReady,
} from './adapters/persistence/pgMemoryVectorSchema';
