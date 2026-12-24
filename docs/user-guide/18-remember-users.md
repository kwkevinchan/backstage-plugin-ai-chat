English | [繁體中文](../zh-TW/user-guide/18-remember-users.md)

# 18 — Remember Users and Repositories

## Goal

Let the model remember preferences the signed-in user stated, and read `.ai-chat/memory/*.md` from the repository root when the conversation is about a Catalog entity. Personal memories belong to the user, not to one Session.

**When to use**

- The user stated how the model should behave later, and later Runs should carry those preferences.
- A repository already keeps notes for the model, and the Catalog entity has `backstage.io/source-location`.

**When not to use**

- The database is SQLite. This module stops at startup.
- You want several users to share one memory store. Storage and HTTP both follow the signed-in user.
- You want deleting a Session to forget the person. Deleting a Session does not delete personal memories.

## Prerequisites

- You completed [01 — Install and Connect a Model](01-install-and-connect.md).
- The AI Chat database is PostgreSQL.
- Repository memory needs the Catalog and UrlReader, so the backend can read files from `backstage.io/source-location`.

## Steps

1. Install the module and register it in `packages/backend/src/index.ts`:

   ```bash
   yarn --cwd packages/backend add @kwkevinchan/backstage-plugin-ai-chat-backend-module-memory
   ```

   ```ts
   backend.add(import('@kwkevinchan/backstage-plugin-ai-chat-backend'));
   backend.add(
     import('@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory'),
   );
   ```

2. With `aiChat.memory` omitted, the defaults below apply. Set the keys when you want a different cap or a different lifetime:

   ```yaml
   aiChat:
     memory:
       maxMemoriesPerUser: 200
       shortTermTtlDays: 30
       promotionThreshold: 3
       coreMaxChars: 4000
       shortTermSearchLimit: 5
       extractionIntervalSeconds: 60
   ```

3. Background extraction uses a local deterministic extractor for explicit user preferences when `extractionModel` is omitted. To use a model, set `extractionModel`. `modelId` names `default` (`aiChat.llm`), a key of `aiChat.models`, or a model a module registered. An empty `{}` reuses `aiChat.llm`. An inline endpoint needs `baseUrl` and `model`. `apiKey` and `auth` cannot both be set:

   ```yaml
   aiChat:
     memory:
       extractionInstructions: Keep only tool and format preferences the user stated.
       extractionModel:
         modelId: default
         timeoutSeconds: 30
   ```

   `extractionInstructions` is appended to the built-in extraction prompt. The built-in JSON shape, original-language rule, `<untrusted_content>` boundary, and `stated` / `quote` rules still apply.

4. Put the memory actions in a toolset. `memory.list` is read-only. `memory.save` and `memory.update` ask for approval. `memory.delete` is destructive and also asks for approval. See [03 — Add Backstage Actions as Toolsets](03-add-backstage-actions.md).

5. The user can also call `/api/ai-chat/memories` (GET, POST, PATCH, DELETE). Every row belongs to the signed-in user.

6. Repository memory lives at `.ai-chat/memory/*.md` in the repository named by the entity's `backstage.io/source-location`. The file name is lowercase letters, digits, and `-`, starts with a letter or a digit, and ends in `.md`. The part before `.md` is at most 64 characters. The frontmatter needs `paths` and `last_verified`:

   ```yaml
   paths:
     - src/**
   last_verified: 2026-01-15
   ```

   The body is the note for the model. `paths` are globs matched against paths that appear in the conversation.

7. Restart the backend. The migration table is `knex_migrations_memory`.

## Result

