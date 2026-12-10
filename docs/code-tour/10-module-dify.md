English | [繁體中文](../zh-TW/code-tour/10-module-dify.md)

# 10 — Module: Dify (`dify`)

- **Covered paths**:
  - `plugins/ai-chat-backend-module-dify/src/module.ts`
  - `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts`
  - `plugins/ai-chat-backend-module-dify/src/config.ts`
  - `plugins/ai-chat-backend-module-dify/src/ssrf.ts`
- **Reference commit**: `0cd9dd1`
- **Reading depth**: External module (same depth as the other modules)

## Question

How does `@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify` give a message to a Dify chat App? How does the next message of the same conversation continue the same Dify conversation?

## Summary

This module registers the `dify` AgentRuntime. For each message, it calls the Dify `POST /v1/chat-messages`. The default `responseMode` is `streaming`, and the module reads the SSE `data:` lines itself. When it is set to `blocking`, the module waits for the full JSON. The `conversation_id` that Dify returns is stored in the external thread pointer, and the next message sends it back. The first message can put Backstage entity data into the Dify `inputs`. When the Run is stopped, the module calls the Dify `/stop`.

## Narrative

A Dify chat App keeps the history itself, so this module sends only the latest message each time, not the full conversation. `inputs` is sent only with the first message, because Dify reads it when the conversation is created.

This module does not use an SDK as [08 — Module: A2A](08-module-a2a.md) does. It parses the Dify SSE itself. It handles only the events that affect the screen, and skips the other events.

## Diagram

![Dify module](../images/code-tour-10-module-dify.excalidraw.svg)

## Step-by-step

1. **Registration.**
   - **What**: In `init`, `aiChatDifyModule` calls `addAgentRuntime(createDifyAgentRuntime({ logger }))`. The options are in the `runtimeOptions` of each Agent.
   - **Why**: One backend can connect to many Dify Apps, and each App has its own API key.
   - **Where**: `plugins/ai-chat-backend-module-dify/src/module.ts#aiChatDifyModule`
2. **Read the options.**
   - **What**: `parseDifyRuntimeOptions` requires that `baseUrl` and `apiKey` are not empty, and removes the slash at the end of `baseUrl`. `responseMode` can be only `streaming` or `blocking`. The optional values are `entityContextInputKey`, `defaultInputs`, `allowHttp` and `allowPrivateNetwork`.
   - **Why**: The API key is sent as `Authorization: Bearer`, and it is also on the list of secrets to remove from the log.
   - **Where**: `plugins/ai-chat-backend-module-dify/src/config.ts#parseDifyRuntimeOptions`
3. **The `inputs` of the first message.**
   - **What**: `buildFirstTurnInputs` has content only when `isFirstTurn` is true. It first adds `defaultInputs`. Then it makes one text from the entities, the page, the entity summary and the references, and puts it into the variable that `entityContextInputKey` names.
   - **Why**: A Dify App uses the variables in `inputs` to make the prompt. The messages after that send empty `inputs`, and Dify keeps the values of the conversation.
   - **Where**:
     - `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts#buildFirstTurnInputs`
     - `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts#buildEntityContextValue`
4. **Send the request.**
   - **What**: The `query` of the request is the message text. The `conversation_id` comes from the external thread pointer (an empty string the first time). The `user` is `userEntityRef`. The request goes through `safeFetchRequest` and carries the signal of the Run.
   - **Why**: `user` lets the Dify records match the Backstage user. When the Run is stopped, the signal aborts this request directly.
   - **Where**:
     - `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts#createDifyAgentRuntime`
     - `plugins/ai-chat-backend-module-dify/src/ssrf.ts#safeFetchRequest`
5. **The `blocking` mode.**
   - **What**: The runtime reads the `conversation_id` of the JSON and writes it as `thread.state`. It writes `answer` as one `text.delta`.
   - **Why**: Some Dify Apps or proxies do not support streaming. This is the fallback.
   - **Where**: `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts#createDifyAgentRuntime`
