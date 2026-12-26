English | [繁體中文](../zh-TW/extend/README.md)

# Extend

These documents are for plugin developers who extend Backstage AI Chat. Each document does one thing, and has one complete example to copy. All examples pass the type check, and all tests ran.

The user guide tells how to configure and use the plugin. These documents tell how to write code so that your plugin works together with AI Chat. For terms, see the [Glossary](../glossary.md). For the stability of each export, see [Public Interfaces](../public-interfaces.md).

## Backend

| Document                                                                            | What you do                                                                | Main interfaces                                |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------- |
| [Write an External AgentRuntime Module](agent-runtime.md)                           | Let your service answer each Run of an Agent                               | `aiChatHarnessExtensionPoint`, `AgentRuntime`  |
| [Connect a Model Provider That Is Not Built In](model-provider.md)                  | Use another AI SDK provider, or add a fixed header                         | `AiChatModelProviders`, `ModelProviderFactory` |
| [Let an External Worker Verify the Grant and Report Progress](async-task-worker.md) | Write your own long task source, and let the worker make sure who approved | `verifyAsyncTaskGrant`                         |

## Frontend

| Document                                                                         | What you do                                                                         | Main interfaces                                           |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------- |
| [Draw a Custom Card for a Tool Result](tool-result-views.md)                     | Show the output of an action with the screens of your plugin                        | `AiChatToolResultBlueprint`, `createAiChatToolResultsApi` |
| [Let Users Reference Your Data in a Message](reference-sources.md)               | Add a source to the "add reference" menu                                            | `AiChatReferenceSourceBlueprint`                          |
| [Open the Side Panel from Your Plugin with a Prompt](launch-from-your-plugin.md) | Add buttons to your pages that open the chat with a prompt, an entity or references | `useAiChatPanel`, `AiChatLauncher`                        |
| [Contribute Page Context from Your Plugin](page-context.md)                      | Share structured page state and page-scoped tools lazily from mounted components    | `useAiChatPageContext`, `aiChatPageContextApiRef`         |

## Structure of Each Document

1. **When to use, when not to use**: make sure that this is the correct way first.
2. **Complete example**: code and configuration to copy.
3. **Step-by-step explanation**: what each part of the code does, and how the backend or the chat screen handles it.
4. **How to test**: a test that you can run.
5. **Common mistakes**: situation, cause and fix.

## Before You Start

- You installed AI Chat with [01 — Install and Connect a Model](../user-guide/01-install-and-connect.md).
- The `pluginId` of a backend module is `ai-chat`. Only then can the module get `aiChatHarnessExtensionPoint`.
- The frontend examples give one way to register for the new frontend system, and one for the legacy frontend system.
