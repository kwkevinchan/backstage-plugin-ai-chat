English | [繁體中文](../zh-TW/code-tour/11-tests-and-ci.md)

# 11 — Tests and CI

- **Covered paths**:
  - `packages/ai-chat-harness/src/testing/`
  - `plugins/ai-chat-backend/src/__testUtils__/index.ts`
  - `plugins/ai-chat-backend/src/integration/`
  - `e2e-tests/`
  - `playwright.config.ts`
  - `scripts/fake-llm.mjs`
  - `.github/workflows/ci.yml`
- **Reference commit**: `0cd9dd1`
- **Reading depth**: Core flow

## Question

When you change some code, which layer of tests finds a problem? Which checks run on CI for each PR, and what does each one check?

## Summary

The tests have four layers. The pure rules of the core use unit tests. The loop of the core is tested with the fake model, fake tools and in-memory log of `@kwkevinchan/ai-chat-harness/testing`. The backend adapters are tested on SQLite, and CI runs them one more time on PostgreSQL 16. The backend integration tests use the real `createHost()` and fake external services, and test from the routes to the database. Smoke uses Playwright to open the real development app and backend, and replaces the model with a server that answers from a script. CI first finds which files changed. A PR that changes only documentation skips the build, the tests, PostgreSQL and Smoke.

## Narrative

Compared with web MVC: the tests of the core and of `domain/` are like the unit tests of a model, the integration tests are like request specs with a test database, and Smoke is like a browser end-to-end test. The security rules (owner, approval, no error leaks) are mostly in the integration tests, because they cross many layers.

Smoke uses only what the development backend installs: the backend plugin, the example module and `dev-actions`. The three external runtime modules are not installed in the development backend, so Smoke does not test external runtimes.

## Diagram

![Tests and CI](../images/code-tour-11-tests-and-ci.excalidraw.svg)

## Step-by-step

1. **The test tools of the core.**
   - **What**: `ScriptedModel` answers from a script. `FakeToolGateway` supplies fake tools. `InMemoryItemLog` keeps the log in memory. `FakeClock` and `FakeRunControl` control the time and the lease.
   - **Why**: Each rule of the loop can be tested in a few milliseconds, without a database or a network. These tools are also public for people who write modules.
   - **Where**:
     - `packages/ai-chat-harness/src/testing/ScriptedModel.ts#ScriptedModel`
     - `packages/ai-chat-harness/src/testing/InMemoryItemLog.ts#InMemoryItemLog`
     - `packages/ai-chat-harness/src/testing/fakes.ts#FakeRunControl`
2. **One contract tests two implementations.**
   - **What**: `itemLogContract` is a set of tests. Both `InMemoryItemLog` and `KnexItemLog` run it.
   - **Why**: The core tests use the in-memory version. The contract makes sure that the database version behaves the same, so the results of the core tests are valid.
   - **Where**: `packages/ai-chat-harness/src/testing/itemLogContract.ts#itemLogContract`
3. **Database: SQLite or PostgreSQL.**
   - **What**: By default, `createDb` uses SQLite. When `BACKSTAGE_TEST_DATABASE_POSTGRES16_CONNECTION_STRING` is set, it uses PostgreSQL 16. `createMigratedDb` runs all migrations.
   - **Why**: The tests can run locally without a database server. Only PostgreSQL gives the correct behavior of locks, `LISTEN` / `NOTIFY` and writes at the same time, so CI runs the tests one more time.
   - **Where**:
     - `plugins/ai-chat-backend/src/__testUtils__/index.ts#createDb`
     - `plugins/ai-chat-backend/src/__testUtils__/index.ts#createMigratedDb`
4. **The backend integration tests.**
   - **What**: `createWorld` uses `createHost()` to make a full backend, with fake external services. `http.test.ts`, `streamRoutes.test.ts`, `sessionRoutes.test.ts`, `approvalRoutes.test.ts` goes through each route, and reads the stream back with the AI SDK parser. `twoBackends.test.ts` lets two backends share one database.
   - **Why**: A rule often crosses many layers. For example, "the original error text does not appear in the response" must be tested from the model adapter to SSE.
   - **Where**: `plugins/ai-chat-backend/src/integration/__testUtils__/index.ts#createWorld`
