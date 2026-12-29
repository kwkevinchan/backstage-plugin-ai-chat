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

import { CATALOG_FILTER_EXISTS } from '@backstage/catalog-client';
import type { CatalogService } from '@backstage/plugin-catalog-node';
import type {
  AuthService,
  BackstageCredentials,
  DiscoveryService,
  LoggerService,
} from '@backstage/backend-plugin-api';
import { stringifyEntityRef, type Entity } from '@backstage/catalog-model';
import {
  chunkMarkdownDocument,
  chunkTechDocsSearchIndex,
  DEFAULT_CHUNK_TOKEN_LIMIT,
  hashChunkContent,
  type TechDocsSearchIndexEntry,
} from '../domain/chunking';
import {
  DEFAULT_CATALOG_KINDS,
  DEFAULT_KNOWLEDGE_SOURCES,
  type KnowledgeChunk,
  type KnowledgeSourceType,
} from '../domain/knowledge';
import type { KnowledgeStore } from './ports';

/**
 * Dependencies for {@link KnowledgeSyncer}.
 *
 * @public
 */
export interface KnowledgeSyncerDeps {
  store: KnowledgeStore;
  catalog: Pick<CatalogService, 'getEntities'>;
  auth: Pick<AuthService, 'getOwnServiceCredentials' | 'getPluginRequestToken'>;
  discovery: Pick<DiscoveryService, 'getBaseUrl'>;
  logger: LoggerService;
  fetchImpl?: typeof fetch;
  chunkTokenLimit?: number;
  /** Sources to index. Default: `['techdocs']`. */
  sources?: readonly KnowledgeSourceType[];
  /**
   * Entity kinds of the `catalog` source. Default: `Component`, `API`,
   * `System`, `Domain`, and `Resource`.
   */
  catalogKinds?: readonly string[];
  /**
   * Number of chunks collected from changed documents before one
   * `store.index()` call. Default: 64.
   */
  indexBatchSize?: number;
}

/**
 * Summary returned by {@link KnowledgeSyncer.syncOnce}.
 *
 * @public
 */
export interface SyncResult {
  indexedDocs: number;
  skippedDocs: number;
  deletedDocs: number;
}

function entityToMarkdown(entity: Entity): { title: string; markdown: string } {
  const name = entity.metadata.name;
  const title = entity.metadata.title || name;
  const spec = (entity.spec ?? {}) as Record<string, unknown>;
  const lines: string[] = [`# ${title}`];

  if (entity.metadata.description) {
    lines.push('', entity.metadata.description);
  }

  lines.push('', '## Metadata', '');
  lines.push(`- Kind: ${entity.kind}`);
  lines.push(`- Namespace: ${entity.metadata.namespace ?? 'default'}`);
  lines.push(`- Name: ${name}`);

  for (const field of ['type', 'lifecycle', 'owner', 'system'] as const) {
    const val = spec[field];
    if (typeof val === 'string' && val.length > 0) {
      lines.push(`- ${field[0].toUpperCase()}${field.slice(1)}: ${val}`);
    }
  }

  if (Array.isArray(entity.metadata.tags) && entity.metadata.tags.length > 0) {
    lines.push(`- Tags: ${entity.metadata.tags.join(', ')}`);
  }

  return { title, markdown: lines.join('\n') };
}

const TECHDOCS_REF_ANNOTATION = 'backstage.io/techdocs-ref';

const DEFAULT_INDEX_BATCH_SIZE = 64;

/** A changed document that waits for the next `store.index()` call. */
type PendingDoc = {
  /** How the warning names the document when it cannot be written. */
  label: string;
  chunks: KnowledgeChunk[];
};

/** The state of one sync: what the store had, what still exists, the counts. */
type SyncRun = {
  existingHashes: ReadonlyMap<string, string>;
  seenDocRefs: Set<string>;
  result: SyncResult;
  pending: PendingDoc[];
  /** Set on HTTP 429: the run stops indexing and deletes nothing. */
  rateLimited: boolean;
};

