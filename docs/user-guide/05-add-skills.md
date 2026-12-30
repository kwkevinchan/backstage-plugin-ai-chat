English | [繁體中文](../zh-TW/user-guide/05-add-skills.md)

# 05 — Add Skills

## Goal

Write team procedures as `SKILL.md` files in a directory readable by the backend. At first, the model sees only each Skill's name and one-line description. When needed, it calls the built-in `load_skill` tool to read the full body.

**When to use**

- You have a long procedure or standard (for example, checks before restarting a service) that is not needed in every Session.
- You do not want that text to take space in every Step input or require code changes.
- Different Agents need different procedures.

**When not to use**

- Short rules that apply to every reply: put them in the system prompt (see [02 — Configure Agents](02-configure-agents.md)).
- Fetching live data or performing actions: a Skill is plain text and runs nothing. Use a Backstage action ([03](03-add-backstage-actions.md)) or an MCP tool ([04](04-connect-mcp-servers.md)).
- Approving or bypassing approval for tools: not possible. Skill text cannot approve an action or change which tools require approval.

## Prerequisites

- Completed [01 — Install and Connect a Model](01-install-and-connect.md).
- Write access to a directory that the backend can read.
- For terms, see the [Glossary](../glossary.md): Skill, Agent, tool, Step.

## Steps

1. Create a Skills directory. Each Skill is one direct subdirectory containing a `SKILL.md` file:

   ```text
   skills/
     restart-runbook/
       SKILL.md
   ```

2. Write `SKILL.md`. Start with YAML frontmatter, followed by the Markdown body:

   ```markdown
   ---
   name: restart-runbook
   description: Steps to restart a service safely. Use it before you restart anything.
   ---

   # Restart runbook

   1. List the services and check the status.
   2. Restart one service at a time.
   3. List the services again and report the restart count.
   ```

   - `name` must match the subdirectory name. It is the Skill id. An id starts with a letter and uses only letters, digits, `-`, and `_`.
   - `description` is the one-line summary always shown to the model. State clearly when to load this Skill. Whitespace and line breaks collapse to single spaces; maximum length is 1024 characters.
   - The body must not be empty. Maximum file size is 256 KiB.

3. Point `app-config.yaml` to the directory:

   ```yaml
   aiChat:
     skills:
       directories:
         - ./skills
   ```

   - Relative paths resolve from the backend process working directory. Under `yarn start`, the working directory is `packages/backend`, so `./skills` means `packages/backend/skills`. In production, use an absolute path.
   - The backend scans only direct subdirectories. Subdirectories starting with `.`, plain files, and subdirectories without `SKILL.md` are skipped.
   - The backend follows symbolic links, but refuses to start if a subdirectory or `SKILL.md` resolves outside the configured directory.

4. (Optional) Limit which Skills each Agent can load. List Skill ids in `aiChat.agents.<id>.skills`. Omit it to allow all registered Skills; set `[]` to give no Skills:

   ```yaml
   aiChat:
     skills:
       directories:
         - ./skills
     agents:
       default:
         skills: [restart-runbook]
   ```

5. (Optional) Load Skills from the catalog. `skills.catalog.enabled` defaults to `false`. Set it to `true`. On each Run the backend queries the catalog as the signed-in user for entities with `kind: AiResource` and `spec.type: skill`. The Skill id is `metadata.name`. The description is `metadata.description`, then `metadata.title`, then the name. The body defaults to `SKILL.md` at the entity's source location. The annotation `ai-chat.backstage.io/skill-path` can name another relative path, or an `http` or `https` URL under `allowedUrls`. The backend reads the file with the UrlReader and its own integration credentials, so it reads only the repository that the entity file comes from, plus the URLs that `allowedUrls` names.

   ```yaml
   aiChat:
     skills:
       catalog:
         enabled: true
         agents: [sre]
         lifecycle: [production]
         cacheTtlSeconds: 300
   ```

   - `agents`: keep an entity only when `spec.agents` contains one of these values. Omit it and entities are not filtered by agent.
   - `lifecycle`: keep an entity only when `spec.lifecycle` is one of these values. Omit it and entities are not filtered by lifecycle.
   - `allowedUrls`: URL prefixes, for example `https://github.com/acme/skills/`, that skill files may be read from. Add one for an absolute `skill-path`, for a source location in another repository, and for a location whose URL is not of GitHub, GitLab, Gitea, Bitbucket or Azure DevOps form.
   - `cacheTtlSeconds`: how many seconds a fetched body stays in memory. The default is `300`. `0` turns the cache off. The allowed range is in the configuration reference.
   - `spec.tools`: optional list of tool ID patterns (up to 50 patterns, same glob syntax as `toolsets.actions`) bound to the Skill. Because catalog Skills load `SKILL.md` lazily, declare `spec.tools` on the `AiResource` entity rather than only in `SKILL.md` frontmatter so the available-skills summary and tool directory can show the binding before `load_skill` runs. Directory Skills declare `tools:` directly in `SKILL.md` frontmatter; module Skills pass `tools` to `addSkill()`. See [20 — Manage Many Tools and Bind Tools to Skills](20-manage-many-tools.md).

   A directory Skill or a Skill registered by a backend module with the same id is the one the model can load, and the catalog copy is skipped. A catalog Skill with an invalid id or no readable URL is skipped and logged. When two catalog entities have the same id, both are skipped and logged. A failed catalog query logs `Failed to query catalog for AiResource skills`, and that Run has no catalog Skills. While the catalog is enabled, an Agent's `skills` list is not checked against known ids at startup, because catalog Skills are resolved on each Run. An id that no source provides is simply absent from the Session.

