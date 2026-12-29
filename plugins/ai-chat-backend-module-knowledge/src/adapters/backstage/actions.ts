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
import { InputError, NotFoundError } from '@backstage/errors';
import type { CatalogService } from '@backstage/plugin-catalog-node';
import type { KnowledgeStore } from '../../application/ports';
import {
  MAX_ORG_DOC_TITLE_CHARS,
  draftOrgDocument,
} from '../../domain/orgDocDraft';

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
 * Registers `knowledge.search`, `knowledge.get_doc_outline`,
 * `knowledge.read_section`, and `knowledge.draft_org_doc` on the Backstage
 * Actions registry.
 *
 * All four tools enforce the caller's entity read permissions.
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
      'Searches indexed TechDocs (and Catalog entity documentation when that source is enabled) using full-text and optional pgvector hybrid retrieval (RRF), returning matching sections with heading paths and snippets filtered to entities the caller can read. Use knowledge.read_section to read full section text.',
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

  deps.actionsRegistry.register({
    name: 'knowledge.draft_org_doc',
    title: 'Draft organizational ADR or postmortem for TechDocs MR',
    description:
      'Drafts an ADR or postmortem Markdown document for a TechDocs entity, searches existing TechDocs for potentially conflicting ADRs, and returns a PR/MR specification for human review (never writes to git directly).',
    attributes: {
      readOnly: true,
      idempotent: true,
      destructive: false,
    },
    schema: {
      input: z =>
        z.object({
          kind: z
            .enum(['adr', 'postmortem'])
            .describe('Document type to draft.'),
          entityRef: z
            .string()
            .min(1)
            .describe(
              'Target Backstage Catalog entityRef owning the TechDocs.',
            ),
          title: z
            .string()
            .min(1)
            .max(MAX_ORG_DOC_TITLE_CHARS)
            .refine(s => !/[\r\n]/.test(s), {
              message: 'Title must not contain newlines',
            })
            .describe('Single-line document title (max 200 chars).'),
          context: z
            .string()
            .min(1)
            .describe(
              'Context (for ADR) or Summary & Impact (for postmortem).',
            ),
          decisionOrSummary: z
            .string()
            .min(1)
            .describe('Decision (for ADR) or Root Cause (for postmortem).'),
          consequencesOrActions: z
            .string()
            .optional()
            .describe(
              'Consequences (for ADR) or Action Items (for postmortem).',
            ),
          supersedesDocRef: z
            .string()
            .optional()
            .describe(
              'Optional docRef of a conflicting ADR to mark as "Superseded by".',
            ),
        }),
      output: z =>
        z.object({
          kind: z.enum(['adr', 'postmortem']),
          entityRef: z.string(),
          owner: z.string().optional(),
          sourceLocation: z.string().optional(),
          suggestedPath: z.string(),
          markdown: z.string(),
          supersededUpdate: z
            .object({
              targetDocRef: z.string(),
              statusBanner: z.string(),
            })
            .optional(),
          relatedDocs: z.array(
            z.object({
              docRef: z.string(),
              title: z.string(),
              headingPath: z.string(),
              snippet: z.string(),
            }),
          ),
          codeAgentSpec: z.string(),
        }),
    },
    action: async ({ input, credentials }) => {
      const entity = await deps.catalog.getEntityByRef(input.entityRef, {
        credentials,
      });
      if (!entity) {
        throw new NotFoundError('Entity not found');
      }

      const normalizedEntityRef = stringifyEntityRef(entity).toLowerCase();
      const spec = (entity.spec ?? {}) as Record<string, unknown>;
      const owner = typeof spec.owner === 'string' ? spec.owner : undefined;
      const sourceLocation =
        entity.metadata.annotations?.['backstage.io/source-location'];
      const techdocsRef =
        entity.metadata.annotations?.['backstage.io/techdocs-ref'];

      if (input.supersedesDocRef) {
        const expectedPrefix = `techdocs:${normalizedEntityRef}/`;
        if (!input.supersedesDocRef.startsWith(expectedPrefix)) {
          throw new InputError(
            `supersedesDocRef must belong to ${normalizedEntityRef} (expected prefix "${expectedPrefix}")`,
          );
        }
        const existingOutline = await deps.store.getOutline(
          input.supersedesDocRef,
        );
        if (!existingOutline) {
          throw new NotFoundError('Superseded document not found');
        }
      }

      const relatedHits = await deps.store.search(
        `${input.title} ${input.context}`,
        {
          entityRefs: [normalizedEntityRef],
          sourceTypes: ['techdocs'],
          limit: 5,
        },
      );

      const draft = draftOrgDocument({
        kind: input.kind,
        entityRef: normalizedEntityRef,
        title: input.title,
        context: input.context,
        decisionOrSummary: input.decisionOrSummary,
        consequencesOrActions: input.consequencesOrActions,
        owner,
        sourceLocation,
        techdocsRef,
        supersedesDocRef: input.supersedesDocRef,
      });

      return {
        output: {
          ...draft,
          relatedDocs: relatedHits.map(r => ({
            docRef: r.docRef,
            title: r.title,
            headingPath: r.headingPath,
            snippet: r.snippet,
          })),
        },
      };
    },
  });
}
