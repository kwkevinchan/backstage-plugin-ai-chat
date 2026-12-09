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
import {
  checkDocs,
  countApiReportExports,
  extractOpenApiRoutes,
} from './check-docs.mjs';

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
