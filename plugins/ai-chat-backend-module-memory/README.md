# `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory`

[![npm version](https://img.shields.io/npm/v/@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory.svg)](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/LICENSE)

Optional Backstage AI Chat backend module that provides per-user personal memory storage (`MemoryStore`), lifecycle management (30-day short-term TTL, usage extension, promotion to long-term, compaction), asynchronous background extraction via `SchedulerService`, `ContextProvider` injection, user-scoped `/memories` CRUD HTTP endpoints (`GET`, `POST`, `PATCH`, `DELETE`), and `memory.*` Backstage Actions (`memory.list`, `memory.save`, `memory.update`, `memory.delete`).

## Requirements

- **PostgreSQL** is required for the `ai-chat` backend database. Startup fails fast with an explicit error when running on SQLite.
- Migrations are tracked in a dedicated `knex_migrations_memory` table with its own `ai_chat_user_memories` and `ai_chat_memory_extraction_queue` tables (independent of `@kwkevinchan/backstage-plugin-ai-chat-backend` and `@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge`).

## Installation

```bash
yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend-module-memory
```

Register the module in `packages/backend/src/index.ts`:

```ts
backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
backend.add(
  import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory'),
);
```

## Configuration

All settings under `aiChat.memory` are optional:

```yaml
aiChat:
  memory:
    # Maximum total memories (short-term + long-term) stored per user. Positive integer. Default: 200.
    maxMemoriesPerUser: 200
    # Short-term memory lifetime in days (extended when used). Positive integer. Default: 30.
    shortTermTtlDays: 30
    # Number of distinct runs a short-term memory is used before promotion to long-term. Positive integer. Default: 3.
    promotionThreshold: 3
    # Maximum characters of core long-term memories injected per call. Positive integer. Default: 4000.
    coreMaxChars: 4000
    # Maximum short-term memories retrieved per step. Positive integer. Default: 5.
    shortTermSearchLimit: 5
    # Background extraction scheduler interval in seconds. Positive integer. Default: 60.
    extractionIntervalSeconds: 60
    # Timeout in seconds for user-triggered memory organization preview model calls. Positive integer. Default: 60.
    organizeTimeoutSeconds: 60
    # Optional personal memory injection notice: omit or true = built-in, string (1–500 chars) = custom line, false = neutral header only.
    personalNotice: true
    # Optional repository memory injection notice: omit or true = built-in, string (1–500 chars) = custom line, false = neutral header only.
    repositoryNotice: true
    # Optional extra instructions appended to the extraction prompt (non-empty string, up to 4000 chars). Mutually exclusive with extractionPrompt.
    extractionInstructions: 'Focus on durable role, owned services, and workflow preferences. Ignore one-off debugging commands.'
    # Optional full replacement for the extraction system prompt (non-empty string, up to 4000 chars). Mutually exclusive with extractionInstructions.
    # extractionPrompt: 'Extract durable user preferences as {"memories":[{"content":"...","source":"stated"|"inferred","quote":"..."}]}.'
    # Optional model configuration for background memory extraction (managed modelId or inline endpoint).
    extractionModel:
      modelId: default
      timeoutSeconds: 30
```

## HTTP API (`/api/ai-chat/memories`)

All routes require authenticated `user` credentials (service tokens and unauthenticated callers are rejected) and strictly scope reads and writes to the signed-in user:

A delegated credential reads only: every other route returns `403` `DelegatedApprovalForbidden`. With `auth.omitIdentityTokenOwnershipClaim: false`, this includes the tokens that Backstage DCR or CIMD issues.

- `GET /api/ai-chat/memories`: lists the caller's personal memories along with usage metadata (`{ memories, limit, longTermCount, longTermInjectedCount, organizeEnabled }`).
- `POST /api/ai-chat/memories`: creates a `stated` personal memory (`{ content, kind? }`, `content` 1–500 chars) and returns `201` with `{ memory }` (`409` if `maxMemoriesPerUser` is full of long-term memories).
- `PATCH /api/ai-chat/memories/:id`: updates `content` and/or `kind` (`long_term` clears `expiresAt`) and returns `200` with `{ memory }` (`404` when not found or owned by another user).
- `DELETE /api/ai-chat/memories/:id`: deletes a memory and returns `204` (`404` when not found or owned by another user).
- `POST /api/ai-chat/memories/organize/preview`: asks the configured model (`aiChat.memory.extractionModel`, or `aiChat.llm` when omitted) to propose merges, rewrites, and deletions without modifying storage (`200` with `{ considered, total, changes }`, `503` if unavailable or the model fails).
- `POST /api/ai-chat/memories/organize/apply`: validates optimistic-concurrency content revisions and atomically applies user-approved changes in one transaction (`200` with the same shape as `GET /api/ai-chat/memories`, `400` on invalid input, `409` with `{ error, conflictIndices }` if any source memory changed or disappeared, `503` if unavailable).

## Backstage Actions (`memory.*`)

Registered via `actionsRegistryServiceRef` so AI Chat and MCP clients can manage personal memories under Backstage's approval flow. All four actions derive `userRef` strictly from `credentials` (never from tool input) and reject non-user principals:

With the [action scope gateway](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/plugins/backend-module-action-scope-gateway/README.md), external MCP clients can call only `memory.list` by default.

- `memory.list` (`readOnly: true`): lists the signed-in user's memories with optional `kind`, `query`, and `limit` filters.
- `memory.save` (`readOnly: false`, `destructive: false`): creates a `stated` memory (`content`, optional `kind`) after explicit user approval.
- `memory.update` (`readOnly: false`, `idempotent: true`): updates an existing memory's `content` and/or `kind` by `id` after explicit user approval.
- `memory.delete` (`readOnly: false`, `destructive: true`): deletes an existing memory by `id` after explicit user approval.

### Behavior & Security Notes

- **Strict per-user isolation**: Every `MemoryStore` operation requires `userRef`. All `/api/ai-chat/memories` routes and `memory.*` Actions accept user credentials only (rejecting service principals) and return 404 for memories owned by other users. Administrators cannot read or mutate other users' memories.
- **Trust boundary on extraction**: Only text typed directly by the user (`user_message.text`) with a verbatim quote can produce `source: 'stated'` (long-term) memories. Tool outputs, pasted references, page snapshots, and agent replies are treated as untrusted content and forced to `source: 'inferred'` (short-term). These code-level checks (including the 10-item and 500-character limits) still apply when `aiChat.memory.extractionPrompt` replaces the built-in extraction prompt. When `aiChat.memory.extractionModel` is configured, conversation text and tool outputs are sent to that endpoint for extraction.
- **Repository memory (`repo-memory` ContextProvider)**: When a chat session (`ctx.sessionEntityRef`) or page (`page.entityRef`) is bound to a Backstage Catalog entity readable by the caller, reads `.ai-chat/memory/*.md` from the repository root of the entity's `backstage.io/source-location` via `UrlReaderService.search`, with the integration credentials of the backend. File names must match `^[a-z0-9][a-z0-9-]{0,63}\.md$`. Each file uses YAML frontmatter (`paths` globs and `last_verified: YYYY-MM-DD`, optional `title`). Globs are matched against paths mentioned in the latest user message (falling back to all valid files when none are mentioned or no slash tokens match), and files whose `last_verified` is strictly older than 180 days are marked `[stale: last_verified YYYY-MM-DD]`. Skips loading when no entity is bound.
- **Session & deletion semantics**: Deleting a chat session does not delete personal memories that were extracted from it. Deleting a memory removes it from storage, search, and `ContextProvider` immediately (including any merged record that absorbed the deleted ID), but does not retroactively modify historical model input logs already sent to a model (which follow session deletion).

## Documentation

- [Configuration reference](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/reference/configuration.md)
- [Built-in prompts reference](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/reference/built-in-prompts.md)
- [Public interfaces](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/public-interfaces.md)
