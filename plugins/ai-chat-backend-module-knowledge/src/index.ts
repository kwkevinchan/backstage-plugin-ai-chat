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
} from './actions';
export {
  DEFAULT_CHUNK_TOKEN_LIMIT,
  chunkMarkdownDocument,
  chunkTechDocsSearchIndex,
  estimateTokens,
  hashContent,
  type ChunkMarkdownInput,
  type ChunkTechDocsInput,
  type TechDocsSearchIndexEntry,
} from './chunking/markdownChunker';
export {
  DeferredBackendEmbeddingClient,
  OpenAiCompatibleEmbeddingClient,
  type DeferredBackendEmbeddingClientOptions,
  type EmbeddingClient,
  type OpenAiCompatibleEmbeddingClientOptions,
} from './embedding/EmbeddingClient';
export type {
  KnowledgeChunk,
  KnowledgeOutline,
  KnowledgeOutlineSection,
  KnowledgeSearchFilter,
  KnowledgeSearchResult,
  KnowledgeSection,
  KnowledgeSourceType,
  KnowledgeStore,
  ReadSectionOptions,
} from './store/KnowledgeStore';
export {
  MemoryKnowledgeStore,
  type MemoryKnowledgeStoreOptions,
} from './store/MemoryKnowledgeStore';
export {
  KNOWLEDGE_MIGRATIONS_TABLE,
  PgKnowledgeStore,
  applyKnowledgeFilters,
  assertPgVectorReady,
  assertPostgresDatabase,
  ensurePgVectorSchema,
  isPgVectorReady,
  type PgKnowledgeStoreOptions,
} from './store/PgKnowledgeStore';
export {
  DEFAULT_RRF_K,
  DEFAULT_STRONG_SIGNAL_RATIO,
  buildSearchTokenText,
  buildTsQueryText,
  computeRrfScores,
  cosineSimilarity,
  formatPgVector,
  hasStrongSignal,
  tokenizeForSearch,
  type RankedItem,
  type RrfScoredItem,
} from './store/rrf';
export {
  MAX_ORG_DOC_TITLE_CHARS,
  draftOrgDocument,
  type DraftOrgDocInput,
  type DraftedOrgDoc,
  type OrgDocKind,
  type SupersededAdrUpdate,
} from './orgMemory/draftOrgDoc';
export {
  KnowledgeSyncer,
  type KnowledgeSyncerDeps,
  type SyncResult,
} from './sync/KnowledgeSyncer';
