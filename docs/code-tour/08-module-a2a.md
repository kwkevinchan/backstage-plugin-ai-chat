English | [繁體中文](../zh-TW/code-tour/08-module-a2a.md)

# 08 — Module: A2A (`a2a`)

- **Covered paths**:
  - `plugins/ai-chat-backend-module-a2a/src/module.ts`
  - `plugins/ai-chat-backend-module-a2a/src/a2aRuntime.ts`
  - `plugins/ai-chat-backend-module-a2a/src/a2aClient.ts`
  - `plugins/ai-chat-backend-module-a2a/src/a2aEvents.ts`
  - `plugins/ai-chat-backend-module-a2a/src/actions.ts`
  - `plugins/ai-chat-backend-module-a2a/src/config.ts`
  - `plugins/ai-chat-backend-module-a2a/src/ssrf.ts`
  - `plugins/ai-chat-backend-module-a2a/config.d.ts`
- **Reference commit**: `0cd9dd1`
- **Reading depth**: External module (same depth as the other modules)

## Question

How does `@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a` give a message to a remote A2A Agent? When the remote side asks for more data (`input-required`), how does the next message go back to the same task?

## Summary

This module does two things. First, it registers the `a2a` AgentRuntime. For each message, it reads the Agent Card first, and then sends with the official `@a2a-js/sdk`, which supports v0.3 and v1.0. If the remote side declares streaming, it uses streaming. If not, it waits for the full reply. Second, when `aiChat.a2a.targets` is set, it also registers the two Backstage actions `a2a:send-message` and `a2a:get-task`. These let the built-in loop dispatch an A2A task as an async task. All URLs of both paths go through the SSRF check.

## Narrative

With the runtime, the remote Agent answers the full Run. This plugin only forwards the message and records the result. With the actions, the model decides in the built-in loop whether to dispatch. A dispatch needs approval, and the card of [06 — Async Tasks](06-async-tasks.md) reads the task status back.

An A2A conversation is connected by `contextId`, and a task by `taskId`. The runtime stores both in the external thread pointer. Only when the remote side returns `input-required` does the next message carry the `taskId` to go back to the same task. At other times, it carries only the `contextId`, and the remote side starts a new task.

## Diagram

![A2A module](../images/code-tour-08-module-a2a.excalidraw.svg)

## Step-by-step

1. **Registration.**
   - **What**: In `init`, `aiChatA2AModule` calls `addAgentRuntime(createA2AAgentRuntime(...))`. When `readA2ATargetsFromConfig` reads at least one target, `registerA2AActions` registers the two actions.
   - **Why**: The runtime can register without configuration, because its configuration is in the `runtimeOptions` of each Agent. The actions need targets that are set in advance. The model can select only the id of a target, and cannot give a URL.
   - **Where**:
     - `plugins/ai-chat-backend-module-a2a/src/module.ts#aiChatA2AModule`
     - `plugins/ai-chat-backend-module-a2a/src/actions.ts#readA2ATargetsFromConfig`
2. **Read the runtime options.**
   - **What**: `parseA2ARuntimeOptions` reads `agentCardUrl`, `agentCardPath`, `auth`, `streaming` (default true), `cardCacheTtlSeconds` (default 300), `allowHttp` and `allowPrivateNetwork`.
   - **Why**: The authentication uses only fixed values from the configuration. The Backstage token of the user is never sent to the remote side.
   - **Where**:
     - `plugins/ai-chat-backend-module-a2a/src/config.ts#parseA2ARuntimeOptions`
     - `plugins/ai-chat-backend-module-a2a/src/config.ts#buildAuthHeaders`
3. **Read the Agent Card, and make the client.**
   - **What**: The runtime first checks `agentCardUrl`, then reads the Agent Card with `DefaultAgentCardResolver` of the SDK. If the Card declares no interface, it fails. The URL of each interface in the Card is checked again. The Card is cached by URL for `cardCacheTtlSeconds` seconds. `ClientFactory` uses two transports, JSON-RPC and REST, and both go through the same safe fetch.
   - **Why**: The Card is data from the remote side, and its URLs can point to internal services. `legacyCompat` lets the same code read a v0.3 Card.
   - **Where**:
     - `plugins/ai-chat-backend-module-a2a/src/a2aClient.ts#createA2AClientResolver`
     - `plugins/ai-chat-backend-module-a2a/src/ssrf.ts#assertSafeA2AUrl`
     - `plugins/ai-chat-backend-module-a2a/src/ssrf.ts#createSafeFetch`
