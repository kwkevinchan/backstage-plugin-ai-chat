/*
 * Copyright 2026 The backstage-plugin-ai-chat Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {
  configApiRef,
  createApiFactory,
  createComponentExtension,
  createPlugin,
  createRoutableExtension,
  discoveryApiRef,
  fetchApiRef,
} from '@backstage/core-plugin-api';
import { appLanguageApiRef } from '@backstage/frontend-plugin-api';
import {
  aiChatPageContextApiRef,
  aiChatPanelApiRef,
  aiChatReferenceSourcesApiRef,
  aiChatToolResultsApiRef,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { aiChatApiRef } from './api';
import { AiChatClient } from './adapters/AiChatClient';
import { createAiChatPageContextStore } from './application/pageContextStore';
import { createAiChatPanelStore } from './application/panelStore';
import { createAiChatReferenceSourcesApi } from './application/referenceSourcesApi';
import { createAiChatToolResultsApi } from './application/toolResultsApi';
import { rootRouteRef } from './routes';
import { BUILT_IN_TOOL_RESULT_ENTRIES } from './ui/ToolResult';

/**
 * The AI chat plugin for the legacy frontend system.
 *
 * @public
 */
export const aiChatPlugin = createPlugin({
  id: 'ai-chat',
  apis: [
    createApiFactory({
      api: aiChatApiRef,
      deps: {
        discoveryApi: discoveryApiRef,
        fetchApi: fetchApiRef,
        configApi: configApiRef,
        appLanguageApi: appLanguageApiRef,
      },
      factory: ({ discoveryApi, fetchApi, configApi, appLanguageApi }) =>
        new AiChatClient({
          discoveryApi,
          fetchApi,
          appLanguageApi,
          tokenExchangeEnabled:
            configApi.getOptionalBoolean('aiChat.tokenExchange.enabled') ===
            true,
        }),
    }),
    createApiFactory({
      api: aiChatPanelApiRef,
      deps: {},
      factory: () => createAiChatPanelStore(),
    }),
    createApiFactory({
      api: aiChatPageContextApiRef,
      deps: {},
      factory: () => createAiChatPageContextStore(),
    }),
    // Built-in visual tool results (e.g. Excalidraw diagrams). The app may
    // replace this API to add its own components; built-in defaults still
    // apply as a fallback inside ToolResult.
    createApiFactory({
      api: aiChatToolResultsApiRef,
      deps: {},
      factory: () => createAiChatToolResultsApi(BUILT_IN_TOOL_RESULT_ENTRIES),
    }),
    // No reference sources of other plugins. The app replaces this API to add some.
    createApiFactory({
      api: aiChatReferenceSourcesApiRef,
      deps: {},
      factory: () => createAiChatReferenceSourcesApi([]),
    }),
  ],
  routes: {
    root: rootRouteRef,
  },
});

/**
 * The chat page: the conversations of the signed-in user, the open
 * conversation with its tool calls and approval cards, and the input box.
 * Mount it on a route such as `/ai-chat`.
 *
 * @public
 */
export const AiChatPage: () => JSX.Element = aiChatPlugin.provide(
  createRoutableExtension({
    name: 'AiChatPage',
    component: () => import('./ui/ChatPage').then(m => m.ChatPageWithHeader),
    mountPoint: rootRouteRef,
  }),
);

/**
 * Entity page tab listing the signed-in user's conversations bound to the
 * current entity, with a button to start a new conversation for that entity.
 *
 * @public
 */
export const EntityAiChatContent: () => JSX.Element = aiChatPlugin.provide(
  createComponentExtension({
    name: 'EntityAiChatContent',
    component: {
      lazy: () =>
        import('./ui/EntityAiChatContent').then(m => m.EntityAiChatContentView),
    },
  }),
);