/** Looks for HTTP 429 in an error and in its `cause` chain. */
function isRateLimitError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    const { status, statusCode, message, cause } = current as {
      status?: unknown;
      statusCode?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    if (status === 429 || statusCode === 429) return true;
    const text = typeof current === 'string' ? current : message;
    if (
      typeof text === 'string' &&
      /HTTP 429|429 Too Many Requests/.test(text)
    ) {
      return true;
    }
    current = cause;
  }
  return false;
}

function markExistingTechDocsSeen(entityRef: string, run: SyncRun): void {
  const prefix = `techdocs:${entityRef}/`;
  for (const docRef of run.existingHashes.keys()) {
    if (docRef.startsWith(prefix)) {
      run.seenDocRefs.add(docRef);
    }
  }
}

function techDocsIndexUrl(techdocsBaseUrl: string, entity: Entity): string {
  const kind = entity.kind.toLowerCase();
  const namespace = (entity.metadata.namespace ?? 'default').toLowerCase();
  const name = entity.metadata.name.toLowerCase();
  return `${techdocsBaseUrl.replace(
    /\/+$/,
    '',
  )}/static/docs/${encodeURIComponent(namespace)}/${encodeURIComponent(
    kind,
  )}/${encodeURIComponent(name)}/search/search_index.json`;
}

/**
 * Incrementally synchronizes TechDocs `search_index.json` documents, and
 * optionally Catalog entities, into a {@link KnowledgeStore}.
 *
 * @public
 */
export class KnowledgeSyncer {
  private readonly fetchImpl: typeof fetch;
  private readonly chunkTokenLimit: number;
  private readonly sources: ReadonlySet<KnowledgeSourceType>;
  private readonly catalogKinds: readonly string[];
  private readonly indexBatchSize: number;

