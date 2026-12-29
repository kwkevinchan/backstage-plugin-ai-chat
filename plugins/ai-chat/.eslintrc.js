// The dependency rules of the frontend plugin. `import/no-restricted-paths` is
// an allow list: `src/domain` imports only `src/domain` and the translation;
// `src/application` imports only `src/domain`, `src/application`, the API
// contract in `src/api`, the route references and the translation. Test files
// may also use `src/testData.ts` and `src/__testUtils__`.
// `src/application/useSessionChat.ts` disables the rule on the single line that
// imports `AiChatTransport`.

const pathsRule = (testSupport = []) => [
  'error',
  {
    // Relative to the package, whatever the working directory is.
    basePath: __dirname,
    zones: [
      {
        target: './src/domain',
        from: './src',
        except: ['./domain', './translation.ts', ...testSupport],
        message:
          'domain imports only domain (inner circle only) and the translation',
      },
      {
        target: './src/application',
        from: './src',
        except: [
          './domain',
          './application',
          './api',
          './routes.ts',
          './translation.ts',
          ...testSupport,
        ],
        message:
          'application imports only domain, application, api, routes and the translation',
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
        'import/no-restricted-paths': pathsRule([
          './testData.ts',
          './__testUtils__',
        ]),
      },
    },
  ],
});
