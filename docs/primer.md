# AI Chat Primer

English | [繁體中文](zh-TW/primer.md)

Follow the [glossary](glossary.md) for every term.

This page answers one question: which concepts must a first-time user of this plugin know? One example runs through the whole page. It introduces Agent, model, toolset, Backstage action, MCP server, Skill, tool policy, approval, permission, Session, Run, Step, queue, share, fork, long task and AgentRuntime in that order. For each concept, the page tells three things: what it is, why it exists, and where you configure it.

- [What problem the plugin solves](#what-problem-the-plugin-solves)
- [Who talks to whom](#who-talks-to-whom)
- [Example: ask for a service status, then restart it](#example-ask-for-a-service-status-then-restart-it)
- [Configuration: Agent, model, tools](#configuration-agent-model-tools)
- [Control: tool policy, approval, permission](#control-tool-policy-approval-permission)
- [Session, Run, Step](#session-run-step)
- [What you can do while a Run is active](#what-you-can-do-while-a-run-is-active)
- [Share and fork](#share-and-fork)
- [Long tasks and external AgentRuntimes](#long-tasks-and-external-agentruntimes)
- [Further reading](#further-reading)

The next page, [How one message runs](how-it-works.md), uses the same example. It names the code that does each step. The [concepts map](concepts-to-plugin.md) maps each concept to its config keys, routes, permissions and frontend components.

## What problem the plugin solves

A Backstage plugin can register its features as actions, for example "list services" or "restart a service". This plugin lets users chat with an LLM, and the LLM calls these actions for the user.

If you give actions to an LLM directly, you have three problems:

- **The model can do the wrong thing.** The model can call an action that changes something, without the consent of the user. The plugin has a rule: a tool that is not read-only always asks the user first.
- **Permissions must apply to the user.** The plugin calls each action with the identity of the user who sent the message. The model cannot do for the user what the user cannot do.
- **Work can stop in the middle.** Model calls and tool calls can be slow. The browser can lose its connection, and the backend can be redeployed. The plugin writes each step to the database. After a disconnect, the page connects again. If a backend stops, the same write does not run two times.

The plugin does not tell you how to write your actions, and it does not supply an LLM. It connects to any OpenAI-compatible Chat Completions server. Backend modules register other providers.

## Who talks to whom

- **Browser**: The components of the frontend plugin (`AiChatPage`, `EntityAiChatContent`, `AiChatPanel`) call the HTTP routes of the backend. The route prefix is `/api/ai-chat`. The backend sends the reply back in parts over SSE.
- **AI Chat backend**: It checks who the user is and what the user can do. It stores Sessions in the Backstage database and runs the Agent loop.
- **Model server**: The backend sends the Session and the available tools. The model replies with text, or asks for tool calls.
- **Tools**: The actions of other plugins in the Backstage actions registry, and the tools of MCP servers. The backend calls them with the identity of the user.

The browser does not connect to the model, and it does not call actions. The model API key and the MCP server credentials stay in the backend only.

## Example: ask for a service status, then restart it

The example on this page uses two actions of the development backend in this repository (`packages/backend/src/devActions.ts#devActionsPlugin`):

| Action                        | Read-only | What it does                             |
| ----------------------------- | --------- | ---------------------------------------- |
| `dev-actions:list-services`   | Yes       | Lists the demo services and their status |
| `dev-actions:restart-service` | No        | Restarts one demo service                |

The user does two things:

1. The user asks "What is the status of the payments service?" The model calls `dev-actions:list-services`, reads the result, and then answers.
2. The user says "Please restart payments." The model asks to call `dev-actions:restart-service`. This action is not read-only, so the page asks the user first. The action runs only after the user selects allow. Then the model reports the result.

In your environment, replace these two actions with actions that your own plugins supply.

## Configuration: Agent, model, tools

This is the minimum configuration for the example. The sections after it explain each part.

```yaml
aiChat:
  llm:
    baseUrl: https://llm.example.com/v1
    apiKey: ${LLM_API_KEY}
    model: my-model
  toolsets:
    ops:
      title: Operations
      actions:
        - dev-actions:*
      default: true
  policy:
    dev-actions:remove-service: deny
  agents:
    ops:
      title: Ops assistant
      systemPrompt: Answer questions about services. Ask before you change one.
      toolsets:
        - ops
```

### Model

- **What it is.** The LLM server that answers messages. `aiChat.llm` is the model with the id `default`. `aiChat.models` adds more models, each with its own id.
- **Why it exists.** Different Agents can need different models. For example, a low-cost model can answer simple questions.
- **Where to configure it.** `aiChat.llm` and `aiChat.models.<id>`. `provider` supports built-in `openai-compatible` (default), `openai`, `anthropic`, `azure`, and `google`; `baseUrl` is required for `openai-compatible` and `azure`. A backend module can register other provider names with `addModelProvider`. `timeoutSeconds` defaults to 120 seconds. `images` defaults to false.
- [`config.d.ts`](../plugins/ai-chat-backend/config.d.ts) has the format and the description of each key.

### Agent

- **What it is.** A set of settings: the system prompt, the model, the toolsets that it can use, and the Skills that it can load. The user selects an Agent when the user creates a Session. The Session then always uses this Agent.
- **Why it exists.** An "ops assistant" and a "docs assistant" need different instructions and different tools.
- **Where to configure it.** `aiChat.agents.<id>`. If `aiChat.agents` is not set, there is only one Agent, with the id `default`. If you set `aiChat.agents.default`, it replaces the built-in one.
- **System prompt.** When `systemPrompt` is omitted (or whitespace-only), the Agent uses the built-in rules (see [Built-in Prompts Reference](reference/built-in-prompts.md)). Setting the Agent's `systemPrompt` — or `aiChat.systemPrompt` when the Agent omits it — replaces the built-in rules in full. The two texts are not joined. Security notices (`aiChat.prompts.*`) are controlled separately and stay enabled by default.
- **Other fields.** `model` names the model id and defaults to `default`. `toolsets` limits the toolsets that this Agent can use. If you leave it out, the Agent can use all of them. `[]` means no tools. `planning: required` makes the first Step of each Run write only a plan.
- An incorrect value stops the backend at startup. Examples are a toolset, a Skill or a model that does not exist.

### Toolset and Backstage action

- **What it is.** A Backstage action is an action that another plugin registers in the actions registry. A toolset is a group of action id patterns that the administrator defines. `*` matches any characters, `:` included.
- **Why it exists.** The actions registry can have hundreds of actions. The administrator uses toolsets to decide which actions the model can get. Then each user turns toolsets on or off in their own Session.
- **Where to configure it.** `aiChat.toolsets.<id>`. `actions` is required. `exclude` removes patterns. `default: true` turns the toolset on in new Sessions. `egress: true` means that the tools in this toolset send data out of the organization.
- The model does not get an action that is in no toolset.
- If `aiChat.toolsets` is not set, there is one toolset with the id `default`. It has all actions and is on in every Session.
- The model does not get an action that needs secrets.
- **Read-only.** An action is read-only only if it sets `readOnly: true` itself. If it does not set it, or sets another value, it is not read-only. In the example, `dev-actions:list-services` sets it, and `dev-actions:restart-service` sets false.

### MCP server

- **What it is.** An external Model Context Protocol server. The model gets its tools together with the actions. A tool id is `<prefix>:<remote name>`, and `prefix` defaults to the server id.
- **Why it exists.** Some tools are not in Backstage, for example a ready-made Kubernetes MCP server.
- **Where to configure it.** `aiChat.mcpServers.<id>`. A remote server uses `url` (Streamable HTTP; if the server refuses it, the plugin tries SSE). For development, `command` can start a stdio program. `timeoutSeconds` defaults to 30 seconds.
- An MCP tool must also be in a toolset before the model gets it. Write a pattern such as `<prefix>:*` in the `actions` of the toolset.
- **Read-only.** Only an MCP tool whose name matches `readOnlyTools` is read-only. A read-only hint from the MCP server does not count.
- If one MCP server disconnects or is slow, the other tools are not blocked.
- `aiChat.mcp.boundarySecret` is the secret for the boundary markers around MCP tool output. `aiChat.mcp` has no other keys.

```yaml
aiChat:
  mcpServers:
    k8s:
      url: https://mcp.example.com/mcp
      readOnlyTools:
        - get_*
  toolsets:
    cluster:
      actions:
        - k8s:*
```

### Skill

- **What it is.** One `SKILL.md` instruction, for example "what to check before you restart a service". At first, the model sees only the name and the description of each Skill. When the model needs a Skill, it calls the built-in tool `load_skill` to read the full text.
- **Why it exists.** If all instructions are in the system prompt, they use up the model input. With Skills, the model reads an instruction only when it needs it.
- **Where to configure it.** `aiChat.skills.directories` lists directories. Each subdirectory has one `SKILL.md`. The file starts with YAML frontmatter that has `name` and `description`. `name` must be the same as the subdirectory name. A backend module can also register a Skill with `addSkill`.
- The `skills` of an Agent decides which Skills it can load. If you leave it out, the Agent can load all of them. `[]` means none.
- `aiChat.maxToolOutputChars` limits the full text that `load_skill` reads, as it limits action output.

```text
skills/
  restart-checklist/
    SKILL.md
```

```markdown
---
name: restart-checklist
description: Checks to do before a service is restarted.
---

Before you restart a service, list the services and tell the user its status.
```

## Control: tool policy, approval, permission

Each of the three mechanisms controls one thing. One does not replace another:

| Mechanism   | The question that it answers                                                                     | Who decides                                           |
| ----------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| Tool policy | Does this tool call run, ask first, or not run?                                                  | The administrator, in `aiChat.policy`                 |
| Approval    | Does the user agree to this one call?                                                            | The owner of the Session, on the page                 |
| Permission  | Which toolsets can this user use, which Sessions can the user read, and can the user stop a Run? | The administrator, in the Backstage permission policy |

### Tool policy

- **What it is.** A value of `allow`, `ask` or `deny` for a tool id.
- **Rules.** The plugin decides in this order:
  1. If the setting is `deny`, the model does not get the tool, and the tool does not run.
  2. If the tool is not read-only, or is in an `egress` toolset, the result is always `ask`, also when the setting is `allow`. In this case, the backend logs a warning.
  3. For all other tools, `ask` asks the user. If there is no setting, or the setting is `allow`, the tool runs.
- **Where to configure it.** `aiChat.policy`. A key is a complete tool id. For an MCP tool, write `prefix:toolName`. A key with `*` stops the backend at startup.
- In the example, `dev-actions:remove-service: deny` hides this action from the model. You do not write `dev-actions:restart-service`. It is not read-only, so it always asks.
- The backend decides the tool policy again before it runs a tool. The call does not run in two cases: the tool changed to `deny` during the wait, or the tool changed to need approval and nobody approved this call.

### Approval

- **What it is.** When the model asks to call a tool that needs approval, the Run stops. The page shows the call and its input. The user selects allow or deny.
- **Why it exists.** The user must confirm each action that changes something.
- **Rules.**
  - Only the owner of the Session can decide.
  - The Run continues only after all calls in a Step that need approval have a decision. Until then, no tool of this Step runs.
  - A denied call gets a "denied" result. The model reads it in the next Step.
  - Each decision goes to the audit log (`tool-call-approve` or `tool-call-deny`).
- **Write limit.** `aiChat.writesPerMinute` limits how many actions that are not read-only each user can run per minute. The range is 1 to 10000. By default, there is no limit. If a user goes over the limit, an approved call also does not run, and the Run continues.

### Permission

The plugin has three Backstage permissions:

| Permission             | Resource   | What it controls                                    |
| ---------------------- | ---------- | --------------------------------------------------- |
| `ai-chat.session.read` | Session id | Read one Session                                    |
| `ai-chat.run.cancel`   | Session id | Stop a Run of one Session                           |
| `ai-chat.toolset.use`  | Toolset id | Whether the model can get the tools of this toolset |

- **Why it exists.** The administrator can let only some groups use the toolsets that change production.
- **If the permission framework is off.** Read a Session: the owner and the users that it is shared with. Stop a Run: the owner only. Toolsets: every user can use all of them.
- **If the permission policy returns ALLOW.** Read a Session: still only the owner and the users that it is shared with, signed-in shares included. An administrator does not get access to the Sessions of other users from this. Stop a Run: the owner, or a user or group a share names. A reader who can read only through a signed-in share cannot stop the Run.
- **If the permission policy returns DENY.** Read a Session and stop a Run: the owner is also refused.
- **CONDITIONAL.** Read a Session and stop a Run use three rules: `IS_SESSION_OWNER`, `IS_SHARED_WITH` and `IS_SHARED_WITH_SIGNED_IN_USERS`. `IS_SHARED_WITH` does not match a signed-in share. Toolsets use `IS_TOOLSET`.
- Owner-only requests (send a message, decide an approval, resume a Run, insert or queue a message, change or delete the Session, manage shares, upload or delete an image, and list Session tools) check that the user is the owner and also ask `ai-chat.session.read`. If the policy denies read, these requests return 404 too.
- A permission does not decide whether a tool call needs approval. The tool policy decides that.

## Session, Run, Step

This table puts the two messages of the example into the three levels:

| Level   | In the example                                                                                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session | The user opens the chat on the entity page of payments and creates a Session. Both messages are in this Session                                                                 |
| Run     | The first message is Run 1. It ends after the model answers. The second message is Run 2. It stops to wait for approval, and after the approval it continues. It is still Run 2 |
| Step    | Run 1 has two Steps: call `list-services`, then answer. Run 2 also has two Steps: ask for `restart-service`, then report                                                        |

### Session

- **What it is.** A list of messages that one user owns. A Session keeps its Agent, its enabled toolsets, its bound entity and its title.
- **Bound entity.** A new Session that the user opens on an entity page binds to this entity when the first message is sent. The condition is that the user can read the entity. In each Step, the model gets a summary of this entity.
- **Retention.** A scheduled job runs every hour. It deletes Sessions that did not change for more than `aiChat.retention.days` (default 90) days. 0 deletes none. If you set `aiChat.retention.expired.store: s3`, the plugin first writes the Session to S3, and then deletes it. The owner can still read it, read-only, under `/expired-sessions`.

### Run

- **What it is.** The work after the user sends a message, until the model reply is complete, the Run stops to wait for approval, or the Run ends.
- **One at a time per Session.** A Session has at most one Run that has not ended.
- **Statuses.** `running`, `waiting_approval`, `completed`, `failed`, `cancelled`, `expired`. Only `waiting_approval` can go back to `running`.
- **Limits.**
  - `runTimeoutSeconds`: the most seconds that one Run can work. The default is 300, and the maximum is 600. The time that the Run waits for approval does not count. The Run also stops 30 seconds before the token of the user expires.
  - `maxToolCallsPerRun`: the most tool calls that one Run can ask for. The default is 30.
  - `runsPerUser`: the most Runs that have not ended for one user, across all Sessions and all backends. The default is 3. A Run that waits for approval also counts. Over the limit, a message gets 429.
  - `concurrentRunsLimit`: the most Runs that one backend runs at the same time. The default is 10. Over the limit, the backend returns 503 and `Retry-After`, and the page sends the request again. 0 means that this backend runs no Runs.
- A Run that waits for approval has no backend that runs it, and it has no automatic timeout.

### Step

- **What it is.** One model call and the tool calls that it asks for.
- **Limits.**
  - `maxSteps`: the most Steps in one Run. The default is 10.
  - `maxToolCallsPerStep`: the most tool calls that one model answer can ask for. The default is 8. The extra calls do not run, but they count toward `maxToolCallsPerRun`.
  - `readConcurrency`: the number of read-only tools that run at the same time in one Step. The default is 4. Tools that are not read-only run one at a time.
  - `toolTimeoutSeconds`: the most seconds for one tool call. The default is 60, and the maximum is 600. A call that times out gets a timeout result, and the Run continues.
  - `maxToolOutputChars`: the most characters of tool output that the plugin keeps. The default is 20000, and the minimum is 100. `toolOutput` can set a lower limit for an action id pattern, or replace named fields with `"[redacted]"`.
- **Length of the model input.** `aiChat.context.tokenBudget` (default 100000) is the estimated limit of the model input. Over the limit, the plugin first shortens old tool output. Then it replaces old Steps with a summary. The newest `keepRecentSteps` (default 6) Steps are not shortened or removed. A summary is also a model call, but it is not a Step.

## What you can do while a Run is active

While a Run has not ended, the user has three choices:

- **Insert a message.** The message goes into the same Run. The model reads it at its next call. One Run takes at most `aiChat.input.insert.maxPerRun` (default 5, maximum 20) inserted messages. When the model finishes its answer and an inserted message is still unread, the Run calls the model one more time.
- **Queue a message.** The message waits until this Run ends, and then it goes out as a new Run. The queue of one Session holds at most `aiChat.input.queue.maxMessages` (default 5) messages. When the previous Run ends normally, the backend sends the first queued message. The queue pauses in these cases: the previous Run failed, was stopped or reached a limit, or the token of the user cannot last for another Run. Then the queue waits for the user to resume it.
- **Stop.** This stops the current Run. The results that are already stored stay.

A message can also have images and references:

- **Images**: These need `aiChat.llm.images: true`. One message has at most `input.images.maxPerMessage` (default 4) images. Each image is at most `input.images.maxBytes` (default 5 MB). The images go to the model server.
- **References**: A catalog entity or a text snippet. The backend reads the entity with the identity of the user. One message has at most `input.references.maxPerMessage` (default 5, maximum 5) references.

## Share and fork

- **Share.** The owner shares a Session, read-only, with one user or one group. The users that it is shared with can read it. They cannot send messages, and they cannot decide approvals. A named recipient must be a catalog User or Group that `aiChat.sharing.recipients` allows and that the caller can see. When that key is left out, the default is every User and Group. A ref that is not in the catalog used to be accepted and is now refused. An organization that has not imported its people can share with every signed-in user instead. That share does not query the catalog. Another catalog kind is only a way to find an owner: the stored subject is that user or group, fixed when the share is created, and a later change of owner does not move it. Sharing with a parent group lets only direct members read, unless sign-in expands parent groups. Reading a share compares the stored ref with the caller's identity and does not query the catalog.
  - **Snapshot share**: Shows only the records up to the time of the share.
  - **Live share**: Follows the Session until it expires. `aiChat.sharing.live` sets three things: whether live shares are allowed (default yes), the default length (default 24 hours) and the maximum length (default 72 hours). After it expires, the content stops at that time. The users that it is shared with can still read it.
  - A share can set up to which record the tool output shows.
- **Fork.** A user who can read a Session can copy it into a new Session of their own and continue the chat. A fork copies only user messages, model replies and the plan. It does not copy tool calls, tool results, approvals, summaries or reasoning. An expired Session can also be forked.

## Long tasks and external AgentRuntimes

### Long task

- **What it is.** Some work runs for many minutes or even days, for example a Temporal workflow. The Run starts it with an existing action and does not wait for the end. The page shows a progress card and reads the status from time to time.
- **Why it exists.** One Run works at most 600 seconds, and it uses the token of the user. A Run cannot wait for long work.
- **Where to configure it.** `aiChat.asyncTasks.<sourceId>`. `preset: temporal` fills in `temporal:start-workflow` and `temporal:get-workflow` of the Temporal plugin. The plugin itself does not connect to Temporal.
- The token of the user is not written into the input of the action.

### External AgentRuntime

- **What it is.** An Agent can hand each Run to an external platform instead of the built-in loop. Examples are another A2A agent, a workflow webhook and Dify.
- **Why it exists.** Some organizations already have agents on another platform. They only want the chat page, the permissions and the Session history in Backstage.
- **Where to configure it.** Install the backend module that supplies the AgentRuntime. Then set `aiChat.agents.<id>.runtime` to its id. `runtimeOptions` holds the options for it. `runtime` defaults to `harness`, which is the built-in loop.
- An Agent with an external AgentRuntime cannot also set `toolsets`, `skills`, `model` or `planning`. The external platform decides these.

## Further reading

- [How one message runs](how-it-works.md): the same example, with the code that does each step.
- [Concepts map](concepts-to-plugin.md): the config keys, routes, permissions and frontend components of each concept.
- [Glossary](glossary.md): the terms that are easy to confuse.
- [`config.d.ts`](../plugins/ai-chat-backend/config.d.ts): the description of each config key.

Back to the [documentation index](README.md).
