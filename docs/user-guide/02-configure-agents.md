English | [繁體中文](../zh-TW/user-guide/02-configure-agents.md)

# 02 — Configure Agents

## Goal

Define multiple Agents under `aiChat.agents`. Give each Agent its own system prompt, model, toolsets, and Skills. Use `aiChat.context` to control how much Session history the model reads at once.

**When to use**

- Different use cases need different behavior, such as one read-only catalog Agent and another Agent that writes a plan first.
- You want to replace the default Agent's system prompt or restrict its tools.
- A client that calls `POST /api/ai-chat/sessions` needs to create Sessions for specific Agents by use case.

**When not to use**

- You only want to add the same rule to all Agents: set the global `aiChat.systemPrompt` instead of defining Agents.
- You want users to pick an Agent in the UI: this is not supported yet. The built-in chat page, floating panel, and entity tab never send `agentId` and always use the `default` Agent.
- You want to delegate the full Run to an external platform: set `runtime` instead (see [11 — Connect External AgentRuntimes](11-external-runtimes.md)). An Agent with an external runtime cannot set `toolsets`, `skills`, `model`, or `planning`.

## Prerequisites

- Completed [01 — Install and Connect a Model](01-install-and-connect.md).
- If an Agent uses another model, that model is defined under `aiChat.models` (see Step 8 of guide 01).
- If an Agent restricts toolsets, those toolsets are defined under `aiChat.toolsets` (see [03 — Add Backstage Actions as Toolsets](03-add-backstage-actions.md)).
- If an Agent uses Skills, those Skills are ready (see [05 — Add Skills](05-add-skills.md)).
- For terms, see the [Glossary](../glossary.md): Agent, toolset, system prompt, Skill, Run, Step.

## Steps

1. Choose where to place your system prompt. The model always receives two parts: the built-in backend rules plus your instructions. Your instructions cannot remove the built-in rules. The built-in rules tell the model to answer in the user's language, so you do not need to repeat a language rule.

   - Shared instructions for all Agents: set `aiChat.systemPrompt`.
   - Agent-specific instructions: set `aiChat.agents.<id>.systemPrompt`. That Agent uses only its own instructions and does not add the global `aiChat.systemPrompt`. The two texts are not merged.

2. Define Agents in `app-config.yaml`. `agents.default` replaces the built-in `default` Agent. A second Agent, `triage`, sets its own system prompt, model, and planning rule:

   ```yaml
   aiChat:
     systemPrompt: |
       You help the platform team of Example Corp.
       Name the owner of a service when you answer about it.
     models:
       small:
         baseUrl: https://api.openai.com/v1
         model: gpt-4o-mini
         apiKey: ${AI_CHAT_API_KEY}
     toolsets:
       catalog-read:
         title: Catalog (read only)
         actions:
           - catalog:get-catalog-entity
           - catalog:query-catalog-entities
         default: true
     agents:
       default:
         title: Platform assistant
         toolsets: [catalog-read]
       triage:
         title: Triage
         systemPrompt: Find the cause of an incident. Do not guess.
         model: small
         toolsets: [catalog-read]
         skills: []
         planning: required
   ```

   `default` has no `systemPrompt`, so it uses the global `aiChat.systemPrompt`. `triage` sets its own, so it does not use the global one.

3. Choose the fields for each Agent from the table below:

   | Field           | Default                       | Effect                                                                                                                                                     |
   | --------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `title`         | None                          | Display name of the Agent. No screen or HTTP route shows it yet                                                                                            |
   | `systemPrompt`  | Global `aiChat.systemPrompt`  | Instructions appended after the built-in rules                                                                                                             |
   | `toolsets`      | Unset (all toolsets allowed)  | Sessions of this Agent only offer tools from these toolsets. `[]` gives no tools                                                                           |
   | `skills`        | Unset (all registered Skills) | Skills the model can load with `load_skill`. `[]` disables Skills                                                                                          |
   | `model`         | `default` (`aiChat.llm`)      | Model id: `default`, a key of `aiChat.models`, or a model added by a backend module                                                                        |
   | `allowedModels` | Unset                         | Model ids the user may switch to. When omitted, only `model` is allowed and the model selector stays hidden. Cannot be combined with an external `runtime` |
   | `planning`      | Unset                         | Set to `required` so Step 1 of every Run offers only `update_plan`                                                                                         |

   Agent id rules: start with a letter, use only letters, digits, `-`, and `_`, and keep it at most 64 characters.

   Each id in `allowedModels` must be `default`, a key of `aiChat.models`, or a model client a module registered. With more than one allowed model, the chat page shows a **Model** selector. See [15 — Use the Chat](15-use-chat.md).

4. Add starter cards for the empty chat page, and optional replacements for built-in prompts. Omit `quickPrompts`, or leave it empty, and the empty page shows no cards. A card needs `title`, `description`, and `prompt`. `category` is optional. The configuration reference states the length of each field.

   ```yaml
   aiChat:
     quickPrompts:
       - title: Find an owner
         description: Ask who owns a component
         prompt: Who owns the component I name, and which system is it part of?
         category: Catalog
   ```

   `aiChat.prompts` replaces a built-in prompt when the key is set. An omitted key keeps the built-in text. `summary` is the prompt that summarizes older Steps. `delegationDraft` is the prompt that drafts a delegation plan; the answer must still be one JSON object, and the administrator limits still apply. `summaryNotice`, `referencesNotice`, `pageNotice`, `toolResultNotice`, `contextProvidersNotice`, and `skillToolNotice` replace the built-in warnings that untrusted text is data. Keep that warning in any text you write. The configuration reference states the length of each string.

   `aiChat.title.timeoutSeconds` defaults to 8 for the call that names a Session. `aiChat.title.reasoningEffort` is `low`, `medium`, or `high`, and is sent only when the model has `reasoning: true`.

