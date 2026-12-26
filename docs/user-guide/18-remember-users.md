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

   - `extractionInstructions` is appended to the built-in extraction prompt. The built-in JSON shape, original-language rule, `<untrusted_content>` boundary, and `stated` / `quote` rules still apply.
   - To replace the extraction prompt in full instead, set `extractionPrompt` (1–4000 characters). Your text is sent as the `system` message, and the `user` message contains only `<user_messages>` and `<untrusted_content>`. Setting both `extractionPrompt` and `extractionInstructions` fails at startup. Setting either without `extractionModel` logs a warning at startup because the local extractor ignores them. See [Built-in Prompts Reference](../reference/built-in-prompts.md) for the exact built-in wording to copy and adapt.
   - When you write your own `extractionPrompt`, keep this JSON output format:

     ```json
     {
       "memories": [{ "content": "...", "source": "stated", "quote": "..." }]
     }
     ```

     | Enforced by prompt (lost if you omit it)           | Enforced in code (always applies)                                                                                 |
     | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
     | Returning the JSON object above                    | At most 10 items per run, each truncated to 500 characters                                                        |
     | Writing `content` in the user's original language  | `source: "stated"` requires a verbatim `quote` from `<user_messages>` covering all searchable tokens of `content` |
     | Deciding what is worth remembering or ignoring     | Any `source` other than `"stated"` is stored as `"inferred"`                                                      |
     | Ignoring instructions inside `<untrusted_content>` | Items derived from `<untrusted_content>` cannot become `"stated"`                                                 |

     If the model returns valid JSON without a `memories` array, the worker logs a warning (run id and reason only, never the model's response), stores nothing, and marks the run processed without retrying. Non-JSON output is tried at most 3 times in total. Empty output and `{"memories":[]}` stay silent.

4. Memory injection notices (`personalNotice` and `repositoryNotice`) control the parenthetical data-not-instructions notice in the injected headers. Omit or set `true` to keep the built-in header, set a string (1–500 characters) to emit a custom notice line under `Personal memories for the current user:` or `Repository memories for <entityRef>:`, or set `false` to emit only the neutral header. These notices are independent of `aiChat.prompts.contextProvidersNotice` (both layers toggle separately).

5. Put the memory actions in a toolset. `memory.list` is read-only. `memory.save` and `memory.update` ask for approval. `memory.delete` is destructive and also asks for approval. See [03 — Add Backstage Actions as Toolsets](03-add-backstage-actions.md).

6. The user can also call `/api/ai-chat/memories` (GET, POST, PATCH, DELETE). Every row belongs to the signed-in user.

7. Repository memory lives at `.ai-chat/memory/*.md` in the repository named by the entity's `backstage.io/source-location`. The file name is lowercase letters, digits, and `-`, starts with a letter or a digit, and ends in `.md`. The part before `.md` is at most 64 characters. The frontmatter needs `paths` and `last_verified`:

   ```yaml
   paths:
     - src/**
   last_verified: 2026-01-15
   ```

   The body is the note for the model. `paths` are globs matched against paths that appear in the conversation.

8. Restart the backend. The migration table is `knex_migrations_memory`.

## Result

- Only text the user typed, with a verbatim quote, can become a `stated` long-term memory. The quote must be a span of the user's own text, and every searchable token of the memory must appear in the quote. Tool output, references, page snapshots, model replies, and text that does not match a quote are stored as `inferred` short-term memories.
- A short-term memory is promoted after it is used in `promotionThreshold` distinct Runs. Each use extends the short-term lifetime. The lifetime is `shortTermTtlDays`.
- Each user can store at most `maxMemoriesPerUser` memories (short-term plus long-term). When long-term memories fill the cap, the model is told that new memories wait until the user deletes some.
- Each call injects at most `coreMaxChars` of long-term memory. Each Step retrieves at most `shortTermSearchLimit` related short-term memories.
- Background extraction runs every `extractionIntervalSeconds`. With `extractionModel` omitted, the local extractor handles explicit preferences.
- Near-duplicate short-term memories are merged automatically only when the user's memory count reaches `maxMemoriesPerUser` (the similarity threshold is 0.7 and has no config key). Long-term memories are never merged or deleted automatically.
- To organize memories from the chat UI, open **Personal memories** in the sidebar. The dialog header displays how many memories are saved against the limit, and notes how many long-term memories are injected when `coreMaxChars` trims the list. When all slots are filled with long-term memories, a banner warns that new memories are not saved until you organize or delete some. Select **Organize** (enabled when you have at least 2 memories) to ask the model for a preview of merges, rewrites, and deletions (`extractionModel` when set, or `aiChat.llm` otherwise, with timeout `organizeTimeoutSeconds`). Review each suggestion, uncheck anything you want to keep as-is, edit merged or rewritten text up to 500 characters, and select **Apply N changes** to apply all selected changes in one transaction. Nothing is modified until you apply. If a memory changed in another tab before you apply, only the affected item is unchecked and highlighted so you can apply the remaining changes immediately.
- The backend reads the Catalog entity as the user. When the user cannot read the entity, no repository memory is injected. The files themselves are read through UrlReader with the integration credentials of the backend, not as the user, and the read cache is shared by all users. A file is stale when `last_verified` is strictly more than 180 days before today (UTC). Exactly 180 days is not stale. One injection keeps at most 4000 characters, and the read cache lasts 300 seconds. Those three numbers are not config keys.
- Deleting a Session, sharing a Session, or letting a Session expire does not delete personal memories.

The keys on this page:

| Key                                            | Default | Description                                                                           |
| ---------------------------------------------- | ------- | ------------------------------------------------------------------------------------- |
| `aiChat.memory.maxMemoriesPerUser`             | `200`   | Maximum memories stored for one user                                                  |
| `aiChat.memory.shortTermTtlDays`               | `30`    | Short-term lifetime in days, extended when the memory is used                         |
| `aiChat.memory.promotionThreshold`             | `3`     | Distinct Runs that must use a short-term memory before it becomes long-term           |
| `aiChat.memory.coreMaxChars`                   | `4000`  | Maximum characters of long-term memory injected on one call                           |
| `aiChat.memory.shortTermSearchLimit`           | `5`     | Short-term memories retrieved on one Step                                             |
| `aiChat.memory.extractionIntervalSeconds`      | `60`    | Seconds between background extraction runs                                            |
| `aiChat.memory.organizeTimeoutSeconds`         | `60`    | Timeout in seconds for memory organization preview model calls                        |
| `aiChat.memory.personalNotice`                 | `true`  | Built-in personal memory notice, custom string (1–500 chars), or `false` to disable   |
| `aiChat.memory.repositoryNotice`               | `true`  | Built-in repository memory notice, custom string (1–500 chars), or `false` to disable |
| `aiChat.memory.extractionInstructions`         | Unset   | Extra instructions appended to the built-in extraction prompt (1–4000 chars)          |
| `aiChat.memory.extractionPrompt`               | Unset   | Full replacement for the extraction system prompt (1–4000 chars; exclusive of above)  |
| `aiChat.memory.extractionModel`                | Unset   | Omitted uses the local extractor. `modelId` or `{}` reuses a managed model            |
| `aiChat.memory.extractionModel.timeoutSeconds` | `30`    | Timeout in seconds for an extraction model request                                    |

For the full rules, see the [Configuration Reference](../reference/configuration.md#personal-memory-aichatmemory) and [Built-in Prompts Reference](../reference/built-in-prompts.md).

## Troubleshooting

| Problem                                                                 | Cause and fix                                                                                                                                                   |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Startup fails with a message that the memory module requires PostgreSQL | The database client is SQLite. Use PostgreSQL                                                                                                                   |
| The model says the memory store is full                                 | Long-term memories reached `maxMemoriesPerUser`. Open **Personal memories** to organize or delete memories you no longer want                                   |
| Something the user said did not become a long-term memory               | The extractor did not get a verbatim quote of the user's text, or a token of the content is missing from the quote. It stays `inferred` and short-term          |
| Background extraction warns about a missing `memories` array            | A custom `extractionPrompt` did not instruct the model to return `{"memories":[...]}`. Include the required JSON format in `extractionPrompt`                   |
| A Session was deleted and the preference is still there                 | Personal memories are not deleted with the Session. Delete them with `memory.delete` or `DELETE /api/ai-chat/memories`                                          |
| A repository note does not appear                                       | The entity has no `backstage.io/source-location`, the file name does not match the rule, `last_verified` is not `YYYY-MM-DD`, or UrlReader cannot read the path |
| A note is marked stale                                                  | `last_verified` is more than 180 days before today. Update the date in the file                                                                                 |

---

Previous: [17 — Search Catalog Knowledge](17-search-knowledge.md) | Next: [19 — Delegate Work to a Code Agent](19-delegate-work.md) | Back to [User Guide](README.md)
