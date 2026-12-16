# `@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory`

[![npm version](https://img.shields.io/npm/v/@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory.svg)](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/LICENSE)

Optional Backstage AI Chat backend module that provides per-user personal memory storage (`MemoryStore`), lifecycle management (30-day short-term TTL, usage extension, promotion to long-term, compaction), asynchronous background extraction via `SchedulerService`, `ContextProvider` injection, and user-scoped `/memories` list/delete HTTP endpoints.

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
    # Optional extra instructions appended to the extraction prompt (non-empty string, up to 4000 chars).
    extractionInstructions: 'Focus on durable role, owned services, and workflow preferences. Ignore one-off debugging commands.'
    # Optional OpenAI-compatible Chat Completions endpoint for background memory extraction.
    extractionModel:
      baseUrl: https://api.openai.com/v1
      model: gpt-4o-mini
      apiKey: ${OPENAI_API_KEY}
      timeoutSeconds: 30
```

### Behavior & Security Notes

- **Strict per-user isolation**: Every `MemoryStore` operation requires `userRef`. `GET /api/ai-chat/memories` and `DELETE /api/ai-chat/memories/:id` accept user credentials only (rejecting service principals) and return 404 for memories owned by other users. Administrators cannot read other users' memories.
- **Trust boundary on extraction**: Only text typed directly by the user (`user_message.text`) with a verbatim quote can produce `source: 'stated'` (long-term) memories. Tool outputs, pasted references, page snapshots, and agent replies are treated as untrusted content and forced to `source: 'inferred'` (short-term). When `aiChat.memory.extractionModel` is configured, conversation text and tool outputs are sent to that endpoint for extraction.
- **Repository memory (`repo-memory` ContextProvider)**: When a chat session (`ctx.sessionEntityRef`) or page (`page.entityRef`) is bound to a Backstage Catalog entity readable by the caller, reads `.ai-chat/memory/*.md` from the repository root of the entity's `backstage.io/source-location` via `UrlReaderService.search`. Each file uses YAML frontmatter (`paths` globs and `last_verified: YYYY-MM-DD`, optional `title`). Globs are matched against paths mentioned in the latest user message (falling back to all valid files when none are mentioned or no slash tokens match), and files whose `last_verified` is strictly older than 180 days are marked `[stale: last_verified YYYY-MM-DD]`. Skips loading when no entity is bound.
- **Session & deletion semantics**: Deleting a chat session does not delete personal memories that were extracted from it. Deleting a memory removes it from storage, search, and `ContextProvider` immediately (including any merged record that absorbed the deleted ID), but does not retroactively modify historical model input logs already sent to a model (which follow session deletion).

## Documentation

- [Configuration reference](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/reference/configuration.md)
- [Public interfaces](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/public-interfaces.md)
