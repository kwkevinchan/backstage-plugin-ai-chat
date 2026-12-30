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

import { mockCredentials, mockServices } from '@backstage/backend-test-utils';
import type { UrlReaderService } from '@backstage/backend-plugin-api';
import type { CatalogService } from '@backstage/plugin-catalog-node';
import type { StepContext } from '@kwkevinchan/ai-chat-harness';
import {
  CATALOG_SKILL_PROVIDER_ID,
  SKILL_PATH_ANNOTATION,
  createCatalogSkillProvider,
  resolveSkillUrl,
} from './catalogSkillProvider';
import { MAX_SKILL_FILE_BYTES } from './skillMarkdown';

function stepContext(
  credentials?: ReturnType<typeof mockCredentials.user>,
): StepContext {
  return {
    sessionId: 'session-1',
    runId: 'run-1',
    principal: credentials
      ? {
          userRef: 'user:default/jane',
          ownershipRefs: ['user:default/jane'],
          credentials,
        }
      : {},
    agentId: 'default',
    step: 1,
    signal: new AbortController().signal,
  };
}

function makeEntity(overrides: {
  name: string;
  namespace?: string;
  title?: string;
  description?: string;
  annotations?: Record<string, string>;
  spec?: Record<string, unknown>;
}) {
  return {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'AiResource',
    metadata: {
      name: overrides.name,
      ...(overrides.namespace && { namespace: overrides.namespace }),
      ...(overrides.title !== undefined && { title: overrides.title }),
      ...(overrides.description !== undefined && {
        description: overrides.description,
      }),
      annotations: overrides.annotations ?? {
        'backstage.io/managed-by-location': `url:https://github.com/example/skills/blob/main/${overrides.name}/catalog-info.yaml`,
        'backstage.io/source-location': `url:https://github.com/example/skills/tree/main/${overrides.name}`,
      },
    },
    spec: {
      type: 'skill',
      lifecycle: 'production',
      ...overrides.spec,
    },
  };
}

function mockUrlReader(
  responses: Record<string, string | Buffer | (() => Promise<Buffer>)>,
) {
  const readUrl = jest.fn(async (url: string) => {
    const entry = responses[url];
    if (entry === undefined) {
      throw new Error(`404 Not Found: ${url}`);
    }
    return {
      buffer: async () => {
        if (typeof entry === 'function') return entry();
        return typeof entry === 'string' ? Buffer.from(entry, 'utf8') : entry;
      },
      etag: 'etag-1',
      stream: jest.fn(),
    };
  });
  return { readUrl } as unknown as Pick<UrlReaderService, 'readUrl'> & {
    readUrl: jest.Mock;
  };
}

