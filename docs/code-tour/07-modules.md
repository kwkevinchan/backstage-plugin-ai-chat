English | [繁體中文](../zh-TW/code-tour/07-modules.md)

# 07 — External Runtime Modules

- **Covered paths**:
  - `plugins/ai-chat-node/src/agentRuntime.ts`
  - `plugins/ai-chat-node/src/extensionPoint.ts`
  - `plugins/ai-chat-node/src/safeExternalUrl.ts`
  - `plugins/ai-chat-backend/src/adapters/backstage/AiChatHarnessRegistry.ts`
  - `plugins/ai-chat-backend/src/adapters/backstage/agentShape.ts`
  - `plugins/ai-chat-backend/src/application/AgentRuntimeDispatcher.ts`
  - `plugins/ai-chat-backend/src/application/ExternalRuntimeRunner.ts`
  - `plugins/ai-chat-backend/src/adapters/persistence/KnexExternalThreadRepository.ts`
- **Reference commit**: `0cd9dd1`
- **Reading depth**: External modules (overview)

## Question

How does a backend module hand a full Run to an external platform (an A2A Agent, a workflow engine, Dify)? Which parts does this plugin still handle?

## Summary

A module implements the `AgentRuntime` interface, and registers it with `aiChatHarnessExtensionPoint.addAgentRuntime`. When the `runtime` of an Agent is set to this id, `AgentRuntimeDispatcher` gives the Run to `ExternalRuntimeRunner`, not to the built-in loop. The routes, the owner check, the Run, the lease, the slots, the stream and the stop are the same as for the built-in loop. The external platform only answers one message. `ExternalRuntimeRunner` writes the events that it sends back as items: text, reasoning, tool progress, artifacts and async task handoffs.

## Narrative

Compared with clean architecture: `AgentRuntime` is a port, and the three modules are its adapters. `ExternalRuntimeRunner` and `AdvanceRun` have the same `execute` signature, so `RunSupervisor` does not know which one is behind it.

The external platform decides itself whether to call tools and how. This plugin does not apply the tool policy to the tools of the external platform, and does not ask for approval. It only records the tool progress that the platform reports as read-only calls with `allow`. Thus an Agent that uses an external runtime cannot also set `toolsets`, `skills`, `model` or `planning`.

## Diagram

![External runtime modules](../images/code-tour-07-modules.excalidraw.svg)

## Step-by-step

1. **The interface.**
   - **What**: `AgentRuntime` has an `id`, optional `capabilities` (`images`, `insertMessage`, `cancel`), `runTurn`, and an optional `cancel`. `runTurn` receives one user message and a context that passed the permission checks, and returns an async iterable of `ExternalRuntimeEvent`.
   - **Why**: One `runTurn` is one Run, not one Step. The module does not need to know the log, the lease or the stream protocol.
   - **Where**:
     - `plugins/ai-chat-node/src/agentRuntime.ts#AgentRuntime`
     - `plugins/ai-chat-node/src/agentRuntime.ts#ExternalRuntimeEvent`
     - `plugins/ai-chat-node/src/agentRuntime.ts#AgentRuntimeTurnInput`
2. **Registration and configuration.**
   - **What**: `AiChatHarnessRegistry.addAgentRuntime` checks the format of the id. It refuses the built-in `harness`, objects without `runTurn`, and duplicate ids. When the configuration is read, `assertExternalRuntime` refuses an Agent that also sets `toolsets`, `skills`, `model` or `planning`, and also refuses a runtime that is not registered.
   - **Why**: An incorrect configuration fails at startup. An administrator does not think that the local tools or model still apply.
   - **Where**:
     - `plugins/ai-chat-backend/src/adapters/backstage/AiChatHarnessRegistry.ts#AiChatHarnessRegistry`
     - `plugins/ai-chat-backend/src/adapters/backstage/agentShape.ts#assertExternalRuntime`
3. **Dispatch.**
   - **What**: `AgentRuntimeDispatcher.execute` looks at `agent.runtime`. If it is not set or is `harness`, it gives the Run to `AdvanceRun`. In other cases, it gives the Run to `ExternalRuntimeRunner`.
   - **Why**: `RunSupervisor` sees only one `execute`. The slots, the lease renewal, the stop and the shutdown do not need two versions.
   - **Where**: `plugins/ai-chat-backend/src/application/AgentRuntimeDispatcher.ts#AgentRuntimeDispatcher`
4. **Collect the input of one turn.**
   - **What**: `ExternalRuntimeRunner` reads the stored external thread pointer, applies `requestsPerMinute` (the key is `runtime:<id>`), and finds the latest user message. It reads the bound entities with the identity of the user to make a summary, and then adds the references and the attachments. The content of an attachment is read only when `bytes()` is called.
   - **Why**: The external platform does not get the Backstage token of the user. It gets only `userEntityRef` and content that passed the permission checks.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/ExternalRuntimeRunner.ts#ExternalRuntimeRunner`
     - `plugins/ai-chat-backend/src/adapters/persistence/KnexExternalThreadRepository.ts#KnexExternalThreadRepository`
