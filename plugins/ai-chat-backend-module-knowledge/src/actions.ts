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

import type { BackstageCredentials } from '@backstage/backend-plugin-api';
import type { ActionsRegistryService } from '@backstage/backend-plugin-api/alpha';
import { stringifyEntityRef } from '@backstage/catalog-model';
import { NotFoundError } from '@backstage/errors';
import type { CatalogService } from '@backstage/plugin-catalog-node';
import type { KnowledgeStore } from './store/KnowledgeStore';

/**
 * Default maximum characters returned by `knowledge.read_section` when
 * `limit` is omitted (kept below 16 KB / `maxToolOutputChars`).
 *
 * @public
 */
export const DEFAULT_MAX_SECTION_CHARS = 12_000;

/**
 * Dependencies for {@link registerKnowledgeActions}.
 *
 * @public
 */
export interface RegisterKnowledgeActionsDeps {
  actionsRegistry: ActionsRegistryService;
  store: KnowledgeStore;
  catalog: Pick<CatalogService, 'getEntities' | 'getEntityByRef'>;
  maxSectionChars?: number;
}

async function resolveReadableEntityRefs(
  catalog: Pick<CatalogService, 'getEntities'>,
  credentials: BackstageCredentials,
): Promise<string[]> {
  const { items } = await catalog.getEntities(
    { fields: ['kind', 'metadata.namespace', 'metadata.name'] },
    { credentials },
  );
  return items.map(entity => stringifyEntityRef(entity).toLowerCase());
}

async function assertEntityReadable(
  catalog: Pick<CatalogService, 'getEntityByRef'>,
  entityRef: string,
  credentials: BackstageCredentials,
): Promise<void> {
  const entity = await catalog.getEntityByRef(entityRef, { credentials });
  if (!entity) {
    throw new NotFoundError('Document not found');
  }
}

/**
 * Registers `knowledge.search`, `knowledge.get_doc_outline`, and
 * `knowledge.read_section` on the Backstage Actions registry.
 *
 * All three tools enforce the caller's entity read permissions.
 *
 * @public
 */
export function registerKnowledgeActions(
  deps: RegisterKnowledgeActionsDeps,
): void {
  const maxSectionChars = deps.maxSectionChars ?? DEFAULT_MAX_SECTION_CHARS;

  deps.actionsRegistry.register({
    name: 'knowledge.search',
    title: 'Search organization knowledge',
    description:
      'Searches TechDocs and Catalog documentation using full-text and optional pgvector hybrid retrieval (RRF), returning matching sections with heading paths and snippets filtered to entities the caller can read. Use knowledge.read_section to read full section text.',
    attributes: {
      readOnly: true,
      idempotent: true,
      destructive: false,
    },
    schema: {
      input: z =>
        z.object({
          query: z.string().min(1).describe('Search query string.'),
          sourceTypes: z
            .array(z.enum(['techdocs', 'catalog']))
            .optional()
            .describe('Optional filter on knowledge source types.'),
          limit: z
            .number()
            .int()
            .min(1)
            .max(50)
            .optional()
            .describe('Maximum number of sections to return.'),
        }),
      output: z =>
        z.object({
          results: z.array(
            z.object({
              docRef: z.string(),
              entityRef: z.string(),
              sourceType: z.enum(['techdocs', 'catalog']),
              title: z.string(),
              sectionId: z.string(),
              headingPath: z.string(),
              snippet: z.string(),
              score: z.number(),
              strongSignal: z.boolean().optional(),
            }),
          ),
        }),
    },
    action: async ({ input, credentials }) => {
      const readableEntityRefs = await resolveReadableEntityRefs(
        deps.catalog,
        credentials,
      );
      const rawResults = await deps.store.search(input.query, {
        entityRefs: readableEntityRefs,
        sourceTypes: input.sourceTypes,
        limit: input.limit,
      });
      const results = rawResults.map(
        ({ sectionContent: _sectionContent, ...summary }) => summary,
      );
      return { output: { results } };
    },
  });

  deps.actionsRegistry.register({
    name: 'knowledge.get_doc_outline',
    title: 'Get knowledge document outline',
    description:
      'Returns the heading tree (sections and heading paths) of an indexed knowledge document.',
    attributes: {
      readOnly: true,
      idempotent: true,
      destructive: false,
    },
    schema: {
      input: z =>
        z.object({
          docRef: z.string().min(1).describe('Document reference.'),
        }),
      output: z =>
        z.object({
          docRef: z.string(),
          entityRef: z.string(),
          sourceType: z.enum(['techdocs', 'catalog']),
          title: z.string(),
          sections: z.array(
            z.object({
              sectionId: z.string(),
              headingPath: z.string(),
              heading: z.string(),
              level: z.number().int(),
            }),
          ),
        }),
    },
    action: async ({ input, credentials }) => {
      const outline = await deps.store.getOutline(input.docRef);
      if (!outline) {
        throw new NotFoundError('Document not found');
      }
      await assertEntityReadable(deps.catalog, outline.entityRef, credentials);
      return { output: outline };
    },
  });

  deps.actionsRegistry.register({
    name: 'knowledge.read_section',
    title: 'Read knowledge document section',
    description:
      'Returns the paginated full text of a section from an indexed knowledge document.',
    attributes: {
      readOnly: true,
      idempotent: true,
      destructive: false,
    },
    schema: {
      input: z =>
        z.object({
          docRef: z.string().min(1).describe('Document reference.'),
          sectionId: z
            .string()
            .min(1)
            .describe('Section identifier from search or get_doc_outline.'),
          offset: z
            .number()
            .int()
            .min(0)
            .optional()
            .describe('Character offset for pagination. Defaults to 0.'),
          limit: z
            .number()
            .int()
            .min(1)
            .max(maxSectionChars)
            .optional()
            .describe(
              `Maximum characters to return (defaults to ${maxSectionChars}).`,
            ),
        }),
      output: z =>
        z.object({
          docRef: z.string(),
          entityRef: z.string(),
          title: z.string(),
          sectionId: z.string(),
          headingPath: z.string(),
          content: z.string(),
          totalChars: z.number().int(),
          offset: z.number().int(),
          hasMore: z.boolean(),
          nextOffset: z.number().int().optional(),
        }),
    },
    action: async ({ input, credentials }) => {
      const limit = Math.min(input.limit ?? maxSectionChars, maxSectionChars);
      const section = await deps.store.readSection(
        input.docRef,
        input.sectionId,
        {
          offset: input.offset ?? 0,
          limit,
        },
      );
      if (!section) {
        throw new NotFoundError('Document not found');
      }
      await assertEntityReadable(deps.catalog, section.entityRef, credentials);
      return { output: section };
    },
  });
}