describe('createCatalogSkillProvider', () => {
  it('queries Catalog with the user credentials and loads SKILL.md lazily through UrlReader', async () => {
    const logger = mockServices.logger.mock();
    const janeCreds = mockCredentials.user('user:default/jane');
    const bobCreds = mockCredentials.user('user:default/bob');
    const getEntities = jest.fn(async (_req, opts) => ({
      items:
        opts?.credentials === janeCreds
          ? [
              makeEntity({
                name: 'deploy-triage',
                description: 'Troubleshoot failed deployments.',
              }),
            ]
          : [],
    }));
    const catalog = { getEntities } as unknown as Pick<
      CatalogService,
      'getEntities'
    >;
    const urlReader = mockUrlReader({
      'https://github.com/example/skills/tree/main/deploy-triage/SKILL.md': [
        '---',
        'name: deploy-triage',
        'description: Troubleshoot failed deployments.',
        '---',
        '# Deploy Triage',
        'Check pod logs first.',
      ].join('\n'),
    });

    const provider = createCatalogSkillProvider({
      catalog,
      urlReader,
      logger,
      cacheTtlSeconds: 300,
    });
    expect(provider.id).toBe(CATALOG_SKILL_PROVIDER_ID);

    // Unauthorized user gets no skills from Catalog
    const bobSkills = await provider.provide(stepContext(bobCreds));
    expect(bobSkills).toEqual([]);
    expect(getEntities).toHaveBeenCalledWith(
      { filter: { kind: 'AiResource', 'spec.type': 'skill' } },
      { credentials: bobCreds },
    );

    // Authorized user sees metadata; UrlReader is not called until load()
    const janeSkills = await provider.provide(stepContext(janeCreds));
    expect(janeSkills).toHaveLength(1);
    expect(janeSkills[0]).toMatchObject({
      id: 'deploy-triage',
      description: 'Troubleshoot failed deployments.',
    });
    expect(urlReader.readUrl).not.toHaveBeenCalled();

    const body = await janeSkills[0].load(stepContext(janeCreds));
    expect(body).toBe('# Deploy Triage\nCheck pod logs first.');
    expect(urlReader.readUrl).toHaveBeenCalledTimes(1);
  });

  it('returns empty list without calling Catalog when principal has no credentials', async () => {
    const logger = mockServices.logger.mock();
    const getEntities = jest.fn();
    const provider = createCatalogSkillProvider({
      catalog: { getEntities } as unknown as Pick<
        CatalogService,
        'getEntities'
      >,
      urlReader: mockUrlReader({}),
      logger,
      cacheTtlSeconds: 300,
    });

    const skills = await provider.provide(stepContext(undefined));
    expect(skills).toEqual([]);
    expect(getEntities).not.toHaveBeenCalled();
  });

  it('filters entities by configured agents and lifecycle', async () => {
    const logger = mockServices.logger.mock();
    const creds = mockCredentials.user('user:default/jane');
    const catalog = {
      getEntities: jest.fn(async () => ({
        items: [
          makeEntity({
            name: 'prod-sre',
            spec: {
              type: 'skill',
              lifecycle: 'production',
              agents: ['sre', 'oncall'],
            },
          }),
          makeEntity({
            name: 'exp-sre',
            spec: {
              type: 'skill',
              lifecycle: 'experimental',
              agents: ['sre'],
            },
          }),
          makeEntity({
            name: 'prod-docs',
            spec: {
              type: 'skill',
              lifecycle: 'production',
              agents: ['docs'],
            },
          }),
          makeEntity({
            name: 'no-agents',
            spec: {
              type: 'skill',
              lifecycle: 'production',
            },
          }),
        ],
      })),
    } as unknown as Pick<CatalogService, 'getEntities'>;

    const provider = createCatalogSkillProvider({
      catalog,
      urlReader: mockUrlReader({}),
      logger,
      agents: ['sre'],
      lifecycle: ['production'],
      cacheTtlSeconds: 300,
    });

    const skills = await provider.provide(stepContext(creds));
    expect(skills.map(s => s.id)).toEqual(['prod-sre']);
  });

  it('caches SKILL.md content until TTL expires and respects cacheTtlSeconds: 0', async () => {
    const logger = mockServices.logger.mock();
    const creds = mockCredentials.user('user:default/jane');
    const catalog = {
      getEntities: jest.fn(async () => ({
        items: [makeEntity({ name: 'cached-skill' })],
      })),
    } as unknown as Pick<CatalogService, 'getEntities'>;
    let version = 0;
    const urlReader = mockUrlReader({
      'https://github.com/example/skills/tree/main/cached-skill/SKILL.md':
        async () => {
          version += 1;
          return Buffer.from(`# Version ${version}`, 'utf8');
        },
    });
    let currentTime = 1_000_000;
    const provider = createCatalogSkillProvider({
      catalog,
      urlReader,
      logger,
      cacheTtlSeconds: 60,
      now: () => currentTime,
    });

    const [skill] = await provider.provide(stepContext(creds));
    expect(await skill.load(stepContext(creds))).toBe('# Version 1');
    currentTime += 30_000;
    expect(await skill.load(stepContext(creds))).toBe('# Version 1');
    expect(urlReader.readUrl).toHaveBeenCalledTimes(1);

    currentTime += 31_000;
    expect(await skill.load(stepContext(creds))).toBe('# Version 2');
    expect(urlReader.readUrl).toHaveBeenCalledTimes(2);

    // cacheTtlSeconds: 0 disables caching
    const uncached = createCatalogSkillProvider({
      catalog,
      urlReader,
      logger,
      cacheTtlSeconds: 0,
      now: () => currentTime,
    });
    const [uncachedSkill] = await uncached.provide(stepContext(creds));
    expect(await uncachedSkill.load(stepContext(creds))).toBe('# Version 3');
    expect(await uncachedSkill.load(stepContext(creds))).toBe('# Version 4');
    expect(urlReader.readUrl).toHaveBeenCalledTimes(4);
  });

  it('handles Catalog and UrlReader failures gracefully without leaking raw errors', async () => {
    const logger = mockServices.logger.mock();
    const creds = mockCredentials.user('user:default/jane');

    const failingCatalog = createCatalogSkillProvider({
      catalog: {
        getEntities: jest.fn(async () => {
          throw new Error('catalog down');
        }),
      } as unknown as Pick<CatalogService, 'getEntities'>,
      urlReader: mockUrlReader({}),
      logger,
      cacheTtlSeconds: 60,
    });
    expect(await failingCatalog.provide(stepContext(creds))).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to query catalog for AiResource skills',
      expect.objectContaining({ runId: 'run-1', errorName: 'Error' }),
    );

    const failingReader = createCatalogSkillProvider({
      catalog: {
        getEntities: jest.fn(async () => ({
          items: [
            makeEntity({ name: 'missing-doc' }),
            makeEntity({ name: 'oversized-doc' }),
          ],
        })),
      } as unknown as Pick<CatalogService, 'getEntities'>,
      urlReader: mockUrlReader({
        'https://github.com/example/skills/tree/main/oversized-doc/SKILL.md':
          Buffer.alloc(MAX_SKILL_FILE_BYTES + 1, 'a'),
      }),
      logger,
      cacheTtlSeconds: 60,
    });

    const skills = await failingReader.provide(stepContext(creds));
    const missing = skills.find(s => s.id === 'missing-doc')!;
    const oversized = skills.find(s => s.id === 'oversized-doc')!;
    await expect(missing.load(stepContext(creds))).rejects.toThrow(
      'Could not load skill missing-doc.',
    );
    await expect(oversized.load(stepContext(creds))).rejects.toThrow(
      'Could not load skill oversized-doc.',
    );
  });

  it('skips every entity of a name that two namespaces share, with a warning', async () => {
    const logger = mockServices.logger.mock();
    const creds = mockCredentials.user('user:default/jane');
    const catalog = {
      getEntities: jest.fn(async () => ({
        items: [
          makeEntity({
            name: 'shared',
            namespace: 'team-b',
            description: 'From team-b',
          }),
          makeEntity({
            name: 'shared',
            namespace: 'default',
            description: 'From default',
          }),
        ],
      })),
    } as unknown as Pick<CatalogService, 'getEntities'>;

    const provider = createCatalogSkillProvider({
      catalog,
      urlReader: mockUrlReader({}),
      logger,
      cacheTtlSeconds: 60,
    });

    const skills = await provider.provide(stepContext(creds));
    expect(skills).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      'Skipping duplicate catalog AiResource skill id',
      {
        skillId: 'shared',
        entityRefs: 'airesource:default/shared, airesource:team-b/shared',
      },
    );
  });

  it('reads spec.tools from catalog AiResource entities and warns while skipping invalid or excess entries', async () => {
    const valid = makeEntity({
      name: 'k8s-ops',
      spec: {
        type: 'skill',
        tools: ['  k8s:* ', 'catalog:get-catalog-entity'],
      },
    });
    const mixed = makeEntity({
      name: 'mixed-tools',
      spec: {
        type: 'skill',
        tools: [
          'ok:one',
          123,
          '   ',
          'x'.repeat(201),
          ...Array.from({ length: 52 }, (_, i) => `extra:t${i}`),
        ],
      },
    });
    const nonArray = makeEntity({
      name: 'non-array-tools',
      spec: {
        type: 'skill',
        tools: 'not-an-array',
      },
    });

    const creds = mockCredentials.user('user:default/jane');
    const catalog = {
      getEntities: jest.fn(async () => ({ items: [valid, mixed, nonArray] })),
    } as unknown as Pick<CatalogService, 'getEntities'>;
    const logger = mockServices.logger.mock();
    const provider = createCatalogSkillProvider({
      catalog,
      urlReader: mockUrlReader({}),
      logger,
      cacheTtlSeconds: 60,
    });

    const skills = await provider.provide(stepContext(creds));
    const byId = new Map(skills.map(s => [s.id, s]));
    expect(byId.get('k8s-ops')?.tools).toEqual([
      'k8s:*',
      'catalog:get-catalog-entity',
    ]);
    expect(byId.get('mixed-tools')?.tools).toHaveLength(50);
    expect(byId.get('mixed-tools')?.tools?.[0]).toBe('ok:one');
    expect(byId.get('non-array-tools')?.tools).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      'Skipped invalid or excess spec.tools entries on catalog AiResource skill',
      expect.objectContaining({
        entityRef: 'airesource:default/mixed-tools',
        skippedInvalid: 3,
        truncated: true,
      }),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      'Ignoring invalid spec.tools on catalog AiResource skill',
      expect.objectContaining({
        entityRef: 'airesource:default/non-array-tools',
      }),
    );
  });
});

