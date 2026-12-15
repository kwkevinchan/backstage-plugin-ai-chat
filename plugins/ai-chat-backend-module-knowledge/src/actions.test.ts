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
import type {
  ActionsRegistryActionOptions,
  ActionsRegistryService,
} from '@backstage/backend-plugin-api/alpha';
import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import type { Entity } from '@backstage/catalog-model';
import { NotFoundError } from '@backstage/errors';
import { z } from 'zod';
import { registerKnowledgeActions } from './actions';
import { chunkMarkdownDocument } from './chunking/markdownChunker';
import { MemoryKnowledgeStore } from './store/MemoryKnowledgeStore';

describe('registerKnowledgeActions', () => {
  const aliceCreds = mockCredentials.user('user:default/alice');
  const bobCreds = mockCredentials.user('user:default/bob');

  const paymentsEntity: Entity = {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'Component',
    metadata: { name: 'payments', namespace: 'default' },
  };
  const secretEntity: Entity = {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'Component',
    metadata: { name: 'secret', namespace: 'default' },
  };

  function principalOf(credentials: BackstageCredentials): string {
    return (
      (credentials.principal as { userEntityRef?: string }).userEntityRef ?? ''
    );
  }

  function readableFor(credentials: BackstageCredentials): Entity[] {
    const user = principalOf(credentials);
    if (user === 'user:default/alice') return [paymentsEntity];
    if (user === 'user:default/bob') return [paymentsEntity, secretEntity];
    return [];
  }

  async function setup() {
    const store = new MemoryKnowledgeStore();
    await store.index([
      ...chunkMarkdownDocument({
        docRef: 'techdocs:component:default/payments/deploy',
        entityRef: 'component:default/payments',
        sourceType: 'techdocs',
        title: 'Payments Deploy',
        markdown: '## Rollback\n\nRollback payments with kubectl rollout undo.',
      }),
      ...chunkMarkdownDocument({
        docRef: 'techdocs:component:default/secret/deploy',
        entityRef: 'component:default/secret',
        sourceType: 'techdocs',
        title: 'Secret Deploy',
        markdown: '## Rollback\n\nSecret rollback credentials and steps.',
      }),
    ]);

    const registered = new Map<
      string,
      ActionsRegistryActionOptions<any, any, any>
    >();
    const actionsRegistry: ActionsRegistryService = {
      register: options => {
        registered.set(options.name, options as any);
      },
    };

    registerKnowledgeActions({
      actionsRegistry,
      store,
      maxSectionChars: 25,
      catalog: {
        getEntities: async (_req, opts) => ({
          items: readableFor(opts!.credentials!),
        }),
        getEntityByRef: async (ref, opts) => {
          const target = typeof ref === 'string' ? ref : '';
          return readableFor(opts!.credentials!).find(
            e =>
              `component:default/${e.metadata.name}` === target.toLowerCase(),
          );
        },
      },
    });

    return { registered };
  }

  it('registers all three tools with valid input/output schemas', async () => {
    const { registered } = await setup();
    expect(Array.from(registered.keys()).sort()).toEqual([
      'knowledge.draft_org_doc',
      'knowledge.get_doc_outline',
      'knowledge.read_section',
      'knowledge.search',
    ]);

    const searchAction = registered.get('knowledge.search')!;
    const inputSchema = searchAction.schema!.input(z as any);
    expect(() => inputSchema.parse({ query: '' })).toThrow();
    expect(inputSchema.parse({ query: 'rollback', limit: 5 })).toEqual({
      query: 'rollback',
      limit: 5,
    });
  });

  it('filters knowledge.search results by caller entity permissions', async () => {
    const { registered } = await setup();
    const search = registered.get('knowledge.search')!;

    const logger = mockServices.logger.mock();
    const aliceOut = (await search.action({
      input: { query: 'rollback' },
      credentials: aliceCreds,
      secrets: undefined,
      logger,
    })) as { output: { results: Array<Record<string, unknown>> } };

    expect(aliceOut.output.results).toHaveLength(1);
    expect(aliceOut.output.results[0].entityRef).toBe(
      'component:default/payments',
    );
    expect(aliceOut.output.results[0].snippet).toEqual(
      expect.stringContaining('kubectl rollout undo'),
    );
    expect(aliceOut.output.results[0]).not.toHaveProperty('sectionContent');

    const bobOut = (await search.action({
      input: { query: 'rollback' },
      credentials: bobCreds,
      secrets: undefined,
      logger,
    })) as { output: { results: Array<{ entityRef: string }> } };

    expect(bobOut.output.results).toHaveLength(2);
  });

  it('enforces entity permissions on knowledge.get_doc_outline and knowledge.read_section (404 on unreadable)', async () => {
    const { registered } = await setup();
    const getOutline = registered.get('knowledge.get_doc_outline')!;
    const readSection = registered.get('knowledge.read_section')!;

    const logger = mockServices.logger.mock();
    await expect(
      getOutline.action({
        input: { docRef: 'techdocs:component:default/secret/deploy' },
        credentials: aliceCreds,
        secrets: undefined,
        logger,
      }),
    ).rejects.toThrow(NotFoundError);

    await expect(
      readSection.action({
        input: {
          docRef: 'techdocs:component:default/secret/deploy',
          sectionId: 'rollback',
        },
        credentials: aliceCreds,
        secrets: undefined,
        logger,
      }),
    ).rejects.toThrow(NotFoundError);

    // Readable entity succeeds and respects maxSectionChars pagination.
    const outline = (await getOutline.action({
      input: { docRef: 'techdocs:component:default/payments/deploy' },
      credentials: aliceCreds,
      secrets: undefined,
      logger,
    })) as { output: { sections: Array<{ sectionId: string }> } };
    expect(outline.output.sections).toHaveLength(1);

    const page1 = (await readSection.action({
      input: {
        docRef: 'techdocs:component:default/payments/deploy',
        sectionId: 'rollback',
      },
      credentials: aliceCreds,
      secrets: undefined,
      logger,
    })) as {
      output: { content: string; hasMore: boolean; nextOffset?: number };
    };
    expect(page1.output.content.length).toBeLessThanOrEqual(25);
    expect(page1.output.hasMore).toBe(true);
    expect(page1.output.nextOffset).toBe(25);
  });

  it('drafts an org ADR with relatedDocs and enforces entity permissions on knowledge.draft_org_doc', async () => {
    const { registered } = await setup();
    const draftAction = registered.get('knowledge.draft_org_doc')!;
    const logger = mockServices.logger.mock();

    // Unreadable entity -> 404 NotFoundError.
    await expect(
      draftAction.action({
        input: {
          kind: 'adr',
          entityRef: 'component:default/secret',
          title: 'Secret ADR',
          context: 'Context',
          decisionOrSummary: 'Decision',
        },
        credentials: aliceCreds,
        secrets: undefined,
        logger,
      }),
    ).rejects.toThrow(NotFoundError);

    // Readable entity -> drafts ADR and surfaces related TechDocs.
    const out = (await draftAction.action({
      input: {
        kind: 'adr',
        entityRef: 'component:default/payments',
        title: 'Automate Rollback',
        context: 'Rollback payments safely on failed health checks.',
        decisionOrSummary: 'Use automated kubectl rollout undo.',
        supersedesDocRef: 'techdocs:component:default/payments/deploy',
      },
      credentials: aliceCreds,
      secrets: undefined,
      logger,
    })) as {
      output: {
        suggestedPath: string;
        markdown: string;
        relatedDocs: Array<{ docRef: string }>;
        supersededUpdate?: { targetDocRef: string; statusBanner: string };
      };
    };

    expect(out.output.suggestedPath).toMatch(
      /^docs\/adr\/ADR-\d{8}-automate-rollback\.md$/,
    );
    expect(out.output.relatedDocs.map(d => d.docRef)).toContain(
      'techdocs:component:default/payments/deploy',
    );
    expect(out.output.supersededUpdate?.statusBanner).toContain(
      'Superseded by',
    );

    // Cross-entity supersedesDocRef is rejected.
    await expect(
      draftAction.action({
        input: {
          kind: 'adr',
          entityRef: 'component:default/payments',
          title: 'Cross Entity Ref',
          context: 'ctx',
          decisionOrSummary: 'dec',
          supersedesDocRef: 'techdocs:component:default/secret/deploy',
        },
        credentials: aliceCreds,
        secrets: undefined,
        logger,
      }),
    ).rejects.toThrow(/must belong to component:default\/payments/i);

    // Non-existent supersedesDocRef returns 404.
    await expect(
      draftAction.action({
        input: {
          kind: 'adr',
          entityRef: 'component:default/payments',
          title: 'Missing Target',
          context: 'ctx',
          decisionOrSummary: 'dec',
          supersedesDocRef: 'techdocs:component:default/payments/missing',
        },
        credentials: aliceCreds,
        secrets: undefined,
        logger,
      }),
    ).rejects.toThrow(NotFoundError);
  });
});
