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
  aiChatKnowledgeModule as default,
  aiChatKnowledgeModule,
} from './module';
export {
  DEFAULT_MAX_SECTION_CHARS,
  registerKnowledgeActions,
  type RegisterKnowledgeActionsDeps,
} from './adapters/backstage/actions';
export {
  DEFAULT_CHUNK_TOKEN_LIMIT,
  chunkMarkdownDocument,
  chunkTechDocsSearchIndex,
  estimateTokens,
  hashContent,
  type ChunkMarkdownInput,
  type ChunkTechDocsInput,
  type TechDocsSearchIndexEntry,
} from './domain/chunking';
export {
  DeferredBackendEmbeddingClient,
  OpenAiCompatibleEmbeddingClient,
  type DeferredBackendEmbeddingClientOptions,
  type OpenAiCompatibleEmbeddingClientOptions,
} from './adapters/model/embeddingClients';
export type { EmbeddingClient } from './application/ports';
export type {
  KnowledgeChunk,
  KnowledgeOutline,
  KnowledgeOutlineSection,
  KnowledgeSearchFilter,
  KnowledgeSearchResult,
  KnowledgeSection,
  KnowledgeSourceType,
  ReadSectionOptions,
} from './domain/knowledge';
export type { KnowledgeStore } from './application/ports';
export {
  MemoryKnowledgeStore,
  type MemoryKnowledgeStoreOptions,
} from './adapters/inMemory/MemoryKnowledgeStore';
export {
  KNOWLEDGE_MIGRATIONS_TABLE,
  PgKnowledgeStore,
  applyKnowledgeFilters,
  assertPostgresDatabase,
  type PgKnowledgeStoreOptions,
} from './adapters/persistence/PgKnowledgeStore';
export {
  assertPgVectorReady,
  ensurePgVectorSchema,
  isPgVectorReady,
} from './adapters/persistence/pgVectorSchema';
export {
  DEFAULT_RRF_K,
  DEFAULT_STRONG_SIGNAL_RATIO,
  computeRrfScores,
  cosineSimilarity,
  hasStrongSignal,
  type RankedItem,
  type RrfScoredItem,
} from './domain/ranking';
export {
  buildSearchTokenText,
  buildTsQueryText,
  formatPgVector,
  tokenizeForSearch,
} from './domain/searchTokens';
export {
  MAX_ORG_DOC_TITLE_CHARS,
  draftOrgDocument,
  type DraftOrgDocInput,
  type DraftedOrgDoc,
  type OrgDocKind,
  type SupersededAdrUpdate,
} from './domain/orgDocDraft';
export {
  KnowledgeSyncer,
  type KnowledgeSyncerDeps,
  type SyncResult,
} from './application/KnowledgeSyncer';
