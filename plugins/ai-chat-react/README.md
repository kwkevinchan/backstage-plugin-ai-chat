# @kwkevinchan/backstage-plugin-ai-chat-react

[![npm version](https://img.shields.io/npm/v/@kwkevinchan/backstage-plugin-ai-chat-react.svg)](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-ai-chat-react)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/LICENSE)

React entry points of the unofficial
[AI chat for Backstage](https://github.com/kwkevinchan/backstage-plugin-ai-chat)
for another frontend plugin: open the chat, show the result of an action with
your own component, and add references to a message. Depend on this package, not
on `@kwkevinchan/backstage-plugin-ai-chat`.

## Install

```sh
yarn --cwd packages/app add @kwkevinchan/backstage-plugin-ai-chat-react
```

## Open the chat from your plugin

```tsx
import { AiChatLauncher } from '@kwkevinchan/backstage-plugin-ai-chat-react';

<AiChatLauncher
  prompt="where is this component?"
  entityRef="component:default/example.com"
>
  Ask about example.com
</AiChatLauncher>;
```

The button opens the side panel through the `aiChatPanelApiRef` Utility API
that `@kwkevinchan/backstage-plugin-ai-chat` registers. Without that plugin,
`AiChatLauncher` renders nothing. `useAiChatPanel()` returns
`{ isOpen, open, close }` for your own controls.

A `prompt` starts a new conversation and is sent at once as the signed-in user.
Pass fixed text, not URL query parameters or other untrusted input.

## What else this package exports

- `AiChatToolResult` and `AiChatSafeLink`: show the result of an action with
  your own component. The chat keeps its own row and the approval card.
- `asyncTaskToolResults` and `AsyncTaskResult`: a progress card for an async
  task.
- `AiChatReferenceSource`: add an item to the **Add reference** menu.
- `references` on `AiChatLauncher` and `open({ references })`: put catalog
  entities and text snippets in the message box.
- `/alpha` entry point: the extension blueprints for the new frontend system.

## Documentation

- [Launch the chat from your plugin](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/extend/launch-from-your-plugin.md)
- [Show action results with your own component](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/extend/tool-result-views.md)
- [Add reference sources](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/extend/reference-sources.md)
- [Show an async task](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/extend/async-task-worker.md)
- [Public interfaces](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/public-interfaces.md)
- [Documentation index](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/README.md)
