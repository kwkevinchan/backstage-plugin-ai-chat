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
import type { KnowledgeChunk } from '../domain/knowledge';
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

/** The state of one sync: what the store had, what still exists, the counts. */
type SyncRun = {
  existingHashes: ReadonlyMap<string, string>;
  seenDocRefs: Set<string>;
  result: SyncResult;
};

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
 * Incrementally synchronizes Catalog entities and TechDocs `search_index.json`
 * documents into a {@link KnowledgeStore}.
 *
 * @public
 */
export class KnowledgeSyncer {
  private readonly fetchImpl: typeof fetch;
  private readonly chunkTokenLimit: number;

  constructor(private readonly deps: KnowledgeSyncerDeps) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.chunkTokenLimit = deps.chunkTokenLimit ?? DEFAULT_CHUNK_TOKEN_LIMIT;
  }

  async syncOnce(signal?: AbortSignal): Promise<SyncResult> {
    if (signal?.aborted) {
      return { indexedDocs: 0, skippedDocs: 0, deletedDocs: 0 };
    }

    const ownCredentials = await this.deps.auth.getOwnServiceCredentials();
    if (signal?.aborted) {
      return { indexedDocs: 0, skippedDocs: 0, deletedDocs: 0 };
    }

    const { items: entities } = await this.deps.catalog.getEntities(
      {},
      { credentials: ownCredentials },
    );

    const run: SyncRun = {
      existingHashes: await this.deps.store.getDocumentHashes(),
      seenDocRefs: new Set(),
      result: { indexedDocs: 0, skippedDocs: 0, deletedDocs: 0 },
    };

    await this.syncCatalogEntities(entities, run, signal);
    if (signal?.aborted) {
      return run.result;
    }

    await this.syncTechDocs(entities, ownCredentials, run, signal);
    if (signal?.aborted) {
      return run.result;
    }

    await this.deleteMissingDocuments(run, signal);

    return run.result;
  }

  /** Syncs the description and the metadata of each Catalog entity. */
  private async syncCatalogEntities(
    entities: readonly Entity[],
    run: SyncRun,
    signal?: AbortSignal,
  ): Promise<void> {
    for (const entity of entities) {
      if (signal?.aborted) return;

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
        try {
          await this.deps.store.index(chunks);
          run.result.indexedDocs += 1;
        } catch (err) {
          this.deps.logger.warn(
            `Failed to sync Catalog entity ${entityRef}: ${String(err)}`,
          );
        }
      }
    }
  }

  /** Syncs the TechDocs of the entities that have `techdocs-ref`. */
  private async syncTechDocs(
    entities: readonly Entity[],
    ownCredentials: BackstageCredentials,
    run: SyncRun,
    signal?: AbortSignal,
  ): Promise<void> {
    const techdocsEntities = entities.filter(e =>
      Boolean(e.metadata.annotations?.['backstage.io/techdocs-ref']),
    );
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
      if (signal?.aborted) return;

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
      if (signal?.aborted) return;
      run.seenDocRefs.add(docRef);
      if (run.existingHashes.get(docRef) === docChunks[0].contentHash) {
        run.result.skippedDocs += 1;
        continue;
      }
      try {
        await this.deps.store.index(docChunks);
        run.result.indexedDocs += 1;
      } catch (err) {
        this.deps.logger.warn(
          `Failed to sync TechDocs page ${docRef} for ${entityRef}: ${String(
            err,
          )}`,
        );
      }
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