5. **Rules written as tests.**
   - **What**: `lintRules.test.ts` uses the lint configuration to check sample files. `packageBoundary.test.ts` and `assistantUiImports.test.ts` check the dependencies of the frontend packages. `*.property.test.ts` uses random inputs to test redaction, SSRF and the visible scope.
   - **Why**: When someone makes the lint configuration less strict, the tests fail. Random inputs can find edge cases that hand-written cases do not think of.
   - **Where**:
     - `packages/ai-chat-harness/src/lintRules.test.ts`
     - `plugins/ai-chat-backend/src/lintRules.test.ts`
     - `plugins/ai-chat/src/assistantUiImports.test.ts`
6. **Smoke.**
   - **What**: `playwright.config.ts` first starts `scripts/fake-llm.mjs`, the development backend and the app, then runs `e2e-tests/`. `scriptedReply` decides the reply from the start of the user message. For example, `list` calls a read-only tool, and `restart` calls a tool that needs approval. `SMOKE_APP` selects `app` or `app-next`.
   - **Why**: No API key is necessary, and the result is the same each time. The two apps use the old and the new frontend system.
   - **Where**:
     - `scripts/fake-llm.mjs#scriptedReply`
     - `e2e-tests/support.ts#snapshot`
7. **CI: find what changed.**
   - **What**: `Detect changes` compares the files of the PR. When only `docs/`, READMEs, `.changeset/` or `.claude/` change, `docs_only` is true. When only the frontend, e2e, scripts or the three external modules change, PostgreSQL is skipped. When only unit tests, scripts (except `scripts/fake-llm.mjs`) or the three external modules change, Smoke is skipped. A push to `main` always runs everything.
   - **Why**: A documentation PR does not need to wait for the build and the browser tests. The external modules are not installed in the development backend, so Smoke cannot test them.
   - **Where**: `.github/workflows/ci.yml`
8. **CI: the checks.**
   - **What**: `Boundaries and secrets` runs the self-test of the scanner, scans the tracked files and the commits and diff of this PR, and then runs gitleaks. `Verify (Backstage 1.56)` runs, in order: constraints, dependency directions, Backstage version, package metadata, changesets, configuration schema, Prettier, documentation checks, OpenAPI, types, API reports, lint, tests and build. At the end, it makes sure that the working tree did not change. `Backend tests (PostgreSQL 16)` runs the backend plugin tests on PostgreSQL. `Smoke` runs for each of the two apps, in two shards each.
   - **Why**: When `docs_only` is true, `Verify` runs only three steps: install, Prettier and documentation checks. The other steps are skipped. The boundary scan does not look at `docs_only`, and runs for each PR.
   - **Where**:
     - `scripts/check-boundaries.mjs`
     - `scripts/check-docs.mjs#checkDocs`

## Rules

| Rule                                                                                                      | Test or check that guards it                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The status code and stream content of each route, no error leaks, users read only their own conversations | `plugins/ai-chat-backend/src/integration/http.test.ts`, `plugins/ai-chat-backend/src/integration/streamRoutes.test.ts`, `plugins/ai-chat-backend/src/integration/sessionRoutes.test.ts`, `plugins/ai-chat-backend/src/integration/approvalRoutes.test.ts` |
| An approval runs the stored input, runs it only one time, and only the owner can decide                   | `plugins/ai-chat-backend/src/integration/hostFlows.test.ts`                                                                                                                                                                                               |
| Two backends share one database                                                                           | `plugins/ai-chat-backend/src/integration/twoBackends.test.ts`                                                                                                                                                                                             |
| Writes at the same time on PostgreSQL                                                                     | `plugins/ai-chat-backend/src/integration/postgresConcurrency.test.ts`                                                                                                                                                                                     |
| The screen flows of read, approve, deny, reload and stop                                                  | `e2e-tests/chat.test.ts`                                                                                                                                                                                                                                  |
| The bilingual mirror, links, `path#symbol` references and configuration samples of the documentation      | `scripts/check-docs.test.mjs`, `yarn check:docs`                                                                                                                                                                                                          |
| Commits and files have no local paths, private keys or tokens                                             | `scripts/check-boundaries.test.mjs`, `node scripts/check-boundaries.mjs --tracked`                                                                                                                                                                        |

## Related

- [Contributing guide](../../CONTRIBUTING.md)
- [01 — Code Map](01-map.md)
- [02 — The Loop of a Run](02-run-loop.md)
- [07 — External Runtime Modules](07-modules.md)
