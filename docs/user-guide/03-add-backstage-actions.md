English | [繁體中文](../zh-TW/user-guide/03-add-backstage-actions.md)

# 03 — Add Backstage Actions as Toolsets

## Goal

Control which Backstage actions the model can call. Group actions into toolsets with `aiChat.toolsets`, and use `default` to choose which groups start enabled in a new Session.

**When to use**

- You want the model to query the catalog or call actions from other plugins, while exposing only a chosen subset.
- You want to separate read-only actions from write actions so users decide when to turn on write actions.
- You want to mark actions that send data outside the organization (`egress`).

**When not to use**

- You want all actions available: leave `aiChat.toolsets` unset. One toolset named `default` includes all actions and starts on in every Session.
- You want to change whether a tool asks for approval: use the tool policy `aiChat.policy`, not toolsets. Toolsets only control what the model can see.
- You want to restrict which users can use a toolset: use the `ai-chat.toolset.use` permission (see [Permissions Reference](../reference/permissions.md)).
- You want to connect an external MCP server: see [04 — Connect MCP Servers](04-connect-mcp-servers.md). MCP tools use the same toolset grouping rules.

## Prerequisites

- Completed [01 — Install and Connect a Model](01-install-and-connect.md).
- The plugins that provide actions are installed in the backend and register their actions with the Backstage actions registry.
- For terms, see the [Glossary](../glossary.md): tool, toolset, Backstage action, egress, read-only, approval.

## Steps

1. Find the action ids you want to expose. An action id has the form `<plugin id>:<action name>`. The catalog plugin provides these actions:

   | Action id                               | Read-only |
   | --------------------------------------- | --------- |
   | `catalog:get-catalog-model-description` | Yes       |
   | `catalog:get-catalog-entity`            | Yes       |
   | `catalog:validate-entity`               | Yes       |
   | `catalog:query-catalog-entities`        | Yes       |
   | `catalog:register-entity`               | No        |
   | `catalog:unregister-entity`             | No        |
   | `catalog:refresh-catalog-entity`        | No        |

   You can see action ids from other plugins on tool call cards in a Session (for example `dev-actions:restart-service`). You can also call `GET /api/ai-chat/sessions/<session id>/tools` to list every tool offered to the model in that Session.

   An action is read-only only when it marks itself `readOnly: true`. Unmarked actions are treated as write actions.

2. Tell the Backstage actions service to list actions from those plugins. Add their plugin ids under `backend.actions.pluginSources` in `app-config.yaml`:

   ```yaml
   backend:
     actions:
       pluginSources:
         - catalog
         - dev-actions
   ```

   This is a Backstage setting, not part of `aiChat`. Plugins omitted here never appear in AI Chat.

3. Define toolsets under `aiChat.toolsets`. Each key is a toolset id:

   ```yaml
   aiChat:
     toolsets:
       catalog-read:
         title: Catalog (read only)
         actions:
           - catalog:get-*
           - catalog:query-catalog-entities
           - catalog:validate-entity
         default: true
       catalog-write:
         title: Catalog (changes)
         actions: ['catalog:*']
         exclude:
           - catalog:get-*
           - catalog:query-*
           - catalog:validate-entity
       example-services:
         title: Example services
         actions: ['dev-actions:*']
         exclude: ['dev-actions:remove-service']
   ```

   - `actions` is a required, non-empty list of action id patterns. `*` matches any characters, including `:`. Only `*` is supported, not regular expressions.
   - `exclude` lists patterns to omit from the toolset. If an action matches both `actions` and `exclude`, it is excluded.
   - A toolset id starts with a letter and uses only letters, digits, `-`, and `_`.
   - One action can belong to multiple toolsets.

4. Choose which toolsets start enabled. Toolsets with `default: true` start on in every new Session. `default` defaults to `false`. If no toolset has `default: true`, new Sessions start with no tools until the user turns one on in the UI.

5. If a toolset's actions send data outside the organization, add `egress: true`:

   ```yaml
   aiChat:
     toolsets:
       external-notify:
         title: Notifications to outside
         actions: ['notifications:*']
         egress: true
   ```

   Actions in an `egress: true` toolset always require approval, even when read-only. If any toolset containing the action sets `egress: true`, that action requires approval even when that toolset is turned off.

6. (Optional) Build one toolset per plugin instead of listing each plugin. `autoToolsetsByPlugin` defaults to `false`. Set it to `true`. Each plugin id in `backend.actions.pluginSources` that is a valid toolset id and is not listed in `autoToolsetsExclude` becomes a toolset: the id and the title are the plugin id, `actions` is `['<plugin id>:*']`, `default` is `true`, and `egress` is `false`.

   ```yaml
   aiChat:
     autoToolsetsByPlugin: true
     autoToolsetsExclude: ['auth', 'scaffolder']
   ```

   `autoToolsetsExclude` defaults to an empty list. A plugin id that is not a valid toolset id is skipped, and the log says `aiChat.autoToolsetsByPlugin: skipping ...`. An entry in `aiChat.toolsets` with the same id overrides only the fields you set, and it may omit `actions`. Other ids, such as MCP toolsets, are appended.

