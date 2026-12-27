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

// The dependency direction of the module, as an allow list: `src/domain`
// imports only `src/domain`, and `src/application` imports only `src/domain`
// and `src/application`. Application test files may also use `adapters/inMemory`.
const pathsRule = (allowedForTests = false) => [
  'error',
  {
    // Relative to the package, whatever the working directory is.
    basePath: __dirname,
    zones: [
      {
        target: './src/domain',
        from: './src',
        except: ['./domain'],
        message: 'domain imports only domain (inner circle only)',
      },
      {
        target: './src/application',
        from: './src',
        except: allowedForTests
          ? ['./domain', './application', './adapters/inMemory']
          : ['./domain', './application'],
        message: 'application imports only domain and application',
      },
    ],
  },
];

module.exports = require('@backstage/cli/config/eslint-factory')(__dirname, {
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
      files: ['src/**/*.test.ts'],
      rules: { 'import/no-restricted-paths': pathsRule(true) },
    },
  ],
});