describe('resolveSkillUrl', () => {
  it('resolves from source-location, origin-location, and custom skill-path annotation', () => {
    expect(
      resolveSkillUrl(
        makeEntity({
          name: 's1',
          annotations: {
            'backstage.io/managed-by-location':
              'url:https://github.com/org/repo/blob/main/catalog-info.yaml',
            'backstage.io/source-location':
              'url:https://github.com/org/repo/tree/main/skills/s1',
          },
        }),
      ),
    ).toBe('https://github.com/org/repo/tree/main/skills/s1/SKILL.md');

    expect(
      resolveSkillUrl(
        makeEntity({
          name: 's2',
          annotations: {
            'backstage.io/managed-by-origin-location':
              'url:https://github.com/org/repo/blob/main/skills/s2/catalog-info.yaml',
          },
        }),
      ),
    ).toBe('https://github.com/org/repo/blob/main/skills/s2/SKILL.md');

    expect(
      resolveSkillUrl(
        makeEntity({
          name: 's3',
          annotations: {
            'backstage.io/managed-by-location':
              'url:https://github.com/org/repo/blob/main/skills/s3/catalog-info.yaml',
            [SKILL_PATH_ANNOTATION]: 'prompts/instructions.md',
          },
        }),
      ),
    ).toBe(
      'https://github.com/org/repo/blob/main/skills/s3/prompts/instructions.md',
    );

    expect(
      resolveSkillUrl(
        makeEntity({
          name: 's4',
          annotations: {
            [SKILL_PATH_ANNOTATION]:
              'https://raw.githubusercontent.com/org/repo/main/SKILL.md',
          },
        }),
        ['https://raw.githubusercontent.com/org/'],
      ),
    ).toBe('https://raw.githubusercontent.com/org/repo/main/SKILL.md');
  });

  it('reads only the repository of the entity file, unless a URL is allowed', () => {
    const entityFile =
      'url:https://github.com/org/repo/blob/main/catalog-info.yaml';
    const other = 'https://github.com/org/private/blob/main/SKILL.md';
    const bySourceLocation = makeEntity({
      name: 'other-source',
      annotations: {
        'backstage.io/managed-by-location': entityFile,
        'backstage.io/source-location':
          'url:https://github.com/org/private/tree/main/',
      },
    });
    const bySkillPath = (path: string) =>
      makeEntity({
        name: 'other-path',
        annotations: {
          'backstage.io/managed-by-location': entityFile,
          [SKILL_PATH_ANNOTATION]: path,
        },
      });

    expect(resolveSkillUrl(bySourceLocation)).toBeUndefined();
    expect(resolveSkillUrl(bySkillPath(other))).toBeUndefined();
    // An absolute URL needs the allowed list also for the own repository.
    expect(
      resolveSkillUrl(
        bySkillPath('https://github.com/org/repo/blob/main/SKILL.md'),
      ),
    ).toBeUndefined();
    expect(
      resolveSkillUrl(bySkillPath('%2E%2E/%2E%2E/%2E%2E/private/blob/a.md')),
    ).toBeUndefined();

    const allowed = ['https://github.com/org/private'];
    expect(resolveSkillUrl(bySourceLocation, allowed)).toBe(
      'https://github.com/org/private/tree/main/SKILL.md',
    );
    expect(resolveSkillUrl(bySkillPath(other), allowed)).toBe(other);
    expect(
      resolveSkillUrl(
        bySkillPath('https://github.com/org/private-2/blob/main/SKILL.md'),
        allowed,
      ),
    ).toBeUndefined();
  });

  it.each([
    'https://gitlab.example.com/group/sub/repo/-/blob/main/catalog-info.yaml',
    'https://bitbucket.org/workspace/repo/src/main/catalog-info.yaml',
    'https://bitbucket.example.com/projects/P/repos/R/browse/catalog-info.yaml',
    'https://gitea.example.com/org/repo/src/branch/main/catalog-info.yaml',
  ])('knows the repository of %s', location => {
    const url = resolveSkillUrl(
      makeEntity({
        name: 'skill',
        annotations: { 'backstage.io/managed-by-location': `url:${location}` },
      }),
    );
    expect(url).toBe(location.replace('catalog-info.yaml', 'SKILL.md'));
  });

  it('rejects non-http(s) locations and path traversal', () => {
    expect(
      resolveSkillUrl(
        makeEntity({
          name: 'local',
          annotations: {
            'backstage.io/source-location': 'file:/etc/passwd',
          },
        }),
      ),
    ).toBeUndefined();

    expect(
      resolveSkillUrl(
        makeEntity({
          name: 'traversal',
          annotations: {
            'backstage.io/source-location':
              'url:https://github.com/org/repo/tree/main/skills/s1',
            [SKILL_PATH_ANNOTATION]: '../secrets/SKILL.md',
          },
        }),
      ),
    ).toBeUndefined();
  });
});
