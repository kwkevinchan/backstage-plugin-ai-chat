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

import { ESLint } from 'eslint';
import { join, resolve } from 'path';

// Lints sample code as if it were a file of the package, with the real
// configuration of the package (.eslintrc.js). The samples are never written
// to disk; the imports they use point at files that exist.

const packageDir = resolve(__dirname, '..');
const eslint = new ESLint({ cwd: packageDir });

async function lint(file: string, code: string) {
  const [result] = await eslint.lintText(code, {
    filePath: join(packageDir, file),
  });
  return result.messages.map(m => ({ rule: m.ruleId, message: m.message }));
}

const rules = (messages: { rule: string | null }[]) =>
  messages.map(m => m.rule);

describe('dependency rules of the knowledge module', () => {
  it('accepts imports that point inward', async () => {
    expect(
      await lint(
        'src/domain/example.ts',
        "import {} from './knowledge';\n\nexport {};\n",
      ),
    ).toEqual([]);
    expect(
      await lint(
        'src/application/example.ts',
        "import {} from '../domain/knowledge';\nimport {} from './ports';\n\nexport {};\n",
      ),
    ).toEqual([]);
    expect(
      await lint(
        'src/adapters/persistence/example.ts',
        "import {} from '../../application/ports';\nimport {} from '../../domain/knowledge';\n\nexport {};\n",
      ),
    ).toEqual([]);
  });

  it('lets application test files import in-memory adapters', async () => {
    expect(
      await lint(
        'src/application/example.test.ts',
        "import {} from '../adapters/inMemory/MemoryKnowledgeStore';\n\nexport {};\n",
      ),
    ).toEqual([]);
  });

  it.each([
    ['src/domain/example.ts', '../application/ports'],
    ['src/domain/example.test.ts', '../application/ports'],
    ['src/domain/example.ts', '../adapters/inMemory/MemoryKnowledgeStore'],
    ['src/domain/example.test.ts', '../adapters/inMemory/MemoryKnowledgeStore'],
    ['src/domain/example.ts', '../adapters/persistence/PgKnowledgeStore'],
    ['src/domain/example.ts', '../config'],
    ['src/domain/example.ts', '../module'],
    ['src/domain/example.ts', '../index'],
    ['src/application/example.ts', '../adapters/inMemory/MemoryKnowledgeStore'],
    ['src/application/example.ts', '../adapters/persistence/PgKnowledgeStore'],
    [
      'src/application/example.test.ts',
      '../adapters/persistence/PgKnowledgeStore',
    ],
    ['src/application/example.ts', '../config'],
    ['src/application/example.ts', '../module'],
    ['src/application/example.test.ts', '../module'],
    ['src/application/example.ts', '../index'],
  ])('%s rejects an import of %s', async (file, source) => {
    const messages = await lint(
      file,
      `import {} from '${source}';\n\nexport {};\n`,
    );
    expect(rules(messages)).toContain('import/no-restricted-paths');
  });
});
