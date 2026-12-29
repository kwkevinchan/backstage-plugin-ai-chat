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

import { Route, Routes } from 'react-router-dom';
import { screen } from '@testing-library/react';
import type { Entity } from '@backstage/catalog-model';
import {
  configApiRef,
  discoveryApiRef,
  fetchApiRef,
} from '@backstage/core-plugin-api';
import { appLanguageApiRef } from '@backstage/frontend-plugin-api';
import { EntityProvider } from '@backstage/plugin-catalog-react';
import {
  MockConfigApi,
  renderInTestApp,
  TestApiProvider,
} from '@backstage/test-utils';
import {
  aiChatPageContextApiRef,
  aiChatPanelApiRef,
  aiChatReferenceSourcesApiRef,
  aiChatToolResultsApiRef,
  type AiChatPageContextApi,
  type AiChatPanelApi,
  type AiChatReferenceSourcesApi,
  type AiChatToolResultsApi,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import {
  aiChatApiRef,
  AiChatPage,
  AiChatPanel,
  aiChatPlugin,
  EntityAiChatContent,
  type AiChatApi,
} from './index';
import { rootRouteRef } from './routes';
import { jsonResponse, mockApi, session } from './testData';

const entity: Entity = {
  apiVersion: 'backstage.io/v1alpha1',
  kind: 'Component',
  metadata: { name: 'payments', namespace: 'default' },
};

/** What the factory of the plugin makes for an API, with the given dependencies. */
function apiOf<T>(id: string, deps: Record<string, unknown> = {}): T {
  const factory = [...aiChatPlugin.getApis()].find(item => item.api.id === id);
  if (!factory) throw new Error(`No factory for ${id}`);
  return factory.factory(deps) as T;
}

describe('ai-chat (legacy frontend system)', () => {
  it('has the id and the root route of the plugin', () => {
    expect(aiChatPlugin.getId()).toBe('ai-chat');
    expect(aiChatPlugin.routes.root).toBe(rootRouteRef);
  });

  it('brings a factory for each of its APIs, with only the core APIs as dependencies', () => {
    const factories = [...aiChatPlugin.getApis()].map(item => [
      item.api.id,
      Object.values(item.deps).map(ref => (ref as { id: string }).id),
    ]);
    expect(factories).toEqual([
      [
        aiChatApiRef.id,
        [
          discoveryApiRef.id,
          fetchApiRef.id,
          configApiRef.id,
          appLanguageApiRef.id,
        ],
      ],
      [aiChatPanelApiRef.id, []],
      [aiChatPageContextApiRef.id, []],
      [aiChatToolResultsApiRef.id, []],
      [aiChatReferenceSourcesApiRef.id, []],
    ]);
  });

  it('talks to the chat backend that discovery names, with the fetch of the app', async () => {
    const fetch = jest.fn().mockResolvedValue(jsonResponse({ items: [] }));
    const getBaseUrl = jest
      .fn()
      .mockResolvedValue('https://backstage.example.com/api/ai-chat');
    const api = apiOf<AiChatApi>(aiChatApiRef.id, {
      discoveryApi: { getBaseUrl },
      fetchApi: { fetch },
      configApi: new MockConfigApi({}),
    });

    await api.listToolsets();

    expect(getBaseUrl).toHaveBeenCalledWith('ai-chat');
    expect(fetch.mock.calls[0][0]).toBe(
      'https://backstage.example.com/api/ai-chat/toolsets',
    );
  });

  it('makes the panel, page context, tool result and reference source APIs', () => {
    const panel = apiOf<AiChatPanelApi>(aiChatPanelApiRef.id);
    expect(() => panel.open()).not.toThrow();
    expect(() => panel.close()).not.toThrow();

    const pageContext = apiOf<AiChatPageContextApi>(aiChatPageContextApiRef.id);
    expect(pageContext.getCurrent()).toBeUndefined();

    const toolResults = apiOf<AiChatToolResultsApi>(aiChatToolResultsApiRef.id);
    expect(toolResults.getComponent('diagram:render-excalidraw')).toBeDefined();
    expect(toolResults.getComponent('example:unknown')).toBeUndefined();

    const sources = apiOf<AiChatReferenceSourcesApi>(
      aiChatReferenceSourcesApiRef.id,
    );
    expect(sources.getSources()).toEqual([]);
  });

  it('mounts the chat page on a route of the app', async () => {
    await renderInTestApp(
      <TestApiProvider apis={[[aiChatApiRef, mockApi()]]}>
        <Routes>
          <Route path="/assistant/*" element={<AiChatPage />} />
        </Routes>
      </TestApiProvider>,
      { routeEntries: ['/assistant'] },
    );

    expect(
      await screen.findByLabelText('Message', {}, { timeout: 10_000 }),
    ).toBeInTheDocument();
  }, 15_000);

  it('mounts the entity page content for the current entity', async () => {
    const api = mockApi({
      listSessions: jest
        .fn()
        .mockResolvedValue([{ ...session, title: 'About payments' }]),
    });
    await renderInTestApp(
      <TestApiProvider apis={[[aiChatApiRef, api]]}>
        <EntityProvider entity={entity}>
          <EntityAiChatContent />
        </EntityProvider>
      </TestApiProvider>,
      { mountedRoutes: { '/ai-chat': rootRouteRef } },
    );

    expect(
      await screen.findByText('About payments', {}, { timeout: 10_000 }),
    ).toBeInTheDocument();
    expect(api.listSessions).toHaveBeenCalledWith(
      expect.objectContaining({ entityRef: 'component:default/payments' }),
    );
  }, 15_000);

  it('mounts the side panel with the panel API of the plugin', async () => {
    await renderInTestApp(
      <TestApiProvider
        apis={[
          [aiChatApiRef, mockApi()],
          [aiChatPanelApiRef, apiOf<AiChatPanelApi>(aiChatPanelApiRef.id)],
        ]}
      >
        <AiChatPanel />
      </TestApiProvider>,
      {
        routeEntries: ['/catalog'],
        mountedRoutes: { '/ai-chat': rootRouteRef },
      },
    );

    expect(
      await screen.findByRole('button', { name: 'Open AI chat' }),
    ).toBeInTheDocument();
  });
});
