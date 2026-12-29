# @kwkevinchan/backstage-plugin-ai-chat

[![npm version](https://img.shields.io/npm/v/@kwkevinchan/backstage-plugin-ai-chat.svg)](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-ai-chat)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/LICENSE)

Frontend plugin of the unofficial
[AI chat for Backstage](https://github.com/kwkevinchan/backstage-plugin-ai-chat):
the chat page with streaming answers, tool calls, and an approval card (Allow
and Deny) for every action that is not read-only. It also provides a floating
side panel and an entity-page tab. It needs
[`@kwkevinchan/backstage-plugin-ai-chat-backend`](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-ai-chat-backend).

> **Acknowledgement:** Draws design inspiration from [`drewswiredin/backstage-assistants`](https://github.com/drewswiredin/backstage-assistants) (Backstage integration and floating side panel design) and [`assistant-ui`](https://github.com/assistant-ui/assistant-ui) (unstyled chat primitives and adapter interfaces).

## Install

```sh
yarn --cwd packages/app add @kwkevinchan/backstage-plugin-ai-chat
```

## New frontend system

```ts
import { createApp } from '@backstage/frontend-defaults';
import aiChatPlugin from '@kwkevinchan/backstage-plugin-ai-chat/alpha';

export default createApp({
  features: [aiChatPlugin],
});
```

The page is on `/ai-chat`. The plugin adds a sidebar link and mounts the side
panel at the app root.

## Legacy frontend system

Register `aiChatPlugin`, mount `AiChatPage` with `path="/ai-chat/*"`, and render
`AiChatPanel` once inside the router and outside the routes:

```tsx
import {
  AiChatPage,
  AiChatPanel,
  aiChatPlugin,
} from '@kwkevinchan/backstage-plugin-ai-chat';
```

Each session has its own URL, `/ai-chat/<session id>`.
`/ai-chat?entityRef=component:default/my-service` opens the chat for an entity.

Other plugins open the panel, show action results, and add references through
[`@kwkevinchan/backstage-plugin-ai-chat-react`](https://www.npmjs.com/package/@kwkevinchan/backstage-plugin-ai-chat-react).

## Identity-provider token

Token exchange is off unless the backend sets `aiChat.tokenExchange.enabled`. When it is on, bind `aiChatIdpTokenApiRef` to the app's own OIDC auth API. The plugin does not choose a provider. Without the binding, chat requests are sent with no identity-provider token. See [Token exchange (off by default)](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/reference/configuration.md#token-exchange-off-by-default).

## Message typography

Set these CSS custom properties to change the text of the chat messages. No
other `@backstage/ui` component reads them.

| Property                                   | Default                  | Applies to                                              |
| ------------------------------------------ | ------------------------ | ------------------------------------------------------- |
| `--ai-chat-message-font-size`              | `var(--bui-font-size-3)` | Messages                                                |
| `--ai-chat-message-line-height`            | `1.75` (yours: `1.55`)   | Messages; your own messages use `1.55` until you set it |
| `--ai-chat-message-letter-spacing`         | `normal`                 | Messages                                                |
| `--ai-chat-markdown-paragraph-gap`         | `0.8em`                  | Space around paragraphs, lists, quotes, code blocks     |
| `--ai-chat-markdown-inline-code-font-size` | `0.88em`                 | Inline code, not code blocks                            |

Put the overrides in a stylesheet of your app, on `:root` or on an element
around the chat:

```css
:root {
  --ai-chat-message-line-height: 1.9;
  --ai-chat-message-letter-spacing: 0.02em;
}
```

## Documentation

- [Install and connect a model](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/user-guide/01-install-and-connect.md)
- [Use the chat](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/user-guide/15-use-chat.md)
- [Share and copy a conversation](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/user-guide/16-share-and-fork.md)
- [Documentation index](https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/docs/README.md)