4. **Make the message.**
   - **What**: `buildSendMessageRequest` sends only one text part. The metadata carries `backstageUserRef`, the conversation id, the Agent id, the bound entities and the page path. The first message also adds the entity summary. The `contextId` comes from the external thread pointer.
   - **Why**: The remote Agent needs to know who asked, and on the page of which entity, but it does not need a token. The `taskId` is sent only while the task waits for more data. This prevents a new question from going to a task that ended.
   - **Where**: `plugins/ai-chat-backend-module-a2a/src/a2aRuntime.ts#buildSendMessageRequest`
5. **Streaming or one reply.**
   - **What**: If the `streaming` option is true and the Card declares streaming, the runtime uses `sendMessageStream`. `mapStreamChunk` handles four kinds of pieces: `message`, `statusUpdate`, `artifactUpdate` and `task`. If not, it uses `sendMessage`, and gives a task result to `mapTaskSnapshot`.
   - **Why**: Streaming shows the text while it is made. The same artifact can appear one time in the stream and one time in the final task, so it is written only one time for each `artifactId`.
   - **Where**:
     - `plugins/ai-chat-backend-module-a2a/src/a2aEvents.ts#mapStreamChunk`
     - `plugins/ai-chat-backend-module-a2a/src/a2aEvents.ts#mapTaskSnapshot`
6. **The task state maps to the external thread pointer.**
   - **What**: Each state sends one `thread.state`: the `contextId`, the `taskId` while the task has not ended, and whether it is `input-required`. When the state is `failed` or `rejected`, the runtime throws an error, and the Run ends as `failed`.
   - **Why**: When the task gets to a terminal state, the `taskId` is cleared. Thus the next message does not go back to a task that ended.
   - **Where**: `plugins/ai-chat-backend-module-a2a/src/a2aEvents.ts#mapTaskSnapshot`
7. **Stop and errors.**
   - **What**: `capabilities.cancel` is true. When the Run is stopped, `cancel` calls `cancelTask` with the stored `taskId`. A failure only writes a warning. An error of `runTurn` first goes through `sanitizeErrorForLog`, which removes secrets, and is then written to the log. Then the runtime throws the fixed `A2A upstream request failed`.
   - **Why**: The error messages of the remote side can carry authentication data or internal addresses.
   - **Where**: `plugins/ai-chat-node/src/safeExternalUrl.ts#sanitizeErrorForLog`
8. **The two actions.**
   - **What**: `a2a:send-message` is not read-only. It sends with `returnImmediately: true`, and returns a task reference. It puts the envelope and the grant that the chat plugin wrote into the metadata. `a2a:get-task` is read-only, and reads the status and the artifacts of the task. `preset: a2a` connects them as one async task source.
   - **Why**: A dispatch makes the remote side do work, so it needs approval. A status read changes nothing, so the card can refresh automatically.
   - **Where**:
     - `plugins/ai-chat-backend-module-a2a/src/actions.ts#registerA2AActions`
     - `plugins/ai-chat-backend/src/config/asyncTaskPresets.ts#a2aAsyncTaskPreset`

## Rules

| Rule                                                                                                                                                          | Test that guards it                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| v0.3 and v1.0 Cards; streaming and one reply; `input-required` goes back to the same task; a Card interface URL that points to an internal address is refused | `plugins/ai-chat-backend-module-a2a/src/a2aRuntime.test.ts`         |
| The SSRF check of URLs: protocol, credentials, internal addresses                                                                                             | `plugins/ai-chat-backend-module-a2a/src/ssrf.test.ts`               |
| The actions accept only configured targets; a send returns immediately; error messages have no secrets                                                        | `plugins/ai-chat-backend-module-a2a/src/actions.test.ts`            |
| With targets set, the module registers the runtime and the two actions                                                                                        | `plugins/ai-chat-backend-module-a2a/src/module.test.ts`             |
| The pointers of `preset: a2a`                                                                                                                                 | `plugins/ai-chat-backend/src/adapters/asyncTasks/a2aPreset.test.ts` |

## Related

- [Connect external AgentRuntimes](../user-guide/11-external-runtimes.md)
- [Hand long tasks to Temporal or A2A](../user-guide/10-async-tasks.md)
- [07 — External Runtime Modules](07-modules.md)
- [09 — Module: Workflow Webhook](09-module-workflow.md)
- [10 — Module: Dify](10-module-dify.md)
