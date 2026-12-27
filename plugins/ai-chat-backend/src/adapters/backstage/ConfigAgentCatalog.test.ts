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

import { mockServices } from '@backstage/backend-test-utils';
import type { JsonObject } from '@backstage/types';
import {
  decidePolicy,
  type AgentDefinition,
} from '@kwkevinchan/ai-chat-harness';
import { BUILT_IN_PROMPT } from '../../domain/systemPrompt';
import { ConfigAgentCatalog } from './ConfigAgentCatalog';

function catalogFor(
  aiChat: unknown,
  registered: readonly AgentDefinition[] = [],
) {
  const logger = mockServices.logger.mock();
  const catalog = new ConfigAgentCatalog(
    mockServices.rootConfig({ data: { aiChat } as any }),
    logger,
    registered,
  );
  return { catalog, logger };
}

const catalogToolsets = {
  catalog: { actions: ['catalog:*'] },
  web: { actions: ['web:*'] },
};

describe('ConfigAgentCatalog', () => {
  it('reads the toolsets (T-01, D-24)', async () => {
    const { catalog, logger } = catalogFor({
      toolsets: {
        catalog: { actions: ['catalog:*'], default: true, title: 'Catalog' },
        web: { actions: ['web:*'], egress: true },
      },
    });
    expect(await catalog.toolsets()).toEqual([
      {
        id: 'catalog',
        title: 'Catalog',
        actions: ['catalog:*'],
        exclude: [],
        default: true,
        egress: false,
      },
      {
        id: 'web',
        title: undefined,
        actions: ['web:*'],
        exclude: [],
        default: false,
        egress: true,
      },
    ]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('turns the flat policy into byTool', async () => {
    const { catalog } = catalogFor({
      policy: { 'temporal:terminate-workflow': 'deny', 'catalog:get': 'allow' },
    });
    const settings = await catalog.policy();
    expect(settings).toEqual({
      byTool: { 'temporal:terminate-workflow': 'deny', 'catalog:get': 'allow' },
    });
    const tool = {
      id: 'temporal:terminate-workflow',
      description: '',
      inputSchema: {},
      schemaHash: 'h',
      readOnly: true,
    };
    expect(decidePolicy(tool, settings)).toBe('deny');
  });

  it('has no policy settings without a policy block', async () => {
    const { catalog } = catalogFor({});
    expect(await catalog.policy()).toEqual({});
  });

  it('rejects a policy value that is not allow, ask or deny', () => {
    expect(() => catalogFor({ policy: { 'a:b': 'auto' } })).toThrow(
      'aiChat.policy.a:b must be allow, ask or deny',
    );
  });

  it('warns and ignores aiChat.policy.read_current_page set to allow while honoring deny', async () => {
    const allowed = catalogFor({ policy: { read_current_page: 'allow' } });
    expect(await allowed.catalog.policy()).toEqual({ byTool: {} });
    expect(allowed.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('aiChat.policy.read_current_page'),
    );

    const denied = catalogFor({ policy: { read_current_page: 'deny' } });
    expect(await denied.catalog.policy()).toEqual({
      byTool: { read_current_page: 'deny' },
    });
    expect(denied.logger.warn).not.toHaveBeenCalled();
  });

  it('rejects a toolset without actions or with a bad id', () => {
    expect(() => catalogFor({ toolsets: { a: { actions: [] } } })).toThrow(
      'aiChat.toolsets.a.actions must not be empty',
    );
    expect(() =>
      catalogFor({ toolsets: { 'a b': { actions: ['x'] } } }),
    ).toThrow('the id must start with a letter');
  });

  it('offers every action in one default toolset when nothing is configured', async () => {
    const { catalog, logger } = catalogFor({});
    expect(await catalog.toolsets()).toEqual([
      {
        id: 'default',
        actions: ['*'],
        exclude: [],
        default: true,
        egress: false,
      },
    ]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('rejects a policy key that is a pattern', () => {
    expect(() => catalogFor({ policy: { 'catalog:*': 'deny' } })).toThrow(
      'complete action id',
    );
  });

  it('reads the exclude patterns of a toolset', async () => {
    const { catalog } = catalogFor({
      toolsets: { a: { actions: ['a:*'], exclude: ['a:delete-*'] } },
    });
    expect((await catalog.toolsets())[0].exclude).toEqual(['a:delete-*']);
  });

  it.each(['1a', '-a', 'a-', 'a--b', 'a_'])('rejects the toolset id %s', id => {
    expect(() =>
      catalogFor({ toolsets: { [id]: { actions: ['x'] } } }),
    ).toThrow('the id must start with a letter');
  });

  describe('autoToolsetsByPlugin', () => {
    function rootCatalog(data: JsonObject) {
      const logger = mockServices.logger.mock();
      const catalog = new ConfigAgentCatalog(
        mockServices.rootConfig({ data }),
        logger,
      );
      return { catalog, logger };
    }

    it('generates one default toolset per valid backend.actions.pluginSources entry', async () => {
      const { catalog, logger } = rootCatalog({
        backend: {
          actions: {
            pluginSources: [
              'catalog',
              'techdocs',
              'catalog',
              'temporal-actions',
              'bad id',
            ],
          },
        },
        aiChat: {
          autoToolsetsByPlugin: true,
        },
      });

      expect(await catalog.toolsets()).toEqual([
        {
          id: 'catalog',
          title: 'catalog',
          actions: ['catalog:*'],
          exclude: [],
          default: true,
          egress: false,
        },
        {
          id: 'techdocs',
          title: 'techdocs',
          actions: ['techdocs:*'],
          exclude: [],
          default: true,
          egress: false,
        },
        {
          id: 'temporal-actions',
          title: 'temporal-actions',
          actions: ['temporal-actions:*'],
          exclude: [],
          default: true,
          egress: false,
        },
      ]);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('bad id'),
      );
    });

    it('skips plugins listed in autoToolsetsExclude', async () => {
      const { catalog, logger } = rootCatalog({
        backend: {
          actions: {
            pluginSources: ['catalog', 'auth', 'scaffolder', 'temporal'],
          },
        },
        aiChat: {
          autoToolsetsByPlugin: true,
          autoToolsetsExclude: ['auth', 'scaffolder'],
        },
      });

      expect((await catalog.toolsets()).map(t => t.id)).toEqual([
        'catalog',
        'temporal',
      ]);
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('lets aiChat.toolsets partially override auto-generated toolsets without actions and appends manual toolsets', async () => {
      const { catalog } = rootCatalog({
        backend: {
          actions: {
            pluginSources: ['catalog', 'temporal'],
          },
        },
        aiChat: {
          autoToolsetsByPlugin: true,
          toolsets: {
            catalog: {
              title: 'Software Catalog',
              exclude: ['catalog:delete-*'],
            },
            temporal: {
              default: false,
              egress: true,
            },
            'external-mcp': {
              title: 'External MCP',
              actions: ['ext:*'],
              egress: true,
            },
          },
          agents: {
            sre: {
              toolsets: ['catalog', 'external-mcp'],
            },
          },
        },
      });

      expect(await catalog.toolsets()).toEqual([
        {
          id: 'catalog',
          title: 'Software Catalog',
          actions: ['catalog:*'],
          exclude: ['catalog:delete-*'],
          default: true,
          egress: false,
        },
        {
          id: 'temporal',
          title: 'temporal',
          actions: ['temporal:*'],
          exclude: [],
          default: false,
          egress: true,
        },
        {
          id: 'external-mcp',
          title: 'External MCP',
          actions: ['ext:*'],
          exclude: [],
          default: false,
          egress: true,
        },
      ]);
      expect((await catalog.agent('sre')).toolsets).toEqual([
        'catalog',
        'external-mcp',
      ]);
    });

    it('still rejects empty actions on an override and missing actions on a non-auto toolset', () => {
      expect(() =>
        rootCatalog({
          backend: { actions: { pluginSources: ['catalog'] } },
          aiChat: {
            autoToolsetsByPlugin: true,
            toolsets: { catalog: { actions: [] } },
          },
        }),
      ).toThrow('aiChat.toolsets.catalog.actions must not be empty');

      expect(() =>
        rootCatalog({
          backend: { actions: { pluginSources: ['catalog'] } },
          aiChat: {
            autoToolsetsByPlugin: true,
            toolsets: { manual: { title: 'Manual' } },
          },
        }),
      ).toThrow(/actions/);
    });

    it('returns an empty list instead of wildcard default when enabled with no remaining pluginSources', async () => {
      const { catalog } = rootCatalog({
        backend: { actions: { pluginSources: ['auth'] } },
        aiChat: {
          autoToolsetsByPlugin: true,
          autoToolsetsExclude: ['auth'],
        },
      });
      expect(await catalog.toolsets()).toEqual([]);
    });
  });

  describe('the agent', () => {
    it('uses the built-in prompt verbatim when no systemPrompt is configured', async () => {
      const { catalog, logger } = catalogFor({});
      expect(catalog.defaultAgentId()).toBe('default');
      const agent = await catalog.agent('default');
      expect(agent.id).toBe('default');
      expect(agent.systemPrompt).toBe(BUILT_IN_PROMPT);
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('source=built-in'),
        {
          agentId: 'default',
          source: 'built-in',
          chars: BUILT_IN_PROMPT.length,
        },
      );
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('replaces the built-in rules in full when aiChat.systemPrompt is set', async () => {
      const { catalog, logger } = catalogFor({ systemPrompt: '  Be brief.  ' });
      expect(catalog.defaultAgentId()).toBe('default');
      const agent = await catalog.agent('default');
      expect(agent.id).toBe('default');
      expect(agent.systemPrompt).toBe('Be brief.');
      expect(agent.systemPrompt).not.toContain('Rules that always apply');
      expect(agent.systemPrompt).not.toContain('Instructions of the operator');
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('source=aiChat.systemPrompt'),
        {
          agentId: 'default',
          source: 'aiChat.systemPrompt',
          chars: 'Be brief.'.length,
        },
      );
      // Full prompt text must not appear in info logs, only in debug logs.
      expect(
        JSON.stringify((logger.info as jest.Mock).mock.calls),
      ).not.toContain('Be brief.');
      expect(logger.debug).toHaveBeenCalledWith(
        expect.stringContaining('default'),
        expect.objectContaining({
          agentId: 'default',
          source: 'aiChat.systemPrompt',
          prompt: expect.stringContaining('Be brief.'),
        }),
      );
    });

    it('throws AgentNotFound for another id', async () => {
      const { catalog } = catalogFor({});
      await expect(catalog.agent('other')).rejects.toMatchObject({
        code: 'AGENT_NOT_FOUND',
      });
    });

    it('reads an agent from aiChat.agents, replacing the built-in rules in full for each', async () => {
      const { catalog, logger } = catalogFor({
        systemPrompt: 'Be brief.',
        toolsets: catalogToolsets,
        agents: {
          sre: {
            title: 'SRE Agent',
            systemPrompt: 'Cite the source for example.com.',
            toolsets: ['catalog'],
            skills: ['deploy-failure', 'rollback'],
            model: 'default',
            planning: 'required',
          },
        },
      });
      const sre = await catalog.agent('sre');
      expect(sre).toEqual({
        id: 'sre',
        title: 'SRE Agent',
        systemPrompt: 'Cite the source for example.com.',
        toolsets: ['catalog'],
        skills: ['deploy-failure', 'rollback'],
        model: 'default',
        planning: 'required',
      });
      expect(sre.systemPrompt).not.toContain('Rules that always apply');
      expect(sre.systemPrompt).not.toContain('Be brief.');
      const fallback = await catalog.agent('default');
      expect(fallback.systemPrompt).toBe('Be brief.');
      expect(fallback.systemPrompt).not.toContain('Rules that always apply');
      expect(fallback.title).toBeUndefined();
      expect(fallback.toolsets).toBeUndefined();
      expect(catalog.defaultAgentId()).toBe('default');
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('source=aiChat.agents.sre.systemPrompt'),
        {
          agentId: 'sre',
          source: 'aiChat.agents.sre.systemPrompt',
          chars: 'Cite the source for example.com.'.length,
        },
      );
    });

    it('uses the global system prompt in full when the configured agent omits its own', async () => {
      const { catalog, logger } = catalogFor({
        systemPrompt: 'Be brief.',
        agents: { sre: { title: 'SRE Agent' } },
      });
      const sre = await catalog.agent('sre');
      expect(sre.title).toBe('SRE Agent');
      expect(sre.systemPrompt).toBe('Be brief.');
      expect(sre.systemPrompt).not.toContain('Rules that always apply');
      expect(sre.toolsets).toBeUndefined();
      expect(sre.skills).toBeUndefined();
      expect(sre.model).toBeUndefined();
      expect(sre.planning).toBeUndefined();
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('source=aiChat.systemPrompt'),
        {
          agentId: 'sre',
          source: 'aiChat.systemPrompt',
          chars: 'Be brief.'.length,
        },
      );
    });

    it('falls back to built-in rules on whitespace-only global or agent systemPrompt without inheriting global', async () => {
      const { catalog: globalBlank } = catalogFor({
        systemPrompt: '   \n\t  ',
      });
      expect((await globalBlank.agent('default')).systemPrompt).toBe(
        BUILT_IN_PROMPT,
      );

      const { catalog: agentBlank, logger } = catalogFor({
        systemPrompt: 'Global only.',
        agents: { sre: { systemPrompt: '   \t  ' } },
      });
      expect((await agentBlank.agent('sre')).systemPrompt).toBe(
        BUILT_IN_PROMPT,
      );
      expect((await agentBlank.agent('default')).systemPrompt).toBe(
        'Global only.',
      );
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('source=built-in'),
        {
          agentId: 'sre',
          source: 'built-in',
          chars: BUILT_IN_PROMPT.length,
        },
      );
    });

    it('uses the configured default agent prompt in full, not the installation prompt or built-in rules', async () => {
      const { catalog } = catalogFor({
        systemPrompt: 'Global only.',
        toolsets: catalogToolsets,
        agents: {
          default: {
            title: 'Custom',
            systemPrompt: 'Agent only.',
            toolsets: ['catalog'],
          },
        },
      });
      const agent = await catalog.agent('default');
      expect(agent).toMatchObject({
        id: 'default',
        title: 'Custom',
        toolsets: ['catalog'],
      });
      expect(agent.systemPrompt).toBe('Agent only.');
      expect(agent.systemPrompt).not.toContain('Rules that always apply');
      expect(agent.systemPrompt).not.toContain('Global only.');
      expect(agent.skills).toBeUndefined();
      expect(agent.model).toBeUndefined();
      expect(agent.planning).toBeUndefined();
    });

    it.each<[string, unknown]>([
      ['a bad id', { agents: { 'bad id': { systemPrompt: 'x' } } }],
      ['an unknown toolset', { agents: { sre: { toolsets: ['missing'] } } }],
      ['an agent that is not an object', { agents: { sre: 'no' } }],
      ['agents that are not a map', { agents: ['sre'] }],
      ['a model that is not an id', { agents: { sre: { model: '1bad' } } }],
      [
        'a planning mode that is not required',
        { agents: { sre: { planning: 'optional' } } },
      ],
      [
        'an unknown field such as limits',
        { agents: { sre: { limits: { maxSteps: 5 } } } },
      ],
      [
        'a repeated skill',
        { agents: { sre: { skills: ['deploy-failure', 'deploy-failure'] } } },
      ],
      [
        'a skill id that is not valid',
        { agents: { sre: { skills: ['Bad Skill'] } } },
      ],
      [
        'toolsets that are not ids',
        { agents: { sre: { toolsets: 'catalog' } } },
      ],
    ])('rejects an agent the configuration gets wrong: %s', (_name, aiChat) => {
      expect(() => catalogFor(aiChat)).toThrow(/aiChat\.agents/);
    });

    it('keeps an extension agent next to configured agents, using its own prompt in full', async () => {
      const { catalog, logger } = catalogFor(
        {
          toolsets: catalogToolsets,
          agents: { sre: { title: 'SRE Agent' } },
        },
        [
          {
            id: 'guide',
            title: 'Guide',
            systemPrompt: 'You help people on example.com.',
            skills: ['getting-started'],
            planning: 'required',
          },
        ],
      );
      const guide = await catalog.agent('guide');
      expect(guide.systemPrompt).toBe('You help people on example.com.');
      expect(guide.systemPrompt).not.toContain('Rules that always apply');
      expect(guide).toMatchObject({
        title: 'Guide',
        skills: ['getting-started'],
        planning: 'required',
      });
      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('source=module'),
        {
          agentId: 'guide',
          source: 'module',
          chars: 'You help people on example.com.'.length,
        },
      );
      expect((await catalog.agent('sre')).title).toBe('SRE Agent');
      expect((await catalog.agent('default')).id).toBe('default');
    });

    it('rejects an agent id that the configuration and an extension both define', () => {
      expect(() =>
        catalogFor({ agents: { guide: { title: 'From the file' } } }, [
          { id: 'guide', systemPrompt: 'From the module.' },
        ]),
      ).toThrow(/agent guide is already defined/);
    });

    it('accepts an agent id of 64 characters and rejects one of 65, as the column of the session holds 64 (7-04)', () => {
      const ok = `a${'b'.repeat(63)}`;
      const tooLong = `a${'b'.repeat(64)}`;
      expect(() =>
        catalogFor({ agents: { [ok]: { title: 'x' } } }),
      ).not.toThrow();
      expect(() =>
        catalogFor({ agents: { [tooLong]: { title: 'x' } } }),
      ).toThrow(/aiChat\.agents\..*at most 64 characters/);
      expect(() =>
        catalogFor({}, [{ id: ok, systemPrompt: 'x' }]),
      ).not.toThrow();
      expect(() =>
        catalogFor({}, [{ id: tooLong, systemPrompt: 'x' }]),
      ).toThrow(/agent .*at most 64 characters/);
    });

    it('lets an extension replace the built-in default agent in full when aiChat.agents.default is not configured', async () => {
      const { catalog } = catalogFor({}, [
        {
          id: 'default',
          title: 'Module Default',
          systemPrompt: 'From the module.',
        },
      ]);
      const agent = await catalog.agent('default');
      expect(agent.title).toBe('Module Default');
      expect(agent.systemPrompt).toBe('From the module.');
      expect(agent.systemPrompt).not.toContain('Rules that always apply');
    });

    it('does not log a system prompt line for an external runtime agent', async () => {
      const logger = mockServices.logger.mock();
      const root = mockServices.rootConfig({
        data: {
          aiChat: {
            agents: {
              remote: {
                title: 'Remote',
                runtime: 'a2a',
              },
            },
          },
        },
      });
      const catalog = new ConfigAgentCatalog(
        root,
        logger,
        [],
        undefined,
        undefined,
        new Set(['a2a']),
      );
      expect(catalog.defaultAgentId()).toBe('default');
      const infoIds = (logger.info as jest.Mock).mock.calls
        .map(call => call[1]?.agentId)
        .filter(Boolean);
      expect(infoIds).toEqual(['default']);
      expect(infoIds).not.toContain('remote');
    });

    it('rejects an extension registering default when aiChat.agents.default is also configured', () => {
      expect(() =>
        catalogFor({ agents: { default: { title: 'From config' } } }, [
          { id: 'default', systemPrompt: 'From module.' },
        ]),
      ).toThrow(/agent default is already defined/);
    });

    it('rejects an extension agent that names an unknown toolset', () => {
      expect(() =>
        catalogFor({}, [
          { id: 'guide', systemPrompt: 'x', toolsets: ['missing'] },
        ]),
      ).toThrow(/agent guide\.toolsets: unknown toolset missing/);
    });

    it('rejects agents naming unknown skills when knownSkills is provided and accepts valid skills', async () => {
      const knownSkills = new Set(['getting-started', 'deploy-failure']);
      expect(
        () =>
          new ConfigAgentCatalog(
            mockServices.rootConfig({
              data: {
                aiChat: {
                  agents: { sre: { skills: ['deploy-failure', 'missing'] } },
                },
              },
            }),
            mockServices.logger.mock(),
            [],
            knownSkills,
          ),
      ).toThrow(/aiChat\.agents\.sre\.skills: unknown skill missing/);

      expect(
        () =>
          new ConfigAgentCatalog(
            mockServices.rootConfig({ data: { aiChat: {} } }),
            mockServices.logger.mock(),
            [{ id: 'guide', systemPrompt: 'x', skills: ['unknown-skill'] }],
            knownSkills,
          ),
      ).toThrow(/agent guide\.skills: unknown skill unknown-skill/);

      const catalog = new ConfigAgentCatalog(
        mockServices.rootConfig({
          data: {
            aiChat: {
              agents: { sre: { skills: ['deploy-failure'] } },
            },
          },
        }),
        mockServices.logger.mock(),
        [{ id: 'guide', systemPrompt: 'x', skills: ['getting-started'] }],
        knownSkills,
      );
      expect((await catalog.agent('sre')).skills).toEqual(['deploy-failure']);
      expect((await catalog.agent('guide')).skills).toEqual([
        'getting-started',
      ]);
    });
  });

  describe('the model of an agent (X-09)', () => {
    const knownModels = new Set(['default', 'small', 'echo']);
    const catalogWith = (
      agents: JsonObject,
      registered: { id: string; systemPrompt: string; model?: string }[] = [],
    ) =>
      new ConfigAgentCatalog(
        mockServices.rootConfig({ data: { aiChat: { agents } } }),
        mockServices.logger.mock(),
        registered,
        undefined,
        knownModels,
      );

    it('keeps a model of the installation on a configured and a registered agent', async () => {
      const catalog = catalogWith({ sre: { model: 'small' } }, [
        { id: 'guide', systemPrompt: 'x', model: 'echo' },
      ]);
      expect((await catalog.agent('sre')).model).toBe('small');
      expect((await catalog.agent('guide')).model).toBe('echo');
    });

    it('does not start with a model that the installation does not have', () => {
      expect(() => catalogWith({ sre: { model: 'missing' } })).toThrow(
        'aiChat.agents.sre.model: unknown model missing',
      );
      expect(() =>
        catalogWith({}, [{ id: 'guide', systemPrompt: 'x', model: 'gone' }]),
      ).toThrow('agent guide.model: unknown model gone');
    });

    it('validates allowedModels whitelist and rejects unknown, empty, inconsistent, or external-runtime entries', async () => {
      const catalog = catalogWith({
        sre: { model: 'small', allowedModels: ['small', 'echo'] },
      });
      expect((await catalog.agent('sre')).allowedModels).toEqual([
        'small',
        'echo',
      ]);
      expect((await catalog.listAgents()).map(a => a.id)).toContain('sre');

      expect(() =>
        catalogWith({ sre: { allowedModels: ['default', 'missing'] } }),
      ).toThrow('aiChat.agents.sre.allowedModels: unknown model missing');

      expect(() =>
        catalogWith({ sre: { model: 'small', allowedModels: ['default'] } }),
      ).toThrow(
        'aiChat.agents.sre.model: default model small must be included in allowedModels',
      );

      expect(() => catalogWith({ sre: { allowedModels: [] } })).toThrow(
        'aiChat.agents.sre.allowedModels must not be empty',
      );

      expect(
        () =>
          new ConfigAgentCatalog(
            mockServices.rootConfig({
              data: {
                aiChat: {
                  agents: {
                    remote: {
                      runtime: 'dify',
                      allowedModels: ['default'],
                    },
                  },
                },
              },
            }),
            mockServices.logger.mock(),
            [],
            undefined,
            knownModels,
            new Set(['dify']),
          ),
      ).toThrow('cannot be combined with allowedModels');
    });

    it('warns and ignores aiChat.policy.load_tools set to ask', async () => {
      const logger = mockServices.logger.mock();
      const catalog = new ConfigAgentCatalog(
        mockServices.rootConfig({
          data: {
            aiChat: {
              llm: {
                baseUrl: 'http://127.0.0.1:4010/v1',
                model: 'test-model',
              },
              policy: {
                load_tools: 'ask',
                'demo:write': 'ask',
              },
            },
          },
        }),
        logger,
      );
      const policy = await catalog.policy();
      expect(policy.byTool?.load_tools).toBeUndefined();
      expect(policy.byTool?.['demo:write']).toBe('ask');
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('aiChat.policy.load_tools'),
      );
    });
  });
});
