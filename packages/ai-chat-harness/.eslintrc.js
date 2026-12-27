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

// The dependency rules of the core (architecture: "Keeping the direction with
// lint"). Three layers of checks:
//
// 1. The whole package never imports `@backstage/*`, tests included. The
//    manifest has no such runtime dependency either, and
//    `@backstage/no-undeclared-imports` rejects an import it does not list.
// 2. `import/no-restricted-paths` is an allow list. `domain` imports only
//    `domain`; `application` imports only `domain` and `application`. Anything
//    else under `src`, including `src/index.ts` (what `'..'` resolves to) and
//    `src/testing`, is refused. Test files may also import `src/testing`.
// 3. `domain/` and `application/` also never import `express` or `knex`, and
//    do not use `fetch`.
// 4. `domain/` and `application/` cannot run code, start a process, touch the
//    file system or open a network (S-01): no import of `fs`, `child_process`,
//    `vm`, `worker_threads`, `cluster`, `module`, `net`, `http`, `https` or
//    `dgram` (with or without `node:`), and no `eval` or `new Function`. The
//    other ways to get a module are closed too: no `require`, `process`,
//    `globalThis`, `global` or `module` (outside test files), no dynamic
//    `import()` and no `import x = require()`. The only way out of the core
//    is a port.
// 5. `domain/` has no `async` function, no `await`, no `Promise`, and imports
//    no Node.js built-in module (`fs`, `path`, `crypto`, `node:*` and so on).
//
// `src/lintRules.test.ts` lints sample files against this configuration.

const baseRestrictedPatterns = [
  // The patterns of the shared Backstage configuration, which the override
  // below replaces for these folders.
  '*.stories*',
  '*.test*',
  '**/__testUtils__/**',
  '**/__mocks__/**',
];

const { builtinModules } = require('module');

const noBackstage = '@backstage/*';
const noFrameworkPaths = ['express', 'knex'];
const noFrameworkPatterns = ['express/*', 'knex/*'];
// Every Node.js built-in module, with and without the `node:` prefix.
const noNodePaths = builtinModules;
const noNodePatterns = ['node:*', ...builtinModules.map(name => `${name}/*`)];

// What would let the core run code, reach the file system or open a network
// (S-01).
const noExecutionPaths = [
  'fs',
  'fs/promises',
  'child_process',
  'vm',
  'worker_threads',
  'cluster',
  // `createRequire` opens every other door; the others open a network.
  'module',
  'net',
  'http',
  'https',
  'dgram',
];
const noExecutionAll = [
  ...noExecutionPaths,
  ...noExecutionPaths.map(name => `node:${name}`),
];

const fetchGlobal = { name: 'fetch', message: 'Use a port instead of fetch.' };
const noGlobals = [
  fetchGlobal,
  ...['require', 'process', 'globalThis', 'global', 'module'].map(name => ({
    name,
    message: `The core has no ${name}: it reaches the outside through a port.`,
  })),
];
const noModuleSyntax = [
  {
    selector: 'ImportExpression',
    message: 'The core has no dynamic import.',
  },
  {
    selector: 'TSExternalModuleReference',
    message: 'The core has no import x = require().',
  },
];

// The test files of the shared configuration (@backstage/cli, eslint-factory).
const testFiles = [
  '**/*.test.*',
  '**/*.stories.*',
  '**/__testUtils__/**',
  '**/__mocks__/**',
  'src/setupTests.*',
  '!src/**',
];

const testFilesOf = folder => [
  `${folder}/**/*.test.*`,
  `${folder}/**/__testUtils__/**`,
];

const importsRule = (paths, patterns) => [
  'error',
  {
    paths: [...noFrameworkPaths, ...paths],
    patterns: [noBackstage, ...noFrameworkPatterns, ...patterns],
  },
];

const pathsRule = (allowedForTests = false) => [
  'error',
  {
    // Relative to the package, whatever the working directory is.
    basePath: __dirname,
    zones: [
      {
        target: './src/domain',
        from: './src',
        except: allowedForTests ? ['./domain', './testing'] : ['./domain'],
        message: 'domain imports only domain (inner circle only)',
      },
      {
        target: './src/application',
        from: './src',
        except: allowedForTests
          ? ['./domain', './application', './testing']
          : ['./domain', './application'],
        message: 'application imports only domain and application',
      },
    ],
  },
];

module.exports = require('@backstage/cli/config/eslint-factory')(__dirname, {
  restrictedImportPatterns: [noBackstage],
  settings: {
    // `import/no-restricted-paths` resolves each import to a file. Without
    // the TypeScript extensions an import without an extension does not
    // resolve, and the rule sees nothing.
    'import/resolver': {
      node: { extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'] },
    },
  },
  rules: {
    'import/no-restricted-paths': pathsRule(),
  },
  overrides: [
    {
      // Test files get their own restricted imports from the shared
      // configuration, which has no patterns. They may use `src/testing`.
      files: testFiles,
      rules: {
        'import/no-restricted-paths': pathsRule(true),
        'no-restricted-imports': ['error', { patterns: [noBackstage] }],
      },
    },
    {
      files: ['src/domain/**', 'src/application/**'],
      rules: {
        'no-restricted-imports': importsRule(
          noExecutionAll,
          baseRestrictedPatterns,
        ),
        'no-restricted-globals': ['error', fetchGlobal],
        'no-eval': 'error',
        'no-implied-eval': 'error',
        'no-new-func': 'error',
      },
    },
    {
      // The ways round an `import` statement (S-01). Test files may use the
      // globals of the test runner.
      files: ['src/domain/**', 'src/application/**'],
      excludedFiles: ['**/*.test.*'],
      rules: {
        'no-restricted-globals': ['error', ...noGlobals],
        'no-restricted-syntax': ['error', ...noModuleSyntax],
      },
    },
    {
      // Pure code: no I/O and nothing asynchronous.
      files: ['src/domain/**'],
      rules: {
        'no-restricted-imports': importsRule(noNodePaths, [
          ...baseRestrictedPatterns,
          ...noNodePatterns,
        ]),
        'no-restricted-syntax': [
          'error',
          ...noModuleSyntax,
          {
            selector: ':function[async=true]',
            message: 'The domain circle has no async function.',
          },
          {
            selector: 'AwaitExpression',
            message: 'The domain circle has no await.',
          },
          {
            selector: "Identifier[name='Promise']",
            message: 'The domain circle has no Promise.',
          },
        ],
      },
    },
    {
      // Test files may use the helpers in `__testUtils__`; importing other
      // test/story/mock files and the other limits of their circle stay banned.
      files: testFilesOf('src/application'),
      rules: {
        'no-restricted-imports': importsRule(
          noExecutionAll,
          baseRestrictedPatterns.filter(p => p !== '**/__testUtils__/**'),
        ),
      },
    },
    {
      files: testFilesOf('src/domain'),
      rules: {
        'no-restricted-imports': importsRule(noNodePaths, [
          ...baseRestrictedPatterns.filter(p => p !== '**/__testUtils__/**'),
          ...noNodePatterns,
        ]),
      },
    },
  ],
});
