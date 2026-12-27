/** @jest-environment node */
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

// This test runs ESLint in Node, never in a browser. Running ESLint in a real
// Node child process avoids Jest VM conflicts with `eslint-plugin-jsx-a11y`
// (axe-core) and `eslint-plugin-unused-imports` while testing the real
// `.eslintrc.js` of this package.
// eslint-disable-next-line no-restricted-imports
import { execFileSync } from 'child_process';
// eslint-disable-next-line no-restricted-imports
import { resolve } from 'path';

const packageDir = resolve(__dirname, '..');

type LintMessage = { rule: string | null; message: string };
type LintCase = { file: string; code: string };

const runnerScript = `
const { ESLint } = require('eslint');
const { join } = require('path');
const fs = require('fs');

(async () => {
  const packageDir = process.argv[1];
  const cases = JSON.parse(fs.readFileSync(0, 'utf8'));
  const eslint = new ESLint({ cwd: packageDir });
  const results = [];
  for (const { file, code } of cases) {
    const [result] = await eslint.lintText(code, {
      filePath: join(packageDir, file),
    });
    results.push(
      result.messages.map(m => ({ rule: m.ruleId, message: m.message })),
    );
  }
  process.stdout.write(JSON.stringify(results));
})().catch(err => {
  process.stderr.write(String(err && err.stack ? err.stack : err));
  process.exit(1);
});
`;

function lintAll(cases: readonly LintCase[]): LintMessage[][] {
  const stdout = execFileSync(
    process.execPath,
    ['-e', runnerScript, packageDir],
    {
      cwd: packageDir,
      input: JSON.stringify(cases),
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    },
  );
  return JSON.parse(stdout) as LintMessage[][];
}

const rules = (messages: LintMessage[]) => messages.map(m => m.rule);

const inwardCases: readonly LintCase[] = [
  {
    file: 'src/domain/example.ts',
    code: "import {} from './approval';\n\nexport {};\n",
  },
  {
    file: 'src/application/example.ts',
    code: "import {} from '../domain/approval';\nimport {} from '../api/index';\nimport {} from '../routes';\n\nexport {};\n",
  },
  {
    file: 'src/adapters/example.ts',
    code: "import {} from '../domain/approval';\nimport {} from '../api/index';\n\nexport {};\n",
  },
];

const testDataCases: readonly LintCase[] = [
  {
    file: 'src/domain/example.test.ts',
    code: "import {} from '../testData';\n\nexport {};\n",
  },
  {
    file: 'src/application/example.test.ts',
    code: "import {} from '../testData';\n\nexport {};\n",
  },
];

const rejectedPairs: readonly [string, string][] = [
  ['src/domain/example.ts', '../application/busyRetry'],
  ['src/domain/example.test.ts', '../application/busyRetry'],
  ['src/domain/example.ts', '../api/index'],
  ['src/domain/example.ts', '../adapters/AiChatClient'],
  ['src/domain/example.ts', '../ui/ShareDialog'],
  ['src/domain/example.ts', '../index'],
  ['src/domain/example.ts', '../testData'],
  ['src/application/example.ts', '../adapters/AiChatClient'],
  ['src/application/example.test.ts', '../adapters/AiChatClient'],
  ['src/application/example.ts', '../adapters/AiChatTransport'],
  ['src/application/example.ts', '../ui/ShareDialog'],
  ['src/application/example.ts', '../plugin'],
  ['src/application/example.ts', '../index'],
  ['src/application/example.ts', '../testData'],
  ['src/application/useSessionChat.ts', '../adapters/AiChatClient'],
  ['src/application/useSessionChat.ts', '../ui/ShareDialog'],
];

describe('dependency rules of the frontend plugin', () => {
  const allCases: LintCase[] = [
    ...inwardCases,
    ...testDataCases,
    ...rejectedPairs.map(([file, source]) => ({
      file,
      code: `import {} from '${source}';\n\nexport {};\n`,
    })),
  ];
  let results: LintMessage[][] = [];

  beforeAll(() => {
    results = lintAll(allCases);
  });

  it('accepts imports that point inward', () => {
    inwardCases.forEach((_c, idx) => {
      expect(results[idx]).toEqual([]);
    });
  });

  it('lets test files import testData while keeping other cross-layer imports banned', () => {
    const offset = inwardCases.length;
    testDataCases.forEach((_c, idx) => {
      expect(results[offset + idx]).toEqual([]);
    });
  });

  it.each(rejectedPairs.map((pair, idx) => [...pair, idx] as const))(
    '%s rejects an import of %s',
    (_file, _source, idx) => {
      const offset = inwardCases.length + testDataCases.length;
      expect(rules(results[offset + idx])).toContain(
        'import/no-restricted-paths',
      );
    },
  );
});
