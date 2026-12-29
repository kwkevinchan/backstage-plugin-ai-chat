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

/**
 * Entry point for the new frontend system: the plugin (default export), with
 * the chat page on `/ai-chat`, the API of the chat backend, the side panel
 * and its Utility API at the app root, and the result component API
 * (`api:ai-chat/tool-results`), which collects the extensions of
 * `AiChatToolResultBlueprint`. The page's title and icon make
 * the app list it in the sidebar. The panel stays mounted when the page
 * changes. The extensions are not exported by name; an app reaches them with
 * `getExtension()` and `withOverrides()` of the plugin.
 *
 * @packageDocumentation
 */

import {
  compatWrapper,
  convertLegacyRouteRef,
  convertLegacyRouteRefs,
} from '@backstage/core-compat-api';
import {
  ApiBlueprint,
  AppRootElementBlueprint,
  appLanguageApiRef,
  configApiRef,
  createExtensionInput,
  createFrontendPlugin,
  discoveryApiRef,
  fetchApiRef,
  PageBlueprint,
} from '@backstage/frontend-plugin-api';
import { EntityContentBlueprint } from '@backstage/plugin-catalog-react/alpha';
import {
  aiChatPageContextApiRef,
  aiChatPanelApiRef,
  aiChatReferenceSourcesApiRef,
  aiChatToolResultsApiRef,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import {
  AiChatReferenceSourceBlueprint,
  AiChatToolResultBlueprint,
} from '@kwkevinchan/backstage-plugin-ai-chat-react/alpha';
import { RiChat3Line } from '@remixicon/react';
import { aiChatApiRef } from './api';
import { AiChatClient } from './adapters/AiChatClient';
import { createAiChatPageContextStore } from './application/pageContextStore';
import { createAiChatPanelStore } from './application/panelStore';
import { createAiChatReferenceSourcesApi } from './application/referenceSourcesApi';
import { createAiChatToolResultsApi } from './application/toolResultsApi';
import { EXCALIDRAW_ACTION_IDS } from './domain/excalidrawSpec';
import { rootRouteRef } from './routes';
import { AiChatPanel } from './ui/AiChatPanel';
import { ExcalidrawToolResult } from './ui/ExcalidrawToolResult';

export { aiChatTranslationRef } from './translation';

const aiChatApi = ApiBlueprint.make({
  params: defineParams =>
    defineParams({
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
});

const aiChatPanelApi = ApiBlueprint.make({
  name: 'panel',
  params: defineParams =>
    defineParams({
      api: aiChatPanelApiRef,
      deps: {},
      factory: () => createAiChatPanelStore(),
    }),
});

const aiChatPageContextApi = ApiBlueprint.make({
  name: 'page-context',
  params: defineParams =>
    defineParams({
      api: aiChatPageContextApiRef,
      deps: {},
      factory: () => createAiChatPageContextStore(),
    }),
});

/**
 * The result components of the plugins, in the order of the input: the first
 * one for an action id is used.
 */
const aiChatToolResultsApi = ApiBlueprint.makeWithOverrides({
  name: 'tool-results',
  inputs: {
    toolResults: createExtensionInput([
      AiChatToolResultBlueprint.dataRefs.toolResult,
    ]),
  },
  factory(originalFactory, { inputs }) {
    return originalFactory(defineParams =>
      defineParams({
        api: aiChatToolResultsApiRef,
        deps: {},
        factory: () =>
          createAiChatToolResultsApi(
            inputs.toolResults.map(input =>
              input.get(AiChatToolResultBlueprint.dataRefs.toolResult),
            ),
          ),
      }),
    );
  },
});

/** The reference sources API collecting plugin reference sources. */
const aiChatReferenceSourcesApi = ApiBlueprint.makeWithOverrides({
  name: 'reference-sources',
  inputs: {
    referenceSources: createExtensionInput([
      AiChatReferenceSourceBlueprint.dataRefs.referenceSource,
    ]),
  },
  factory(originalFactory, { inputs }) {
    return originalFactory(defineParams =>
      defineParams({
        api: aiChatReferenceSourcesApiRef,
        deps: {},
        factory: () =>
          createAiChatReferenceSourcesApi(
            inputs.referenceSources.map(input =>
              input.get(
                AiChatReferenceSourceBlueprint.dataRefs.referenceSource,
              ),
            ),
          ),
      }),
    );
  },
});

/**
 * The side panel, once, at the app root. A page change does not unmount it,
 * and the app does not render it again.
 */
const aiChatPanel = AppRootElementBlueprint.make({
  name: 'panel',
  params: { element: <AiChatPanel /> },
});

/** The chat page on `/ai-chat`. */
const aiChatPage = PageBlueprint.make({
  params: {
    path: '/ai-chat',
    title: 'AI chat',
    icon: <RiChat3Line size="1em" />,
    routeRef: convertLegacyRouteRef(rootRouteRef),
    loader: () =>
      import('./ui/ChatPage').then(m =>
        compatWrapper(<m.ChatPageInContainer />),
      ),
  },
});

/** The entity page tab listing sessions bound to the current entity. */
const entityAiChatContent = EntityContentBlueprint.make({
  name: 'entity-ai-chat',
  params: {
    path: '/ai-chat',
    title: 'AI chat',
    loader: () =>
      import('./ui/EntityAiChatContent').then(m =>
        compatWrapper(<m.EntityAiChatContentView />),
      ),
  },
});

const excalidrawDiagramToolResult = AiChatToolResultBlueprint.make({
  name: 'excalidraw-diagram',
  params: {
    actionId: EXCALIDRAW_ACTION_IDS[0],
    component: ExcalidrawToolResult,
    pinResultOutsideSteps: true,
  },
});

const aiChatExcalidrawDiagramToolResult = AiChatToolResultBlueprint.make({
  name: 'ai-chat-excalidraw-diagram',
  params: {
    actionId: EXCALIDRAW_ACTION_IDS[1],
    component: ExcalidrawToolResult,
    pinResultOutsideSteps: true,
  },
});

/**
 * The AI chat plugin for the new frontend system.
 *
 * @alpha
 */
export default createFrontendPlugin({
  pluginId: 'ai-chat',
  title: 'AI chat',
  icon: <RiChat3Line size="1em" />,
  info: {
    packageJson: () => import('../package.json'),
  },
  extensions: [
    aiChatApi,
    aiChatPanelApi,
    aiChatPageContextApi,
    aiChatToolResultsApi,
    aiChatReferenceSourcesApi,
    aiChatPage,
    aiChatPanel,
    entityAiChatContent,
    excalidrawDiagramToolResult,
    aiChatExcalidrawDiagramToolResult,
  ],
  routes: convertLegacyRouteRefs({
    root: rootRouteRef,
  }),
});
