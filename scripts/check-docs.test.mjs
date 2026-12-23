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

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkConfigExamples,
  checkConfigReferenceHandbookLinks,
  checkDocs,
  compareConfigKeyCoverage,
  compareRootConfigKeyCoverage,
  countApiReportExports,
  diffRoutes,
  extractMarkdownRoutes,
  extractOpenApiRoutes,
  listConfigKeyPaths,
  listRootConfigKeyPaths,
  loadAiChatSchema,
} from './check-docs.mjs';

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);

function withTempDocs(files, fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-docs-config-'));
  try {
    for (const [rel, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
      fs.writeFileSync(path.join(tmp, rel), content);
    }
    return fn(tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const yamlDoc = (body, before = '') =>
  `# Title\n\n${before}\`\`\`yaml\n${body}\`\`\`\n`;

test('extractOpenApiRoutes parses HTTP methods and paths', () => {
  const yaml = [
    'paths:',
    '  /sessions:',
    '    get:',
    '      summary: list',
    '    post:',
    '      summary: create',
    '  /sessions/{id}:',
    '    delete:',
    '      summary: remove',
  ].join('\n');
  assert.deepEqual(extractOpenApiRoutes(yaml), [
    'GET /sessions',
    'POST /sessions',
    'DELETE /sessions/{id}',
  ]);
});

test('countApiReportExports counts top-level export declarations', () => {
  const report = [
    '```ts',
    'export function foo(): void;',
    'export type Bar = string;',
    '// export commented',
    '  export indented',
    '```',
  ].join('\n');
  assert.equal(countApiReportExports(report), 2);
});

test('checkDocs catches missing zh-TW mirror, mermaid blocks, broken refs, and relative npm README links', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-docs-test-'));
  try {
    fs.mkdirSync(path.join(tmp, 'docs/images'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'docs/zh-TW'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'plugins/ai-chat-node'), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, 'plugins/ai-chat-node/README.md'),
      'See [other](../ai-chat-common/README.md)\n',
    );
    fs.writeFileSync(
      path.join(tmp, 'docs/only-en.md'),
      'English | [繁體中文](zh-TW/only-en.md)\n\n```mermaid\ngraph TD;\n```\n\nSee `plugins/ai-chat-node/missing.ts#Nope`.\n',
    );
    fs.writeFileSync(
      path.join(tmp, 'docs/images/bad.excalidraw.svg'),
      '<svg></svg>',
    );

    const errors = checkDocs(tmp);
    assert.ok(errors.some(e => e.includes('Missing zh-TW mirror')));
    assert.ok(
      errors.some(e => e.includes('Mermaid diagram block is forbidden')),
    );
    assert.ok(errors.some(e => e.includes('points to missing file')));
    assert.ok(errors.some(e => e.includes('missing embedded Excalidraw')));
    assert.ok(errors.some(e => e.includes('contains relative "../" link')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('config examples: a valid partial example passes, including env substitution', async () => {
  const schema = await loadAiChatSchema(repoRoot);
  const body =
    'aiChat:\n  llm:\n    model: gpt-4o-mini\n    apiKey: ${AI_CHAT_API_KEY}\n  maxSteps: 5\n';
  withTempDocs({ 'docs/a.md': yamlDoc(body) }, tmp => {
    assert.deepEqual(checkConfigExamples(tmp, schema), []);
  });
});

test('config examples: unknown key, wrong type and wrong enum fail with file, line and key path', async () => {
  const schema = await loadAiChatSchema(repoRoot);
  const body = [
    'aiChat:',
    '  llm:',
    '    model: gpt-4o-mini',
    '  maxStepz: 5',
    '  maxSteps: many',
    '  retention:',
    '    expired:',
    '      store: tape',
    '',
  ].join('\n');
  withTempDocs({ 'README.md': 'intro\n\n' + yamlDoc(body) }, tmp => {
    const errors = checkConfigExamples(tmp, schema);
    // The fence is on line 5, so the block body starts on line 6.
    assert.ok(
      errors.some(
        e => e.startsWith('README.md:9:') && e.includes('aiChat.maxStepz'),
      ),
      errors.join('\n'),
    );
    assert.ok(
      errors.some(
        e => e.startsWith('README.md:10:') && e.includes('aiChat.maxSteps '),
      ),
      errors.join('\n'),
    );
    assert.ok(
      errors.some(
        e =>
          e.startsWith('README.md:13:') &&
          e.includes('aiChat.retention.expired.store'),
      ),
      errors.join('\n'),
    );
    assert.equal(errors.length, 3);
  });
});

test('config examples: skip marker is honored', async () => {
  const schema = await loadAiChatSchema(repoRoot);
  const bad = 'aiChat:\n  nope: 1\n';
  withTempDocs(
    {
      'docs/skipped.md': yamlDoc(bad, '<!-- check-docs: skip-config -->\n'),
      'docs/skipped-blank.md': yamlDoc(
        bad,
        '<!-- check-docs: skip-config -->\n\n',
      ),
      'docs/no-aichat.md': yamlDoc('backend:\n  nope: 1\n'),
    },
    tmp => {
      assert.deepEqual(checkConfigExamples(tmp, schema), []);
    },
  );
});

test('config examples: indented YAML blocks in list items are validated and honor skip marker', async () => {
  const schema = await loadAiChatSchema(repoRoot);
  const validDoc = [
    '# Guide',
    '',
    '1. Configure the plugin:',
    '',
    '   ```yaml',
    '   aiChat:',
    '     llm:',
    '       model: gpt-4o-mini',
    '',
    '     maxSteps: 5',
    '   ```',
    '',
  ].join('\n');
  const invalidDoc = [
    '# Guide',
    '',
    '1. Configure retention:',
    '',
    '   ```yaml',
    '   aiChat:',
    '     retention:',
    '       sessionTtlDays: 90',
    '   ```',
    '',
  ].join('\n');
  const skippedDoc = [
    '# Guide',
    '',
    '1. Outdated example:',
    '',
    '   <!-- check-docs: skip-config -->',
    '',
    '   ```yaml',
    '   aiChat:',
    '     retention:',
    '       sessionTtlDays: 90',
    '   ```',
    '',
  ].join('\n');
  withTempDocs(
    {
      'docs/valid.md': validDoc,
      'docs/skipped.md': skippedDoc,
    },
    tmp => {
      assert.deepEqual(checkConfigExamples(tmp, schema), []);
    },
  );
  withTempDocs({ 'docs/invalid.md': invalidDoc }, tmp => {
    const errors = checkConfigExamples(tmp, schema);
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.ok(
      errors[0].startsWith('docs/invalid.md:8:') &&
        errors[0].includes('aiChat.retention.sessionTtlDays'),
      errors[0],
    );
  });
});

test('config examples: keys declared by a module config.d.ts are accepted', async () => {
  const schema = await loadAiChatSchema(repoRoot);
  const body =
    'aiChat:\n  a2a:\n    targets:\n      bot:\n        agentCardUrl: https://agent.example.com\n        auth:\n          type: bearer\n          token: ${A2A_TOKEN}\n';
  withTempDocs({ 'docs/a.md': yamlDoc(body) }, tmp => {
    assert.deepEqual(checkConfigExamples(tmp, schema), []);
  });
  withTempDocs(
    {
      'docs/b.md': yamlDoc(
        'aiChat:\n  a2a:\n    targets:\n      bot:\n        nope: 1\n',
      ),
    },
    tmp => {
      const errors = checkConfigExamples(tmp, schema);
      assert.equal(errors.length, 1, errors.join('\n'));
      assert.ok(errors[0].includes('aiChat.a2a.targets.bot.nope'), errors[0]);
    },
  );
  assert.ok(
    listConfigKeyPaths(schema.aiChat).includes(
      'aiChat.a2a.targets.*.auth.token',
    ),
  );
});

test('config key coverage: lists keys missing from the docs and keys the docs invent', async () => {
  const schema = await loadAiChatSchema(repoRoot);
  const paths = listConfigKeyPaths(schema.aiChat);
  assert.ok(paths.includes('aiChat.input.images.maxBytes'));
  assert.ok(paths.includes('aiChat.agents.*.runtime'));

  const doc = [
    '| `aiChat.llm` | Yes |',
    '| `aiChat.input.images.maxBytes` | No |',
    '| `aiChat.agents.<id>.runtime` | No |',
    '| `aiChat.notAKey` | No |',
    '```yaml',
    'aiChat:',
    '  mcpServers:',
    '    github:',
    '      url: https://example.com',
    '      bogus: true',
    '```',
  ].join('\n');
  const { missingInDocs, unknownInDocs } = compareConfigKeyCoverage(
    schema.aiChat,
    doc,
  );
  assert.ok(!missingInDocs.includes('aiChat.llm'));
  assert.ok(!missingInDocs.includes('aiChat.input.images.maxBytes'));
  assert.ok(!missingInDocs.includes('aiChat.agents.*.runtime'));
  assert.ok(!missingInDocs.includes('aiChat.mcpServers.*.url'));
  assert.ok(missingInDocs.includes('aiChat.maxSteps'));
  assert.deepEqual(unknownInDocs, [
    'aiChat.mcpServers.github.bogus',
    'aiChat.notAKey',
  ]);
});

test('config schema: the frontend package exposes aiChat.tokenExchange.enabled', async () => {
  // The app depends on the frontend plugin, not on the backend package, so a
  // key that only the backend config.d.ts marks frontend is never sent to the
  // browser. Load the schema of the frontend package alone.
  const { loadConfigSchema } = await import('@backstage/config-loader');
  const collected = await loadConfigSchema({
    dependencies: [],
    packagePaths: [path.join(repoRoot, 'plugins/ai-chat/package.json')],
  });
  const entry = collected
    .serialize()
    .schemas.find(item => item.value?.properties?.aiChat);
  assert.ok(entry, 'the frontend package declares aiChat');
  const enabled =
    entry.value.properties.aiChat.properties?.tokenExchange?.properties
      ?.enabled;
  assert.ok(
    enabled,
    'plugins/ai-chat/config.d.ts declares aiChat.tokenExchange.enabled',
  );
  assert.equal(enabled.visibility, 'frontend');
});

test('config schema: runtimeOptions credential fields have secret visibility while open runtime keys validate', async () => {
  const schema = await loadAiChatSchema(repoRoot);
  const runtimeOptions =
    schema.aiChat.properties.agents.additionalProperties.properties
      .runtimeOptions;
  assert.equal(runtimeOptions.properties.apiKey.visibility, 'secret');
  assert.equal(
    runtimeOptions.properties.auth.properties.token.visibility,
    'secret',
  );
  assert.equal(
    runtimeOptions.properties.auth.properties.apiKey.visibility,
    'secret',
  );

  const body = [
    'aiChat:',
    '  agents:',
    '    dify-agent:',
    '      runtime: dify',
    '      runtimeOptions:',
    '        baseUrl: https://api.dify.ai',
    '        apiKey: ${DIFY_API_KEY}',
    '        defaultInputs:',
    '          team: platform',
    '    a2a-agent:',
    '      runtime: a2a',
    '      runtimeOptions:',
    '        agentCardUrl: https://agent.example.com',
    '        auth:',
    '          type: bearer',
    '          token: ${A2A_TOKEN}',
    '    wf-agent:',
    '      runtime: workflow-webhook',
    '      runtimeOptions:',
    '        endpoint: https://workflows.example.com/hooks/chat',
    '        auth:',
    '          type: apiKey',
    '          apiKey: ${WORKFLOW_KEY}',
    '          headerName: X-API-Key',
    '',
  ].join('\n');
  withTempDocs({ 'docs/runtimes.md': yamlDoc(body) }, tmp => {
    assert.deepEqual(checkConfigExamples(tmp, schema), []);
  });
});

test('config schema: owned roots include keycloak bearer and the action scope gateway', async () => {
  const schema = await loadAiChatSchema(repoRoot);
  const paths = listRootConfigKeyPaths(schema.root);
  assert.ok(paths.includes('aiChat.maxSteps'));
  assert.ok(!paths.includes('aiChat'));
  assert.ok(paths.includes('auth'));
  assert.ok(paths.includes('auth.providers'));
  assert.ok(paths.includes('auth.providers.keycloak-bearer.issuer'));
  assert.ok(paths.includes('auth.providers.keycloak-bearer.signIn.resolvers'));
  assert.ok(paths.includes('actionScopeGateway'));
  assert.ok(paths.includes('actionScopeGateway.enabled'));
  assert.ok(paths.includes('actionScopeGateway.scopes.read'));
  assert.ok(paths.includes('actionScopeGateway.actionScopes.*'));
  assert.ok(paths.includes('actionScopeGateway.mcpDeniedActions'));
  assert.equal(
    paths.filter(pathName => !pathName.startsWith('aiChat')).length,
    21,
  );

  const doc = [
    '`auth.backstageTokenExpiration`',
    '`actionScopeGateway.enabled`',
    '`auth.providers.keycloak-bearer.nope`',
    '`auth.providers.guest`',
  ].join(' ');
  const { missingInDocs, unknownInDocs } = compareRootConfigKeyCoverage(
    schema.root,
    doc,
  );
  assert.ok(!unknownInDocs.includes('auth.backstageTokenExpiration'));
  assert.ok(!unknownInDocs.includes('auth.providers.guest'));
  assert.ok(unknownInDocs.includes('auth.providers.keycloak-bearer.nope'));
  assert.ok(!missingInDocs.includes('actionScopeGateway.enabled'));
  assert.ok(missingInDocs.includes('actionScopeGateway.mcpDeniedActions'));
  assert.ok(missingInDocs.includes('aiChat.maxSteps'));
});

test('config examples: keycloak bearer and action scope gateway blocks are validated', async () => {
  const schema = await loadAiChatSchema(repoRoot);
  const keycloak = [
    'auth:',
    '  providers:',
    '    keycloak-bearer:',
    '      issuer: https://keycloak.example.com/realms/my-realm',
    '      audience: orchestrator',
    '      authorizedParties:',
    '        - orchestrator',
    '      signIn:',
    '        resolvers:',
    '          - resolver: emailMatchingUserEntityProfileEmail',
    '',
  ].join('\n');
  const gateway = [
    'actionScopeGateway:',
    '  enabled: true',
    '  enforceDelegatedScope: false',
    '  mcpPathPrefix: /api/mcp-actions',
    '  actionCacheTtlMs: 30000',
    '  scopes:',
    '    read: backstage-actions:read',
    '    write: backstage-actions:write',
    '    destructive: backstage-actions:destructive',
    '  actionScopes:',
    "    'ai-chat:deliver-delegation-result': backstage-actions:deliver",
    '  mcpDeniedActions:',
    "    - 'ai-chat:deliver-delegation-result'",
    '',
  ].join('\n');
  withTempDocs(
    {
      'docs/keycloak.md': yamlDoc(keycloak),
      'docs/gateway.md': yamlDoc(gateway),
      'docs/backend.md': yamlDoc('backend:\n  listen:\n    port: 7007\n'),
    },
    tmp => {
      assert.deepEqual(checkConfigExamples(tmp, schema), []);
    },
  );
  withTempDocs(
    {
      'docs/bad-gateway.md': yamlDoc(
        'actionScopeGateway:\n  enabled: []\n  nope: 1\n',
      ),
    },
    tmp => {
      const errors = checkConfigExamples(tmp, schema);
      assert.ok(
        errors.some(error => error.includes('actionScopeGateway.enabled')),
        errors.join('\n'),
      );
      assert.ok(
        errors.some(error => error.includes('actionScopeGateway.nope')),
        errors.join('\n'),
      );
    },
  );
});

test('http api routes: a markdown route table is compared with openapi routes', () => {
  const openApi = ['GET /sessions', 'POST /sessions/{id}/delegations/draft'];
  const doc =
    '| `GET` | `/sessions` | 200 | User |\n| `POST` | `/missing` | 201 | Owner |\n';
  const diff = diffRoutes(openApi, extractMarkdownRoutes(doc));
  assert.deepEqual(diff.missing, ['POST /sessions/{id}/delegations/draft']);
  assert.deepEqual(diff.extra, ['POST /missing']);
});

test('checkDocs reports http-api routes that do not match openapi.yaml', () => {
  withTempDocs(
    {
      'plugins/ai-chat-backend/src/schema/openapi.yaml':
        'paths:\n  /sessions:\n    get:\n',
      'docs/reference/http-api.md':
        'English | [繁體中文](../zh-TW/reference/http-api.md)\n\n| `POST` | `/nope` | 200 | |\n',
      'docs/zh-TW/reference/http-api.md':
        '[English](../../reference/http-api.md) | 繁體中文\n\n| `GET` | `/sessions` | 200 | |\n',
      'docs/public-interfaces.md':
        'English | [繁體中文](zh-TW/public-interfaces.md)\n\n| `GET` | `/sessions` | |\n',
      'docs/zh-TW/public-interfaces.md':
        '[English](../public-interfaces.md) | 繁體中文\n\n| `GET` | `/sessions` | |\n',
    },
    tmp => {
      const errors = checkDocs(tmp);
      assert.ok(
        errors.some(error =>
          error.includes(
            'docs/reference/http-api.md: missing OpenAPI route "GET /sessions"',
          ),
        ),
        errors.join('\n'),
      );
      assert.ok(
        errors.some(error =>
          error.includes(
            'docs/reference/http-api.md: documented route "POST /nope" does not exist in openapi.yaml',
          ),
        ),
        errors.join('\n'),
      );
      assert.ok(
        !errors.some(error =>
          error.includes('docs/zh-TW/reference/http-api.md: missing OpenAPI'),
        ),
        errors.join('\n'),
      );
    },
  );
});

test('checkDocs requires repository URLs in README files to exist', () => {
  withTempDocs(
    {
      'README.md':
        'See [missing](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/missing.md) and [ok](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/exists.md#section).\n',
      'docs/exists.md': 'English | [繁體中文](zh-TW/exists.md)\n',
      'docs/zh-TW/exists.md': '[English](../exists.md) | 繁體中文\n',
      'plugins/demo/README.md':
        'See [also missing](https://github.com/kwkevinchan/backstage-plugin-ai-chat/tree/main/docs/code-tour/06-module-a2a.md).\n',
    },
    tmp => {
      const errors = checkDocs(tmp);
      assert.ok(
        errors.some(error =>
          error.includes(
            'README.md: repository URL points to missing file "docs/missing.md"',
          ),
        ),
        errors.join('\n'),
      );
      assert.ok(
        errors.some(error =>
          error.includes(
            'plugins/demo/README.md: repository URL points to missing file "docs/code-tour/06-module-a2a.md"',
          ),
        ),
        errors.join('\n'),
      );
      assert.ok(
        !errors.some(error => error.includes('docs/exists.md"')),
        errors.join('\n'),
      );
    },
  );
});

test('configuration reference sections need a user-guide handbook link', () => {
  const heading = '## Knowledge Retrieval (`aiChat.knowledge`)\n';
  const tocOnly = '# Title\n\n1. [Knowledge](#knowledge-retrieval)\n\n';
  const linked =
    'See [Search the catalog knowledge](../user-guide/17-search-knowledge.md).\n';
  const anchorOnly =
    'See [this section](#knowledge-retrieval-aichatknowledge).\n';

  withTempDocs(
    {
      'docs/reference/configuration.md': `${tocOnly}${heading}${anchorOnly}`,
      'docs/zh-TW/reference/configuration.md': `${tocOnly}${heading}${linked}`,
    },
    tmp => {
      const errors = checkConfigReferenceHandbookLinks(tmp);
      assert.ok(
        errors.some(error =>
          error.includes(
            'docs/reference/configuration.md: section "Knowledge Retrieval (`aiChat.knowledge`)" has no user-guide handbook link',
          ),
        ),
        errors.join('\n'),
      );
      assert.ok(
        !errors.some(error =>
          error.includes('docs/zh-TW/reference/configuration.md:'),
        ),
        errors.join('\n'),
      );
    },
  );

  withTempDocs(
    {
      'docs/reference/configuration.md': `${heading}Handbook: [page](../user-guide/17-search-knowledge.md#goal).\n`,
      'docs/zh-TW/reference/configuration.md': `${heading}手冊：[檢索知識](../user-guide/17-search-knowledge.md)。\n`,
    },
    tmp => {
      assert.deepEqual(checkConfigReferenceHandbookLinks(tmp), []);
    },
  );
});