6. Restart the backend. At startup, the backend reads `name`, `description`, and optional `tools` from every `SKILL.md`. The logs print a summary line whose skill count includes Skills registered by backend modules:

   ```text
   AI chat extensions: 1 agent(s), 0 runtime(s), 0 hook(s), 2 skill(s), 1 model client(s), 1 context provider(s)
   ```

7. Start a Session and check that the model can load Skills. `GET /api/ai-chat/sessions/<session id>/tools` includes `load_skill`. If the Agent has no Skills (`skills: []`), `load_skill` is absent.

8. Ask the model to perform a task covered by the Skill. The model calls `load_skill` with input `{ "id": "restart-runbook" }`. The tool result is `{ id, description, content }` (plus `activatedTools` when the Skill binds on-demand tools, or `overflowTools` if the matched tools exceed `maxLoadedTools`), where `content` is the body of `SKILL.md`. A catalog Skill uses the same tool.

## Result

- After the system prompt, the model input includes an "available Skills" section listing each Skill id and description, with instructions to load the full text via `load_skill`. For Agents with `planning: required`, Step 1 omits this section. The full body enters model input only after `load_skill` runs.
- `load_skill` is read-only and runs without approval by default.
- Loading a Skill is a tool call. The model uses its content on the next call, so each loaded Skill consumes one Step. Default `maxSteps` is 10.
- The backend reads the file again on each load. Editing the body takes effect on the next load without restarting the backend. Changing `name` or `description` requires a restart.
- If the output exceeds `aiChat.maxToolOutputChars` (default 20000 characters), the backend truncates it and appends `[Skill cut: N of M characters left out.]`. The cap covers the whole output, including `id` and `description`. Rules in `aiChat.toolOutput` do not apply to `load_skill`.
- The model follows Skill content as administrator-written procedures. A Skill cannot approve actions or change which tools need approval.
- Duplicate ids among directory Skills and Skills registered by backend modules stop the backend at startup. A catalog Skill with the same id as one of those is skipped, and the directory or module Skill is the one the model can load.

Keys used in this guide:

| Key                              | Default                       | Description                                                                    |
| -------------------------------- | ----------------------------- | ------------------------------------------------------------------------------ |
| `skills.directories`             | Empty                         | Skill directories; each direct subdirectory defines one Skill                  |
| `agents.<id>.skills`             | Unset (all registered Skills) | Skill ids the Agent can load; `[]` disables Skills                             |
| `maxToolOutputChars`             | 20000                         | Character limit on `load_skill` output                                         |
| `skills.catalog.enabled`         | `false`                       | Query the catalog for `AiResource` Skills on each Run                          |
| `skills.catalog.agents`          | Unset                         | Keep entities whose `spec.agents` contains one of these values                 |
| `skills.catalog.lifecycle`       | Unset                         | Keep entities whose `spec.lifecycle` is one of these values                    |
| `skills.catalog.allowedUrls`     | Unset                         | URL prefixes that skill files may be read from besides the entity's repository |
| `skills.catalog.cacheTtlSeconds` | `300`                         | Seconds to keep a fetched `SKILL.md`. `0` turns the cache off                  |

For all keys, see the [Configuration Reference](../reference/configuration.md#agents-and-skills).

## Troubleshooting

| Symptom                                                                                                             | Cause and action                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend fails to start with `aiChat.skills.directories entry './skills' cannot be read`                             | The directory does not exist or the relative path resolved elsewhere. Use an absolute path                                                                                                                                          |
| Backend fails to start with `<dir>/SKILL.md: frontmatter name '<name>' must match directory name '<dir>'`           | `name` differs from the subdirectory name. Make them match                                                                                                                                                                          |
| Backend fails to start with `SKILL.md must start with YAML frontmatter (---)`                                       | Line 1 is not `---`. Remove any leading blank lines or text                                                                                                                                                                         |
| Backend fails to start with `SKILL.md frontmatter requires name`, `must not be empty`, or `at most 1024 characters` | Frontmatter misses `name`, `description` is empty, or `description` is too long. Fix or shorten it                                                                                                                                  |
| Backend fails to start with `SKILL.md body must not be empty`                                                       | There is no body after the frontmatter                                                                                                                                                                                              |
| Backend fails to start with `skill <id> is already defined`                                                         | Two Skills share an id. Rename one Skill's `name` and directory                                                                                                                                                                     |
| Backend fails to start with `aiChat.agents.<id>.skills: unknown skill <id>`                                         | The Agent lists a Skill that does not exist. Check spelling and the directory. When `skills.catalog.enabled` is `true`, this startup check is skipped, and an id that no source provides is simply absent from the Session          |
| Added a Skill directory, but the model does not have `load_skill`                                                   | The backend scans directories only at startup; restart it. Also check that `agents.<id>.skills` is not `[]`                                                                                                                         |
| A catalog Skill does not appear                                                                                     | `skills.catalog.enabled` is not `true`, the user cannot read the entity, `agents` or `lifecycle` filtered it out, the id is invalid, or it has no readable URL. A failed query logs `Failed to query catalog for AiResource skills` |
| The model never loads the Skill                                                                                     | The model decides from `description`. Rewrite `description` to state clearly when to use it                                                                                                                                         |
| Logs show `Failed to load skill <id>`, and the model gets `Could not load skill <id>.`                              | The file was unreadable, exceeded the size limit, or pointed outside the directory at load time. Check it                                                                                                                           |

---

Previous: [04 — Connect MCP Servers](04-connect-mcp-servers.md) | Next: [06 — Set the Tool Policy, Approvals, and the Write Limit](06-tool-policy-and-approvals.md) | Back to [User Guide](README.md)