  constructor(private readonly deps: KnowledgeSyncerDeps) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.chunkTokenLimit = deps.chunkTokenLimit ?? DEFAULT_CHUNK_TOKEN_LIMIT;
    this.sources = new Set(deps.sources ?? DEFAULT_KNOWLEDGE_SOURCES);
    this.catalogKinds = deps.catalogKinds ?? DEFAULT_CATALOG_KINDS;
    this.indexBatchSize = deps.indexBatchSize ?? DEFAULT_INDEX_BATCH_SIZE;
  }

  async syncOnce(signal?: AbortSignal): Promise<SyncResult> {
    if (signal?.aborted) {
      return { indexedDocs: 0, skippedDocs: 0, deletedDocs: 0 };
    }

    const ownCredentials = await this.deps.auth.getOwnServiceCredentials();
    if (signal?.aborted) {
      return { indexedDocs: 0, skippedDocs: 0, deletedDocs: 0 };
    }

    const catalogEntities = this.sources.has('catalog')
      ? await this.listCatalogEntities(ownCredentials)
      : [];
    const techdocsEntities = this.sources.has('techdocs')
      ? await this.listTechDocsEntities(ownCredentials)
      : [];

    const run: SyncRun = {
      existingHashes: await this.deps.store.getDocumentHashes(),
      seenDocRefs: new Set(),
      result: { indexedDocs: 0, skippedDocs: 0, deletedDocs: 0 },
      pending: [],
      rateLimited: false,
    };

    await this.syncCatalogEntities(catalogEntities, run, signal);
    if (signal?.aborted || run.rateLimited) {
      return run.result;
    }

    await this.syncTechDocs(techdocsEntities, ownCredentials, run, signal);
    if (signal?.aborted || run.rateLimited) {
      return run.result;
    }

    await this.deleteMissingDocuments(run, signal);

    return run.result;
  }

  /** Lists the entities of the configured kinds. */
  private async listCatalogEntities(
    credentials: BackstageCredentials,
  ): Promise<Entity[]> {
    const { items } = await this.deps.catalog.getEntities(
      { filter: { kind: [...this.catalogKinds] } },
      { credentials },
    );
    const kinds = new Set(this.catalogKinds.map(kind => kind.toLowerCase()));
    return items.filter(e => kinds.has(e.kind.toLowerCase()));
  }

  /** Lists the entities that have `techdocs-ref`, of every kind. */
  private async listTechDocsEntities(
    credentials: BackstageCredentials,
  ): Promise<Entity[]> {
    const { items } = await this.deps.catalog.getEntities(
      {
        filter: {
          [`metadata.annotations.${TECHDOCS_REF_ANNOTATION}`]:
            CATALOG_FILTER_EXISTS,
        },
      },
      { credentials },
    );
    return items.filter(e =>
      Boolean(e.metadata.annotations?.[TECHDOCS_REF_ANNOTATION]),
    );
  }

  /**
   * Adds a changed document to the batch and writes the batch when it has
   * `indexBatchSize` chunks. A document is never split over two batches,
   * because `store.index()` replaces all chunks of a `docRef`.
   */
  private async queueDocument(
    doc: PendingDoc,
    run: SyncRun,
    signal?: AbortSignal,
  ): Promise<void> {
    run.pending.push(doc);
    const chunkCount = run.pending.reduce((n, d) => n + d.chunks.length, 0);
    if (chunkCount >= this.indexBatchSize) {
      await this.flushPending(run, signal);
    }
  }

  /** Writes the waiting documents with one `store.index()` call. */
  private async flushPending(
    run: SyncRun,
    signal?: AbortSignal,
  ): Promise<void> {
    const docs = run.pending.splice(0);
    if (docs.length === 0 || run.rateLimited || signal?.aborted) return;

    try {
      await this.deps.store.index(docs.flatMap(doc => doc.chunks));
      run.result.indexedDocs += docs.length;
      return;
    } catch (err) {
      if (this.stopOnRateLimit(err, run)) return;
    }

    // One document may have broken the batch: write them one by one.
    for (const doc of docs) {
      if (signal?.aborted) return;
      try {
        await this.deps.store.index(doc.chunks);
        run.result.indexedDocs += 1;
      } catch (err) {
        if (this.stopOnRateLimit(err, run)) return;
        this.deps.logger.warn(`Failed to sync ${doc.label}: ${String(err)}`);
      }
    }
  }

  private stopOnRateLimit(error: unknown, run: SyncRun): boolean {
    if (!isRateLimitError(error)) return false;
    run.rateLimited = true;
    this.deps.logger.warn(
      `Knowledge sync stopped by rate limiting (HTTP 429); nothing is deleted and the next run retries: ${String(
        error,
      )}`,
    );
    return true;
  }

  /** Syncs the description and the metadata of each Catalog entity. */
  private async syncCatalogEntities(
    entities: readonly Entity[],
    run: SyncRun,
    signal?: AbortSignal,
  ): Promise<void> {
    for (const entity of entities) {
      if (signal?.aborted || run.rateLimited) return;

      const entityRef = stringifyEntityRef(entity).toLowerCase();
      const docRef = `catalog:${entityRef}`;
      run.seenDocRefs.add(docRef);

      const { title, markdown } = entityToMarkdown(entity);
      const contentHash = hashChunkContent(markdown, this.chunkTokenLimit);
      if (run.existingHashes.get(docRef) === contentHash) {
        run.result.skippedDocs += 1;
        continue;
      }

      const chunks = chunkMarkdownDocument({
        docRef,
        entityRef,
        sourceType: 'catalog',
        title,
        markdown,
        contentHash,
        chunkTokenLimit: this.chunkTokenLimit,
      });
      if (chunks.length > 0) {
        await this.queueDocument(
          { label: `Catalog entity ${entityRef}`, chunks },
          run,
          signal,
        );
      }
    }
    await this.flushPending(run, signal);
  }

  /** Syncs the TechDocs of the entities that have `techdocs-ref`. */
  private async syncTechDocs(
    techdocsEntities: readonly Entity[],
    ownCredentials: BackstageCredentials,
    run: SyncRun,
    signal?: AbortSignal,
  ): Promise<void> {
    if (techdocsEntities.length === 0 || signal?.aborted) return;

    let techdocsBaseUrl: string | undefined;
    let techdocsToken: string | undefined;
    try {
      techdocsBaseUrl = await this.deps.discovery.getBaseUrl('techdocs');
      const tokenRes = await this.deps.auth.getPluginRequestToken({
        onBehalfOf: ownCredentials,
        targetPluginId: 'techdocs',
      });
      techdocsToken = tokenRes.token;
    } catch (err) {
      this.deps.logger.warn(
        `Knowledge sync skipped TechDocs discovery: ${String(err)}`,
      );
    }

    for (const entity of techdocsEntities) {
      if (signal?.aborted || run.rateLimited) return;

      if (techdocsBaseUrl) {
        await this.syncTechDocsOfEntity(
          entity,
          techdocsBaseUrl,
          techdocsToken,
          run,
          signal,
        );
      } else {
        // Discovery or service-token lookup failed transiently; preserve
        // already-indexed TechDocs documents for existing entities.
        markExistingTechDocsSeen(stringifyEntityRef(entity).toLowerCase(), run);
      }
    }
    await this.flushPending(run, signal);
  }

  /** Syncs the pages in the `search_index.json` of one entity. */
  private async syncTechDocsOfEntity(
    entity: Entity,
    techdocsBaseUrl: string,
    techdocsToken: string | undefined,
    run: SyncRun,
    signal?: AbortSignal,
  ): Promise<void> {
    const entityRef = stringifyEntityRef(entity).toLowerCase();
    const indexUrl = techDocsIndexUrl(techdocsBaseUrl, entity);
    let chunks: KnowledgeChunk[];
    try {
      const res = await this.fetchImpl(indexUrl, {
        headers: techdocsToken
          ? { Authorization: `Bearer ${techdocsToken}` }
          : undefined,
        ...(signal ? { signal } : {}),
      });
      if (!res.ok) {
        if (res.status !== 404) {
          markExistingTechDocsSeen(entityRef, run);
        }
        this.deps.logger.debug(
          `TechDocs index unavailable for ${entityRef} (${res.status})`,
        );
        return;
      }
      const parsed = (await res.json()) as {
        docs?: TechDocsSearchIndexEntry[];
      };
      const entries = Array.isArray(parsed?.docs) ? parsed.docs : [];
      if (entries.length === 0 || signal?.aborted) return;
      chunks = chunkTechDocsSearchIndex({
        entityRef,
        title: entity.metadata.title || entity.metadata.name,
        entries,
        chunkTokenLimit: this.chunkTokenLimit,
      });
    } catch (err) {
      if (signal?.aborted) return;
      markExistingTechDocsSeen(entityRef, run);
      this.deps.logger.warn(
        `Failed to sync TechDocs for ${entityRef}: ${String(err)}`,
      );
      return;
    }

    const byDoc = new Map<string, KnowledgeChunk[]>();
    for (const chunk of chunks) {
      const list = byDoc.get(chunk.docRef);
      if (list) list.push(chunk);
      else byDoc.set(chunk.docRef, [chunk]);
    }

    for (const [docRef, docChunks] of byDoc.entries()) {
      if (signal?.aborted || run.rateLimited) return;
      run.seenDocRefs.add(docRef);
      if (run.existingHashes.get(docRef) === docChunks[0].contentHash) {
        run.result.skippedDocs += 1;
        continue;
      }
      await this.queueDocument(
        {
          label: `TechDocs page ${docRef} for ${entityRef}`,
          chunks: docChunks,
        },
        run,
        signal,
      );
    }
  }

  /** Removes documents that no longer exist in Catalog or TechDocs. */
  private async deleteMissingDocuments(
    run: SyncRun,
    signal?: AbortSignal,
  ): Promise<void> {
    for (const existingDocRef of run.existingHashes.keys()) {
      if (signal?.aborted) return;
      if (!run.seenDocRefs.has(existingDocRef)) {
        await this.deps.store.deleteDocument(existingDocRef);
        run.result.deletedDocs += 1;
      }
    }
  }
}
