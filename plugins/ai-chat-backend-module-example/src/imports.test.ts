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

import { createBackendPlugin } from '@backstage/backend-plugin-api';
import { startTestBackend } from '@backstage/backend-test-utils';
import {
  aiChatHarnessExtensionPoint,
  type AgentDefinition,
  type ModelClient,
  type ContextProvider,
  type Skill,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { aiChatExampleModule as exampleModule } from './module';

const SPEC = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g;
const ALLOWED = [
  /^@kwkevinchan\/backstage-plugin-ai-chat-node$/,
  /^@backstage\//,
  /^\./,
];

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...sourceFiles(path));
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts'))
      found.push(path);
  }
  return found;
}

describe('the example module', () => {
  it('does not import the host or the harness', () => {
    const root = resolve(__dirname);
    const files = sourceFiles(root);
    expect(files.map(file => relative(root, file)).sort()).toEqual([
      'index.ts',
      'module.ts',
    ]);
    const specs = files.flatMap(file => {
      const text = readFileSync(file, 'utf8');
      return [...text.matchAll(SPEC)].map(match => ({
        file,
        spec: match[1],
      }));
    });
    expect(specs.length).toBeGreaterThan(0);
    const forbidden = specs.filter(
      ({ spec }) =>
        spec.includes('backstage-plugin-ai-chat-backend') ||
        spec.includes('ai-chat-harness') ||
        !ALLOWED.some(pattern => pattern.test(spec)),
    );
    const outside = specs
      .filter(({ spec }) => spec.startsWith('.'))
      .map(({ file, spec }) => relative(root, resolve(file, '..', spec)))
      .filter(target => target.startsWith('..') || target === '..');
    expect(forbidden).toEqual([]);
    expect(outside).toEqual([]);
  });

  it('registers an agent, a skill and a context provider for example.com', async () => {
    const agents: AgentDefinition[] = [];
    const skills: Skill[] = [];
    const models = new Map<string, ModelClient>();
    const providers: ContextProvider[] = [];
    const stub = createBackendPlugin({
      pluginId: 'ai-chat',
      register(env) {
        env.registerExtensionPoint(aiChatHarnessExtensionPoint, {
          addAgent(agent) {
            agents.push(agent);
          },
          addHook() {},
          addSkill(skill) {
            skills.push(skill);
          },
          addSkillProvider() {},
          addModelClient(id, client) {
            models.set(id, client);
          },
          addModelProvider() {},
          addEmbeddingProvider() {},
          setModelFetch() {},
          addAgentRuntime() {},
          addContextProvider(provider) {
            providers.push(provider);
          },
        });
        // A plugin has to register an init, even when the module does the work.
        env.registerInit({
          deps: {},
          async init() {},
        });
      },
    });

    await startTestBackend({ features: [stub, exampleModule] });

    expect(agents.length).toBeGreaterThanOrEqual(1);
    expect(agents.map(agent => agent.id)).toContain('guide');
    expect(
      agents.some(agent => agent.systemPrompt.includes('example.com')),
    ).toBe(true);
    expect(skills.map(skill => skill.id)).toContain('getting-started');
    expect(
      skills.some(skill => skill.description.includes('example.com')),
    ).toBe(true);

    // The model client reads the bytes of an image with `readImage`.
    const echo = models.get('example-echo')!;
    const chunks: unknown[] = [];
    for await (const chunk of echo.stream(
      {
        system: 'system',
        tools: [],
        messages: [
          {
            role: 'user',
            content: 'hello',
            images: [
              { attachmentId: 'a1', mediaType: 'image/png', name: 'a.png' },
              { attachmentId: 'gone', mediaType: 'image/png', name: 'b.png' },
            ],
          },
        ],
      },
      {
        signal: new AbortController().signal,
        sessionId: 's1',
        readImage: async image =>
          image.attachmentId === 'a1'
            ? { mediaType: 'image/png', bytes: new Uint8Array(3) }
            : undefined,
      },
    )) {
      chunks.push(chunk);
    }
    expect(chunks).toEqual([
      {
        type: 'text',
        text: 'You wrote: hello\nImage 1: 3 bytes\nImage 2: not available',
      },
    ]);
    expect(providers.map(provider => provider.id)).toEqual(['docs-site']);
    expect(
      await providers[0].provide({
        sessionId: 's',
        runId: 'r',
        principal: undefined,
        agentId: 'guide',
        step: 1,
        signal: new AbortController().signal,
      }),
    ).toContain('example.com');
  });
});