7. Restart the backend. The backend logs the configured toolsets:

   ```text
   AI chat toolsets: catalog-read, catalog-write, example-services
   ```

8. Verify on the chat page. Above the message box, select **Toolsets (n of m on)** to open the check boxes. Users can switch toolsets on or off in their own Sessions, within the toolsets you defined.

   You can also verify over HTTP. `GET /api/ai-chat/toolsets` lists the toolsets the user can use, with `id`, `title`, `default`, and `egress`.

## Result

- The model receives only tools from enabled toolsets. Actions outside enabled toolsets are invisible and cannot be called.
- When neither `aiChat.toolsets` nor `aiChat.autoToolsetsByPlugin` is set, one toolset named `default` with `actions: ['*']` is on in every Session. Set either one and that toolset is not created. To keep every action available, define a toolset with `actions: ['*']`.
- Read-only actions outside `egress` toolsets run immediately. All other actions pause the Run in `waiting_approval` until the user selects **Allow** or **Deny**.
- Tool policy (`aiChat.policy`) can make a read-only action ask every time (`ask`) or forbid it (`deny`). Denied tools are not offered to the model. Keys in `policy` must be complete action ids without `*`.
- Actions whose `schema.secrets` is non-empty (requiring secret input) are never offered in AI Chat.
- If an Agent sets `toolsets` (see [02 — Configure Agents](02-configure-agents.md)), the model receives only toolsets listed by that Agent. Enabling unlisted toolsets in the UI has no effect.
- Users need the `ai-chat.toolset.use` permission to use a toolset. When the Backstage permission framework is off, all users can use all toolsets.
- To let the model search TechDocs, add `search` to `backend.actions.pluginSources` (with the Backstage search backend installed) and include the read-only `search:query` action in a toolset.
- By default, actions are placed in the on-demand tool directory and loaded natively when the model calls `load_tools` or a Skill with `tools`. To keep high-frequency actions always loaded or disable on-demand loading, see [20 — Manage Many Tools and Bind Tools to Skills](20-manage-many-tools.md).

Tool input schemas with reference cycles, such as the query actions of the catalog and search plugins, are rewritten before they are sent to the model: no `$ref` is left, and nested positions are described with a short "Nested value ..." text. Schemas without cycles are sent unchanged. Arguments are still checked against the original schema of the action.

Keys used in this guide:

| Key                     | Default         | Description                                                        |
| ----------------------- | --------------- | ------------------------------------------------------------------ |
| `toolsets.<id>.actions` | None (required) | Action id patterns; `*` matches any characters                     |
| `toolsets.<id>.exclude` | Empty           | Patterns excluded from this toolset                                |
| `toolsets.<id>.title`   | None            | Display name in the UI; defaults to the id when unset              |
| `toolsets.<id>.default` | `false`         | Whether new Sessions enable this toolset by default                |
| `toolsets.<id>.egress`  | `false`         | Set `true` when tools send data outside the org; always asks       |
| `autoToolsetsByPlugin`  | `false`         | Build one toolset per plugin id in `backend.actions.pluginSources` |
| `autoToolsetsExclude`   | `[]`            | Plugin ids to skip when `autoToolsetsByPlugin` is `true`           |

For all keys, see the [Configuration Reference](../reference/configuration.md#toolsets-and-tool-policy).

## Troubleshooting

| Symptom                                                                                 | Cause and action                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The model cannot see an action                                                          | Check in order: the plugin is in `backend.actions.pluginSources`; the action matches a toolset's `actions` and not `exclude`; the Session enabled that toolset; the Agent's `toolsets` allows it; the user has `ai-chat.toolset.use` |
| Backend fails to start with `aiChat.toolsets.<id>.actions must not be empty`            | `actions` is empty. List at least one pattern                                                                                                                                                                                        |
| Backend fails to start with `aiChat.toolsets.<id>: the id must start with a letter ...` | Invalid toolset id format. Start with a letter and use only letters, digits, `-`, and `_`                                                                                                                                            |
| New Sessions start with no tools                                                        | No toolset has `default: true`, or `autoToolsetsByPlugin` is `true` and every plugin id was excluded or skipped. Set `default: true`, or remove ids from `autoToolsetsExclude`                                                       |
| A plugin never becomes a toolset                                                        | `autoToolsetsByPlugin` is not `true`, the plugin id is in `autoToolsetsExclude`, or the id is not a valid toolset id. An invalid id is logged as `aiChat.autoToolsetsByPlugin: skipping ...`                                         |
| A read-only action still asks for approval                                              | The action is in an `egress` toolset or is not marked `readOnly: true`. Check `egress` and the action registration code                                                                                                              |
| `GET /api/ai-chat/toolsets` omits a toolset                                             | The user lacks `ai-chat.toolset.use` for that toolset. See [Permissions Reference](../reference/permissions.md)                                                                                                                      |
| Actions disappeared after adding `aiChat.toolsets` or `autoToolsetsByPlugin`            | The implicit `default` toolset no longer exists. Add those actions to a toolset you define                                                                                                                                           |

---

Previous: [02 — Configure Agents](02-configure-agents.md) | Next: [04 — Connect MCP Servers](04-connect-mcp-servers.md) | Back to [User Guide](README.md)