6. **The `streaming` mode.**
   - **What**: `parseSseDataLines` reads the response line by line, and takes only the `data:` lines. The `answer` of `message` and `agent_message` becomes `text.delta`. The `thought` of `agent_thought` becomes `reasoning.delta`. `message_end` clears the task id. `error` throws an error. Lines that are not JSON and all other events are skipped.
   - **Why**: Each Dify piece carries `conversation_id` and `task_id`. The module records the latest values, so that a stop can find the task to stop.
   - **Where**: `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts#parseSseDataLines`
7. **Continue the same conversation.**
   - **What**: Each `thread.state` updates the external thread pointer that `ExternalRuntimeRunner` holds. When `runTurn` finishes, `ExternalRuntimeRunner` stores it with `KnexExternalThreadRepository`. When `runTurn` fails, it is not stored. The `thread.externalConversationId` of the next message is the last `conversation_id`. `isFirstTurn` is true only when the conversation has no stored pointer and no `agent_message`.
   - **Why**: Dify uses the `conversation_id` to find the history. The pointer is in the database, so the conversation continues even when a different backend receives the next message.
   - **Where**:
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexExternalThreadRepository.ts#KnexExternalThreadRepository`
     - `plugins/ai-chat-node/src/agentRuntime.ts#AgentRuntimeTurnInput`
8. **Stop.**
   - **What**: `capabilities.cancel` is true. `cancel` sends a POST to `/v1/chat-messages/{task_id}/stop`. The `user` is the value that was recorded at the send. If no value is recorded, it uses `backstage`. This map is in memory, and holds at most 256 entries. A failure only writes a warning.
   - **Why**: Dify requires that the `user` of the stop request is the same as at the send. The map has a limit, so the memory of a backend that runs for a long time does not grow without end.
   - **Where**: `plugins/ai-chat-backend-module-dify/src/difyRuntime.ts#createDifyAgentRuntime`
9. **Errors.**
   - **What**: When the HTTP status is not 2xx, the stream has no body, or an `error` event comes, `runTurn` first uses `sanitizeErrorForLog` to remove the API key and writes the log. Then it throws the fixed `Dify upstream request failed`. Errors that a stop of the Run causes are not written to the log.
   - **Why**: The Dify error messages can contain the App configuration. The page sees only the fixed text of `ExternalRuntimeRunner`.
   - **Where**: `plugins/ai-chat-node/src/safeExternalUrl.ts#sanitizeErrorForLog`

## Rules

| Rule                                                                                                        | Test that guards it                                                                     |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Entity data goes into `inputs` only with the first message; the messages after that carry `conversation_id` | `plugins/ai-chat-backend-module-dify/src/difyRuntime.test.ts`                           |
| The `blocking` mode reads the full JSON                                                                     | `plugins/ai-chat-backend-module-dify/src/difyRuntime.test.ts`                           |
| `cancel` calls `/v1/chat-messages/{task_id}/stop`                                                           | `plugins/ai-chat-backend-module-dify/src/difyRuntime.test.ts`                           |
| A `baseUrl` that points to an internal range is refused; the log has no API key                             | `plugins/ai-chat-backend-module-dify/src/difyRuntime.test.ts`                           |
| The module registers `dify` on the extension point                                                          | `plugins/ai-chat-backend-module-dify/src/module.test.ts`                                |
| Read and write of the external thread pointer                                                               | `plugins/ai-chat-backend/src/adapters/persistence/KnexExternalThreadRepository.test.ts` |

## Related

- [Connect external AgentRuntimes: Dify](../user-guide/11-external-runtimes.md)
- [07 — External Runtime Modules](07-modules.md)
- [08 — Module: A2A](08-module-a2a.md)
- [09 — Module: Workflow Webhook](09-module-workflow.md)
