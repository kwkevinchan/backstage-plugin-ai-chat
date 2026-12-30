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

import {
  createBackendModule,
  createServiceFactory,
} from '@backstage/backend-plugin-api';
import { actionsServiceRef } from '@backstage/backend-plugin-api/alpha';
import { aiChatHarnessExtensionPoint } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { catalogServiceRef } from '@backstage/plugin-catalog-node';
import { catalogServiceMock } from '@backstage/plugin-catalog-node/testUtils';
import {
  mockCredentials,
  mockServices,
  startTestBackend,
} from '@backstage/backend-test-utils';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import knex from 'knex';
import request from 'supertest';
import { TITLE_PROMPT_MARK } from './application';
import {
  parseSse,
  readMessage,
} from './adapters/http/__testUtils__/uiMessageStream';
import {
  createDb,
  FakeActions,
  LlmServer,
  startLlmServer,
} from './__testUtils__';
import { aiChatPlugin } from './plugin';
import {
  alice,
  call,
  startConfigured,
  text,
} from './__testUtils__/aiChatPlugin';

describe('aiChatPlugin', () => {
  let llm: LlmServer;
  let answers: string[];

  afterEach(async () => {
    await llm?.close();
  });

  it('does not start when duplicate, malformed, or unknown agent skills are configured', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ai-chat-plugin-skills-bad-'));
    try {
      await mkdir(join(dir, 'dup-skill'));
      await writeFile(
        join(dir, 'dup-skill', 'SKILL.md'),
        '---\nname: dup-skill\ndescription: From dir\n---\nDir body',
      );
      const clashSkill = createBackendModule({
        pluginId: 'ai-chat',
        moduleId: 'clash-skill',
        register(env) {
          env.registerInit({
            deps: { harness: aiChatHarnessExtensionPoint },
            async init({ harness }) {
              harness.addSkill({
                id: 'dup-skill',
                description: 'From module',
                load: () => 'Module body',
              });
            },
          });
        },
      });
      await expect(
        startConfigured({
          features: [clashSkill],
          aiChat: { skills: { directories: [dir] } },
        }),
      ).rejects.toThrow(/already defined/);

      const twiceSkill = createBackendModule({
        pluginId: 'ai-chat',
        moduleId: 'twice-skill',
        register(env) {
          env.registerInit({
            deps: { harness: aiChatHarnessExtensionPoint },
            async init({ harness }) {
              harness.addSkill({
                id: 'dup',
                description: 'Once',
                load: () => 'One',
              });
              harness.addSkill({
                id: 'dup',
                description: 'Twice',
                load: () => 'Two',
              });
            },
          });
        },
      });
      await expect(startConfigured({ features: [twiceSkill] })).rejects.toThrow(
        /already registered/,
      );

      await expect(
        startConfigured({
          aiChat: {
            agents: { sre: { skills: ['missing-skill'] } },
          },
        }),
      ).rejects.toThrow(/unknown skill missing-skill/);

      const malformedDir = await mkdtemp(
        join(tmpdir(), 'ai-chat-plugin-skills-malformed-'),
      );
      try {
        await mkdir(join(malformedDir, 'broken'));
        await writeFile(join(malformedDir, 'broken', 'SKILL.md'), 'No FM');
        await expect(
          startConfigured({
            aiChat: { skills: { directories: [malformedDir] } },
          }),
        ).rejects.toThrow(/frontmatter/);
      } finally {
        await rm(malformedDir, { recursive: true, force: true });
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('loads SKILL.md directories and module skills, lists load_skill, and executes lazy loading over HTTP', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ai-chat-plugin-skills-e2e-'));
    try {
      await mkdir(join(dir, 'deploy-failure'));
      await writeFile(
        join(dir, 'deploy-failure', 'SKILL.md'),
        [
          '---',
          'name: deploy-failure',
          'description: Diagnose failed deployments cleanly.',
          '---',
          '# Secret Deploy Checklist',
          '1. Inspect rollout status on example.com.',
        ].join('\n'),
      );

      const moduleSkillLoader = jest.fn(async () => 'Module skill details');
      const skillModule = createBackendModule({
        pluginId: 'ai-chat',
        moduleId: 'custom-skill',
        register(env) {
          env.registerInit({
            deps: { harness: aiChatHarnessExtensionPoint },
            async init({ harness }) {
              harness.addSkill({
                id: 'module-skill',
                description: 'Provided by backend module.',
                load: moduleSkillLoader,
              });
            },
          });
        },
      });

      answers = [
        call('load_skill', { id: 'deploy-failure' }),
        text('Used the deploy-failure checklist.'),
      ];
      let scripted = 0;
      llm = await startLlmServer(body => {
        const system = body.messages?.find(
          (m: { role?: string }) => m.role === 'system',
        )?.content;
        if (
          typeof system === 'string' &&
          system.startsWith(TITLE_PROMPT_MARK)
        ) {
          return { body: text('Skills E2E title') };
        }
        const index = scripted;
        scripted += 1;
        return { body: answers[Math.min(index, answers.length - 1)] };
      });

      const logger = mockServices.logger.mock();
      const { server } = await startTestBackend({
        features: [
          aiChatPlugin,
          skillModule,
          mockServices.rootConfig.factory({
            data: {
              aiChat: {
                llm: { baseUrl: llm.url, model: 'test-model' },
                skills: { directories: [dir] },
                agents: {
                  sre: {
                    title: 'SRE Agent',
                    skills: ['deploy-failure', 'module-skill'],
                  },
                },
              },
            },
          }),
          mockServices.database.factory({ knex: await createDb() }),
          mockServices.auditor.mock().factory,
          mockServices.httpAuth.factory({
            defaultCredentials: mockCredentials.none(),
          }),
          logger.factory,
          createServiceFactory({
            service: actionsServiceRef,
            deps: {},
            factory: () => new FakeActions([]),
          }),
        ],
      });

      expect(logger.info).toHaveBeenCalledWith(
        expect.stringContaining('2 skill(s)'),
      );

      const created = await request(server)
        .post('/api/ai-chat/sessions')
        .set('Authorization', alice)
        .send({ agentId: 'sre' })
        .expect(201);
      const sessionId = created.body.id;

      const toolsRes = await request(server)
        .get(`/api/ai-chat/sessions/${sessionId}/tools`)
        .set('Authorization', alice)
        .expect(200);
      expect(toolsRes.body.items.map((t: { id: string }) => t.id)).toContain(
        'load_skill',
      );

      const runRes = await request(server)
        .post(`/api/ai-chat/sessions/${sessionId}/runs`)
        .set('Authorization', alice)
        .send({ text: 'How do I debug deploy failure?' })
        .expect(200);

      const uiMessage = await readMessage(await parseSse(runRes.text));
      // Wait for post-run auto-title generation to finish before teardown.
      for (let i = 0; i < 40; i++) {
        const detail = await request(server)
          .get(`/api/ai-chat/sessions/${sessionId}`)
          .set('Authorization', alice)
          .expect(200);
        if (detail.body.session.title === 'Skills E2E title') break;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(uiMessage.parts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'tool-load_skill',
            state: 'output-available',
            output: {
              id: 'deploy-failure',
              description: 'Diagnose failed deployments cleanly.',
              content:
                '# Secret Deploy Checklist\n1. Inspect rollout status on example.com.',
            },
          }),
        ]),
      );

      const chatRequests = llm.requests.filter(r => {
        const sys = (
          r.body as { messages?: { role?: string; content?: string }[] }
        ).messages?.[0]?.content;
        return typeof sys === 'string' && !sys.startsWith(TITLE_PROMPT_MARK);
      });
      expect(chatRequests).toHaveLength(2);
      const req1System = (
        chatRequests[0].body as { messages: { content: string }[] }
      ).messages[0].content;
      expect(req1System).toContain(
        '- deploy-failure: Diagnose failed deployments cleanly.',
      );
      expect(req1System).toContain(
        '- module-skill: Provided by backend module.',
      );
      expect(req1System).not.toContain('Secret Deploy Checklist');
      expect(moduleSkillLoader).not.toHaveBeenCalled();

      const req2Messages = (
        chatRequests[1].body as {
          messages: { role: string; content: string }[];
        }
      ).messages;
      expect(req2Messages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            role: 'tool',
            content: expect.stringContaining('Secret Deploy Checklist'),
          }),
        ]),
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.each([
    ['without hooks', false],
    ['with an afterToolCall hook', true],
  ])(
    'cuts the text of a skill to maxToolOutputChars and says how much was cut (%s)',
    async (_name, withHook) => {
      const longSkill = createBackendModule({
        pluginId: 'ai-chat',
        moduleId: 'long-skill',
        register(env) {
          env.registerInit({
            deps: { harness: aiChatHarnessExtensionPoint },
            async init({ harness }) {
              harness.addSkill({
                id: 'long-skill',
                description: 'A very long procedure.',
                load: () => 'x'.repeat(500),
              });
              if (withHook) {
                harness.addHook('afterToolCall', (_call, result) => result);
              }
            },
          });
        },
      });
      answers = [call('load_skill', { id: 'long-skill' }), text('Done.')];
      let scripted = 0;
      llm = await startLlmServer(body => {
        const system = body.messages?.find(
          (m: { role?: string }) => m.role === 'system',
        )?.content;
        if (
          typeof system === 'string' &&
          system.startsWith(TITLE_PROMPT_MARK)
        ) {
          return { body: text('Long skill title') };
        }
        const index = scripted;
        scripted += 1;
        return { body: answers[Math.min(index, answers.length - 1)] };
      });
      const db = await createDb();
      try {
        const { server } = await startTestBackend({
          features: [
            aiChatPlugin,
            longSkill,
            mockServices.rootConfig.factory({
              data: {
                aiChat: {
                  llm: { baseUrl: llm.url, model: 'test-model' },
                  maxToolOutputChars: 200,
                },
              },
            }),
            mockServices.database.factory({ knex: db }),
            mockServices.auditor.mock().factory,
            mockServices.httpAuth.factory({
              defaultCredentials: mockCredentials.none(),
            }),
            createServiceFactory({
              service: actionsServiceRef,
              deps: {},
              factory: () => new FakeActions([]),
            }),
          ],
        });
        const created = await request(server)
          .post('/api/ai-chat/sessions')
          .set('Authorization', alice)
          .send({})
          .expect(201);
        const runRes = await request(server)
          .post(`/api/ai-chat/sessions/${created.body.id}/runs`)
          .set('Authorization', alice)
          .send({ text: 'Load the long skill' })
          .expect(200);

        const uiMessage = await readMessage(await parseSse(runRes.text));
        const part = uiMessage.parts.find(
          (p: { type: string }) => p.type === 'tool-load_skill',
        ) as { output: Record<string, unknown> } | undefined;
        expect(Object.keys(part?.output ?? {}).sort()).toEqual([
          'content',
          'description',
          'id',
        ]);
        expect(part?.output).toMatchObject({
          id: 'long-skill',
          description: 'A very long procedure.',
        });
        expect(JSON.stringify(part?.output).length).toBeLessThanOrEqual(200);
        const content = String(part?.output.content);
        const kept = content.indexOf('\n');
        expect(content).toBe(
          `${'x'.repeat(kept)}\n\n[Skill cut: ${
            500 - kept
          } of 500 characters left out.]`,
        );
        // The title is written after the run ended; the database must outlive it.
        const deadline = Date.now() + 5000;
        for (;;) {
          const row = await db('sessions')
            .where({ id: created.body.id })
            .first();
          if (row?.title === 'Long skill title') break;
          if (Date.now() > deadline) throw new Error('No title was written');
          await new Promise(resolve => setTimeout(resolve, 10));
        }
      } finally {
        await db.destroy();
      }
    },
  );

  it('loads AiResource (type: skill) from Catalog via UrlReader when aiChat.skills.catalog.enabled is true and skips Catalog when false', async () => {
    const entity = {
      apiVersion: 'backstage.io/v1alpha1',
      kind: 'AiResource',
      metadata: {
        name: 'catalog-deploy',
        description: 'Catalog deploy runbook.',
        annotations: {
          'backstage.io/managed-by-location':
            'url:https://github.com/example/skills/blob/main/catalog-deploy/catalog-info.yaml',
          'backstage.io/source-location':
            'url:https://github.com/example/skills/tree/main/catalog-deploy',
        },
      },
      spec: {
        type: 'skill',
        lifecycle: 'production',
      },
    };
    const getEntities = jest.fn(async () => ({ items: [entity] }));
    const readUrl = jest.fn(async () => ({
      buffer: async () =>
        Buffer.from(
          '---\nname: catalog-deploy\ndescription: Catalog deploy runbook.\n---\n# Catalog Deploy\nStep 1: verify rollout.',
          'utf8',
        ),
      etag: 'e1',
      stream: jest.fn(),
    }));

    const catalogMock = catalogServiceMock({ entities: [entity] });
    jest.spyOn(catalogMock, 'getEntities').mockImplementation(getEntities);

    const waitForTitle = async (
      db: knex.Knex,
      sessionId: string,
      expectedTitle: string,
    ) => {
      const deadline = Date.now() + 5000;
      for (;;) {
        const row = await db('sessions').where({ id: sessionId }).first();
        if (row?.title === expectedTitle) break;
        if (Date.now() > deadline) throw new Error('No title was written');
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    };

    // 1) Disabled by default: zero Catalog getEntities calls
    answers = [text('No catalog skills queried.')];
    llm = await startLlmServer(body => {
      const system = body.messages?.find(
        (m: { role?: string }) => m.role === 'system',
      )?.content;
      if (typeof system === 'string' && system.startsWith(TITLE_PROMPT_MARK)) {
        return { body: text('Disabled title') };
      }
      return { body: answers.shift() ?? text('done') };
    });
    const dbDisabled = await createDb();
    try {
      const { server } = await startTestBackend({
        features: [
          aiChatPlugin,
          mockServices.rootConfig.factory({
            data: {
              aiChat: {
                llm: { baseUrl: llm.url, model: 'test-model' },
              },
            },
          }),
          mockServices.database.factory({ knex: dbDisabled }),
          mockServices.auditor.mock().factory,
          mockServices.httpAuth.factory({
            defaultCredentials: mockCredentials.none(),
          }),
          createServiceFactory({
            service: actionsServiceRef,
            deps: {},
            factory: () => new FakeActions([]),
          }),
          createServiceFactory({
            service: catalogServiceRef,
            deps: {},
            factory: () => catalogMock,
          }),
        ],
      });
      const created = await request(server)
        .post('/api/ai-chat/sessions')
        .set('Authorization', alice)
        .send({})
        .expect(201);
      await request(server)
        .post(`/api/ai-chat/sessions/${created.body.id}/runs`)
        .set('Authorization', alice)
        .send({ text: 'Hello' })
        .expect(200);
      expect(getEntities).not.toHaveBeenCalled();
      await waitForTitle(dbDisabled, created.body.id, 'Disabled title');
    } finally {
      await dbDisabled.destroy();
      await llm.close();
    }

    // 2) Enabled: queries Catalog and loads SKILL.md via UrlReader
    answers = [
      call('load_skill', { id: 'catalog-deploy' }),
      text('Loaded catalog deploy skill.'),
    ];
    llm = await startLlmServer(body => {
      const system = body.messages?.find(
        (m: { role?: string }) => m.role === 'system',
      )?.content;
      if (typeof system === 'string' && system.startsWith(TITLE_PROMPT_MARK)) {
        return { body: text('Catalog skill title') };
      }
      return { body: answers.shift() ?? text('done') };
    });
    const dbEnabled = await createDb();
    try {
      const { server } = await startTestBackend({
        features: [
          aiChatPlugin,
          mockServices.rootConfig.factory({
            data: {
              aiChat: {
                llm: { baseUrl: llm.url, model: 'test-model' },
                skills: {
                  catalog: {
                    enabled: true,
                    lifecycle: ['production'],
                  },
                },
                agents: {
                  sre: {
                    skills: ['catalog-deploy'],
                  },
                },
              },
            },
          }),
          mockServices.database.factory({ knex: dbEnabled }),
          mockServices.auditor.mock().factory,
          mockServices.httpAuth.factory({
            defaultCredentials: mockCredentials.none(),
          }),
          mockServices.urlReader.mock({ readUrl }).factory,
          createServiceFactory({
            service: actionsServiceRef,
            deps: {},
            factory: () => new FakeActions([]),
          }),
          createServiceFactory({
            service: catalogServiceRef,
            deps: {},
            factory: () => catalogMock,
          }),
        ],
      });
      const created = await request(server)
        .post('/api/ai-chat/sessions')
        .set('Authorization', alice)
        .send({ agentId: 'sre' })
        .expect(201);
      const runRes = await request(server)
        .post(`/api/ai-chat/sessions/${created.body.id}/runs`)
        .set('Authorization', alice)
        .send({ text: 'How do I deploy?' })
        .expect(200);

      const uiMessage = await readMessage(await parseSse(runRes.text));
      const part = uiMessage.parts.find(
        (p: { type: string }) => p.type === 'tool-load_skill',
      ) as { output: Record<string, unknown> } | undefined;
      expect(part?.output).toEqual({
        id: 'catalog-deploy',
        description: 'Catalog deploy runbook.',
        content: '# Catalog Deploy\nStep 1: verify rollout.',
      });
      expect(getEntities).toHaveBeenCalledWith(
        { filter: { kind: 'AiResource', 'spec.type': 'skill' } },
        expect.objectContaining({ credentials: expect.anything() }),
      );
      expect(readUrl).toHaveBeenCalledWith(
        'https://github.com/example/skills/tree/main/catalog-deploy/SKILL.md',
        expect.objectContaining({ signal: expect.anything() }),
      );
      await waitForTitle(dbEnabled, created.body.id, 'Catalog skill title');
    } finally {
      await dbEnabled.destroy();
    }
  });
});
