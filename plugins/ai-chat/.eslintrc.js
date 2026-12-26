// The dependency rules of the frontend plugin. `import/no-restricted-paths` is
// an allow list: `src/domain` imports only `src/domain`; `src/application`
// imports only `src/domain`, `src/application`, the API contract in `src/api`
// and the route references. Test files may also use `src/testData.ts`.

// The hook of the chat creates the stream transport itself. Passing it in would
// need a factory interface with one implementation.
const createsTransport = ['src/application/useSessionChat.ts'];

const pathsRule = (testSupport = []) => [
  'error',
  {
    // Relative to the package, whatever the working directory is.
    basePath: __dirname,
    zones: [
      {
        target: './src/domain',
        from: './src',
        except: ['./domain', ...testSupport],
        message: 'domain imports only domain (inner circle only)',
      },
      {
        target: './src/application',
        from: './src',
        except: [
          './domain',
          './application',
          './api',
          './routes.ts',
          ...testSupport,
        ],
        message: 'application imports only domain, application, api and routes',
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
      files: ['**/*.test.*'],
      rules: {
        'import/no-restricted-paths': pathsRule(['./testData.ts']),
      },
    },
    {
      files: createsTransport,
      rules: { 'import/no-restricted-paths': 'off' },
    },
  ],
});