5. **Write the events as items.**
   - **What**: `text.delta` and `reasoning.delta` go to the page first. At the end, one `agent_message` and one `reasoning` item are written. `tool.progress` is written as a read-only `tool_call` with `allow` and a `tool_result`. The output first goes through the `toolOutput` rules, and is then cut to length. `artifact` is written as a `note`. `thread.state` updates the external thread pointer, which is stored when `runTurn` finishes.
   - **Why**: Because the items are the same as those of the built-in loop, the screen, shares and forks do not need to know the source of the Run.
   - **Where**: `plugins/ai-chat-backend/src/application/ExternalRuntimeRunner.ts#ExternalRuntimeRunner`
6. **Async task handoff.**
   - **What**: An `async.task` event is written as a pair of `tool_call` and `tool_result`. The tool id is `<runtime id>:dispatch-task`, and the result is an `AsyncTaskSnapshot`. After the write, the runner stops reading `runTurn`, and the Run ends as `completed`.
   - **Why**: After the handoff, the Run does not need to hold a slot and wait for the external platform. The card and the status refresh use the path of [06 — Async Tasks](06-async-tasks.md).
   - **Where**: `plugins/ai-chat-common/src/asyncTask.ts#ASYNC_TASK_KIND`
7. **Stop and errors.**
   - **What**: When the signal of the Run aborts, `ExternalRuntimeRunner` calls `runtime.cancel` with the current external thread id and task id. A failure only writes a log. When `runTurn` throws an error, the Run ends as `failed`, and the page sees only a fixed text.
   - **Why**: The remote cancel is best effort, and the Run does not get stuck because of it. The original error text can carry internal information of the external platform.
   - **Where**: `plugins/ai-chat-backend/src/application/ExternalRuntimeRunner.ts#ExternalRuntimeRunner`
8. **The capability checks.**
   - **What**: For a runtime that does not declare `images`, a message with images is refused. For a runtime that does not declare `insertMessage`, `POST /sessions/:id/runs/:runId/messages` returns 409 `InsertNotSupported`.
   - **Why**: All three modules declare `images: false` and `insertMessage: false`. The user must know first that the message cannot go in.
   - **Where**:
     - `plugins/ai-chat-backend/src/application/attachments.ts#assertRuntimeSupportsImages`
     - `plugins/ai-chat-backend/src/application/usecases/InsertMessage.ts#InsertMessage`
9. **The shared SSRF protection.**
   - **What**: All three modules go through `safeExternalFetch`. By default, it accepts only `https:`, and refuses credentials in the URL, `localhost` and internal address ranges. It follows redirects manually, checks each hop again, and does not send the configured authentication headers when a redirect goes to a different origin.
   - **Why**: The URLs in the configuration and the URLs that the remote side returns can both point to internal services. The check resolves DNS one time, and the `fetch` after it resolves again by itself.
   - **Where**:
     - `plugins/ai-chat-node/src/safeExternalUrl.ts#safeExternalFetch`
     - `plugins/ai-chat-node/src/safeExternalUrl.ts#isBlockedIpAddress`

## Known issue

`ExternalRuntimeRunner` writes `agent_message` without `readUpToSeq`, so `runs.read_up_to_seq` stays at 0. When `RunSupervisor.settle` ends the Run with `requireAllRead`, the first user message of this Run still counts as unread, and `transition` throws `UnreadMessages`. `RunSupervisor` then starts `ExternalRuntimeRunner` again with the same lease, and each time `runTurn` is called again. After more than `MAX_REREADS` (20) times, the Run ends as `failed`. The outputs of the built-in loop carry `readUpToSeq`, so the built-in loop is not affected.

## Rules

| Rule                                                                                                                              | Test that guards it                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Events map to items; tool progress is a read-only call; reading of `runTurn` stops after a handoff; errors show only a fixed text | `plugins/ai-chat-backend/src/application/ExternalRuntimeRunner.test.ts`                                         |
| Registration refuses `harness`, duplicate ids and objects without `runTurn`                                                       | `plugins/ai-chat-backend/src/adapters/backstage/AiChatHarnessRegistry.test.ts`                                  |
| An Agent with an external runtime cannot set `toolsets`, `skills`, `model` or `planning`                                          | `plugins/ai-chat-backend/src/integration/externalRuntimeConfig.test.ts`                                         |
| SSRF: protocol, credentials, internal addresses, the redirect of each hop                                                         | `plugins/ai-chat-node/src/safeExternalUrl.test.ts`, `plugins/ai-chat-node/src/safeExternalUrl.property.test.ts` |
| Read and write of the external thread pointer                                                                                     | `plugins/ai-chat-backend/src/adapters/persistence/KnexExternalThreadRepository.test.ts`                         |

These tests call `ExternalRuntimeRunner` directly, not through `RunSupervisor`. Thus they do not cover the known issue above.

## Related

- [Connect external AgentRuntimes](../user-guide/11-external-runtimes.md)
- [02 — The Loop of a Run](02-run-loop.md)
- [08 — Module: A2A](08-module-a2a.md)
- [09 — Module: Workflow Webhook](09-module-workflow.md)
- [10 — Module: Dify](10-module-dify.md)