5. If model inputs grow too large, tune `aiChat.context`:

   ```yaml
   aiChat:
     context:
       tokenBudget: 60000
       keepRecentSteps: 6
   ```

   - `tokenBudget` is the estimated token limit for model input (default 100000). The size is estimated from character count, which underestimates JSON and code. Set it well below your model's context window.
   - `keepRecentSteps` is the number of newest Steps that are never shortened, dropped, or replaced by a summary (default 6).
   - When input exceeds `tokenBudget`, the backend shortens older tool outputs to one line first. If it is still too long, the backend replaces older Steps with a summary. Summarization calls the model but does not count as a Step.
   - Both settings apply to all Agents.

6. Restart the backend. If the configuration is invalid, the backend refuses to start and names the invalid field.

7. Create a Session for the new Agent over HTTP to verify the config:

   ```http
   POST /api/ai-chat/sessions
   Content-Type: application/json

   { "agentId": "triage" }
   ```

   The response is HTTP 201 and includes `"agentId": "triage"`. Call `GET /api/ai-chat/sessions/<session id>/tools` to list the tools offered to the model. For `triage`, the list contains only the two catalog actions plus `update_plan`.

## Result

- Without `aiChat.agents`, only the built-in `default` Agent exists (built-in rules plus `aiChat.systemPrompt`).
- With `aiChat.agents`, the backend creates your configured Agents. Agents other than `default` exist alongside `default`.
- The Agent of a Session is fixed at creation time and cannot change later. Requests without `agentId` use `default`.
- An Agent's `toolsets` caps what the model receives. If a user enables a toolset in the UI that the Agent does not list, the model does not get its tools. The UI toolset list is not filtered by Agent.
- Backend modules can also register Agents and Skills. If both config and a module define the same id, the backend refuses to start.
- The empty chat page shows one card for each `quickPrompts` entry. Selecting a card sends its `prompt`.
- With `allowedModels` listing more than the Agent's own model, the composer shows a model selector. With `reasoning: true` on the selected model, it also shows a reasoning-effort selector.

The keys on this page:

| Key                              | Default                          | Description                                                                    |
| -------------------------------- | -------------------------------- | ------------------------------------------------------------------------------ |
| `agents.<id>.allowedModels`      | Unset (only `model`)             | Model ids the user may switch to in this Agent's Sessions                      |
| `quickPrompts`                   | None                             | Starter cards on the empty chat page. Empty or omitted shows no cards          |
| `prompts.summary`                | Built-in summary prompt          | Prompt used when older Steps are summarized                                    |
| `prompts.delegationDraft`        | Built-in delegation draft prompt | Prompt for the model call that drafts a delegation plan                        |
| `prompts.summaryNotice`          | Built-in notice                  | Notice placed before an injected summary                                       |
| `prompts.referencesNotice`       | Built-in notice                  | Notice placed before references                                                |
| `prompts.pageNotice`             | Built-in notice                  | Notice placed before a page snapshot                                           |
| `prompts.toolResultNotice`       | Built-in notice                  | Notice that tool output is untrusted data                                      |
| `prompts.contextProvidersNotice` | Built-in notice                  | Notice placed before context-provider blocks                                   |
| `prompts.skillToolNotice`        | Built-in notice                  | Notice that `load_skill` does not approve actions                              |
| `title.timeoutSeconds`           | `8`                              | Seconds for the call that names a Session                                      |
| `title.reasoningEffort`          | None                             | Reasoning effort for that call, sent only when the model has `reasoning: true` |

For the full rules, see the [Configuration Reference](../reference/configuration.md#agents-and-skills) and [Model Input and User Input](../reference/configuration.md#model-input-and-user-input).

## Troubleshooting

| Symptom                                                                             | Cause and action                                                                                                                                           |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend fails to start with `aiChat.agents.<id>.toolsets: unknown toolset <id>`     | The toolset id is not in `aiChat.toolsets`. When `aiChat.toolsets` is unset, the only toolset id is `default`                                              |
| Backend fails to start with `aiChat.agents.<id>.skills: unknown skill <id>`         | No Skill with that id exists. Check subdirectory names under `aiChat.skills.directories`                                                                   |
| Backend fails to start with `aiChat.agents.<id>.model: unknown model <id>`          | The model id is neither `default` nor a key in `aiChat.models`                                                                                             |
| Backend fails to start with `aiChat.agents.<id>.<field> is not a field of an agent` | Misspelled field name. Allowed fields are `title`, `systemPrompt`, `toolsets`, `skills`, `model`, `allowedModels`, `planning`, `runtime`, `runtimeOptions` |
| Backend fails to start with `external runtime <name> cannot be combined with ...`   | An external runtime Agent cannot set `toolsets`, `skills`, `model`, `allowedModels`, or `planning`. Remove those fields                                    |
| `POST /api/ai-chat/sessions` returns HTTP 400 with `There is no agent <id>`         | `agentId` does not match any configured or module-registered Agent                                                                                         |
| `aiChat.systemPrompt` is set, but the Agent ignores it                              | The Agent sets its own `systemPrompt`, so the global prompt is not added. Put the instructions in the Agent's `systemPrompt`                               |
| No Agent selector appears on the chat page                                          | Built-in screens do not select Agents or send `agentId`, and always use `default`. Call the HTTP API to use another Agent                                  |
| In a long Session, the model forgets earlier content                                | Input exceeded `context.tokenBudget`, so old Steps were summarized or dropped. Raise `tokenBudget`, staying below the context window                       |

---

Previous: [01 — Install and Connect a Model](01-install-and-connect.md) | Next: [03 — Add Backstage Actions as Toolsets](03-add-backstage-actions.md) | Back to [User Guide](README.md)
