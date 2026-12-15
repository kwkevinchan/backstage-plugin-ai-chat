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

import type {
  AuthService,
  DiscoveryService,
  LoggerService,
} from '@backstage/backend-plugin-api';
import { stringifyEntityRef, type Entity } from '@backstage/catalog-model';
import type { CatalogService } from '@backstage/plugin-catalog-node';
import {
  DEFAULT_CHUNK_TOKEN_LIMIT,
  chunkMarkdownDocument,
  chunkTechDocsSearchIndex,
  hashContent,
  type TechDocsSearchIndexEntry,
} from '../chunking/markdownChunker';
import type { KnowledgeChunk, KnowledgeStore } from '../store/KnowledgeStore';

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

function markExistingTechDocsSeen(
  entityRef: string,
  existingHashes: ReadonlyMap<string, string>,
  seenDocRefs: Set<string>,
): void {
  const prefix = `techdocs:${entityRef}/`;
  for (const docRef of existingHashes.keys()) {
    if (docRef.startsWith(prefix)) {
      seenDocRefs.add(docRef);
    }
  }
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

  async syncOnce(): Promise<SyncResult> {
    const ownCredentials = await this.deps.auth.getOwnServiceCredentials();
    const { items: entities } = await this.deps.catalog.getEntities(
      {},
      { credentials: ownCredentials },
    );

    const existingHashes = await this.deps.store.getDocumentHashes();
    const seenDocRefs = new Set<string>();
    let indexedDocs = 0;
    let skippedDocs = 0;
    let deletedDocs = 0;

    // 1. Sync Catalog entity descriptions & metadata.
    for (const entity of entities) {
      const entityRef = stringifyEntityRef(entity).toLowerCase();
      const docRef = `catalog:${entityRef}`;
      seenDocRefs.add(docRef);

      const { title, markdown } = entityToMarkdown(entity);
      const contentHash = hashContent(markdown);
      if (existingHashes.get(docRef) === contentHash) {
        skippedDocs += 1;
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
          indexedDocs += 1;
        } catch (err) {
          this.deps.logger.warn(
            `Failed to sync Catalog entity ${entityRef}: ${String(err)}`,
          );
        }
      }
    }

    // 2. Sync TechDocs search_index.json for entities with techdocs-ref.
    const techdocsEntities = entities.filter(e =>
      Boolean(e.metadata.annotations?.['backstage.io/techdocs-ref']),
    );

    if (techdocsEntities.length > 0) {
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

      if (!techdocsBaseUrl) {
        // Discovery or service-token lookup failed transiently; preserve
        // already-indexed TechDocs documents for existing entities.
        for (const entity of techdocsEntities) {
          markExistingTechDocsSeen(
            stringifyEntityRef(entity).toLowerCase(),
            existingHashes,
            seenDocRefs,
          );
        }
      } else {
        for (const entity of techdocsEntities) {
          const entityRef = stringifyEntityRef(entity).toLowerCase();
          const kind = entity.kind.toLowerCase();
          const namespace = (
            entity.metadata.namespace ?? 'default'
          ).toLowerCase();
          const name = entity.metadata.name.toLowerCase();
          const indexUrl = `${techdocsBaseUrl.replace(
            /\/+$/,
            '',
          )}/static/docs/${encodeURIComponent(namespace)}/${encodeURIComponent(
            kind,
          )}/${encodeURIComponent(name)}/search/search_index.json`;

          try {
            const res = await this.fetchImpl(indexUrl, {
              headers: techdocsToken
                ? { Authorization: `Bearer ${techdocsToken}` }
                : undefined,
            });
            if (!res.ok) {
              if (res.status !== 404) {
                markExistingTechDocsSeen(
                  entityRef,
                  existingHashes,
                  seenDocRefs,
                );
              }
              this.deps.logger.debug(
                `TechDocs index unavailable for ${entityRef} (${res.status})`,
              );
              continue;
            }
            const parsed = (await res.json()) as {
              docs?: TechDocsSearchIndexEntry[];
            };
            const entries = Array.isArray(parsed?.docs) ? parsed.docs : [];
            if (entries.length === 0) continue;

            const chunks = chunkTechDocsSearchIndex({
              entityRef,
              title: entity.metadata.title || entity.metadata.name,
              entries,
              chunkTokenLimit: this.chunkTokenLimit,
            });

            const byDoc = new Map<string, KnowledgeChunk[]>();
            for (const chunk of chunks) {
              const list = byDoc.get(chunk.docRef);
              if (list) list.push(chunk);
              else byDoc.set(chunk.docRef, [chunk]);
            }

            for (const [docRef, docChunks] of byDoc.entries()) {
              seenDocRefs.add(docRef);
              if (existingHashes.get(docRef) === docChunks[0].contentHash) {
                skippedDocs += 1;
                continue;
              }
              await this.deps.store.index(docChunks);
              indexedDocs += 1;
            }
          } catch (err) {
            markExistingTechDocsSeen(entityRef, existingHashes, seenDocRefs);
            this.deps.logger.warn(
              `Failed to sync TechDocs for ${entityRef}: ${String(err)}`,
            );
          }
        }
      }
    }

    // 3. Remove documents that no longer exist in Catalog or TechDocs.
    for (const existingDocRef of existingHashes.keys()) {
      if (!seenDocRefs.has(existingDocRef)) {
        await this.deps.store.deleteDocument(existingDocRef);
        deletedDocs += 1;
      }
    }

    return { indexedDocs, skippedDocs, deletedDocs };
  }
}