- Only text the user typed, with a verbatim quote, can become a `stated` long-term memory. The quote must be a span of the user's own text, and every searchable token of the memory must appear in the quote. Tool output, references, page snapshots, model replies, and text that does not match a quote are stored as `inferred` short-term memories.
- A short-term memory is promoted after it is used in `promotionThreshold` distinct Runs. Each use extends the short-term lifetime. The lifetime is `shortTermTtlDays`.
- Each user can store at most `maxMemoriesPerUser` memories (short-term plus long-term). When long-term memories fill the cap, the model is told that new memories wait until the user deletes some.
- Each call injects at most `coreMaxChars` of long-term memory. Each Step retrieves at most `shortTermSearchLimit` related short-term memories.
- Background extraction runs every `extractionIntervalSeconds`. With `extractionModel` omitted, the local extractor handles explicit preferences.
- Near-duplicate short-term memories are merged automatically only when the user's memory count reaches `maxMemoriesPerUser` (the similarity threshold is 0.7 and has no config key). Long-term memories are never merged or deleted automatically; users can preview and apply merges, rewrites, or deletions via `/api/ai-chat/memories/organize/preview` and `/api/ai-chat/memories/organize/apply` (using `extractionModel` when set, or `aiChat.llm` otherwise, with timeout `organizeTimeoutSeconds`).
- Repository memory is read through UrlReader as the user. A file is stale when `last_verified` is strictly more than 180 days before today (UTC). Exactly 180 days is not stale. One injection keeps at most 4000 characters, and the read cache lasts 300 seconds. Those three numbers are not config keys.
- Deleting a Session, sharing a Session, or letting a Session expire does not delete personal memories.

The keys on this page:

| Key                                            | Default | Description                                                                 |
| ---------------------------------------------- | ------- | --------------------------------------------------------------------------- |
| `aiChat.memory.maxMemoriesPerUser`             | `200`   | Maximum memories stored for one user                                        |
| `aiChat.memory.shortTermTtlDays`               | `30`    | Short-term lifetime in days, extended when the memory is used               |
| `aiChat.memory.promotionThreshold`             | `3`     | Distinct Runs that must use a short-term memory before it becomes long-term |
| `aiChat.memory.coreMaxChars`                   | `4000`  | Maximum characters of long-term memory injected on one call                 |
| `aiChat.memory.shortTermSearchLimit`           | `5`     | Short-term memories retrieved on one Step                                   |
| `aiChat.memory.extractionIntervalSeconds`      | `60`    | Seconds between background extraction runs                                  |
| `aiChat.memory.organizeTimeoutSeconds`         | `60`    | Timeout in seconds for memory organization preview model calls              |
| `aiChat.memory.extractionModel`                | Unset   | Omitted uses the local extractor. `modelId` or `{}` reuses a managed model  |
| `aiChat.memory.extractionModel.timeoutSeconds` | `30`    | Timeout in seconds for an extraction model request                          |

For the full rules, see the [Configuration Reference](../reference/configuration.md#personal-memory-aichatmemory).

## Troubleshooting

| Problem                                                                 | Cause and fix                                                                                                                                                   |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Startup fails with a message that the memory module requires PostgreSQL | The database client is SQLite. Use PostgreSQL                                                                                                                   |
| The model says the memory store is full                                 | Long-term memories reached `maxMemoriesPerUser`. The user deletes memories they no longer want                                                                  |
| Something the user said did not become a long-term memory               | The extractor did not get a verbatim quote of the user's text, or a token of the content is missing from the quote. It stays `inferred` and short-term          |
| A Session was deleted and the preference is still there                 | Personal memories are not deleted with the Session. Delete them with `memory.delete` or `DELETE /api/ai-chat/memories`                                          |
| A repository note does not appear                                       | The entity has no `backstage.io/source-location`, the file name does not match the rule, `last_verified` is not `YYYY-MM-DD`, or UrlReader cannot read the path |
| A note is marked stale                                                  | `last_verified` is more than 180 days before today. Update the date in the file                                                                                 |

---

Previous: [17 — Search Catalog Knowledge](17-search-knowledge.md) | Next: [19 — Delegate Work to a Code Agent](19-delegate-work.md) | Back to [User Guide](README.md)
