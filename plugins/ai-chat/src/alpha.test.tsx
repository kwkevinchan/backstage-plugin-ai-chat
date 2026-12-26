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

import { useEffect, useState } from 'react';
import { screen } from '@testing-library/react';
import {
  ApiBlueprint,
  AppRootElementBlueprint,
  appTreeApiRef,
  coreExtensionData,
  createFrontendModule,
  useApi,
} from '@backstage/frontend-plugin-api';
import {
  createExtensionTester,
  renderTestApp,
} from '@backstage/frontend-test-utils';
import { EntityContentBlueprint } from '@backstage/plugin-catalog-react/alpha';
import type {
  AiChatReferenceSourcesApi,
  AiChatToolResultsApi,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import {
  AiChatReferenceSourceBlueprint,
  AiChatToolResultBlueprint,
  asyncTaskToolResultBlueprints,
} from '@kwkevinchan/backstage-plugin-ai-chat-react/alpha';
import { aiChatApiRef } from './api';
import { signalApiRef } from './application/signals';
import aiChatPlugin from './alpha';
import { mockApi } from './testData';

function PluginInfoProbe({ nodeId }: { nodeId: string }) {
  const appTreeApi = useApi(appTreeApiRef);
  const [packageName, setPackageName] = useState<string>();
  useEffect(() => {
    let cancelled = false;
    const plugin = appTreeApi.getTree().tree.nodes.get(nodeId)?.spec.plugin;
    void plugin?.info().then(
      info => {
        if (!cancelled) setPackageName(info.packageName);
      },
      err => {
        if (!cancelled) setPackageName(`error: ${err}`);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [appTreeApi, nodeId]);
  return packageName ? (
    <span data-testid="plugin-pkg">{packageName}</span>
  ) : null;
}

describe('ai-chat (new frontend system)', () => {
  it('exports a frontend plugin with title and icon', () => {
    expect(aiChatPlugin.id).toBe('ai-chat');
    expect(aiChatPlugin.title).toBe('AI chat');
    expect(aiChatPlugin.icon).toBeTruthy();
  });

  it('renders the AI chat page and resolves package info inside a test app', async () => {
    renderTestApp({
      features: [aiChatPlugin],
      extensions: [
        AppRootElementBlueprint.make({
          name: 'info-probe',
          params: { element: <PluginInfoProbe nodeId="page:ai-chat" /> },
        }),
      ],
      apis: [[aiChatApiRef, mockApi()]],
      initialRouteEntries: ['/ai-chat'],
    });
    expect(
      await screen.findByLabelText(
        'Message',
        { exact: true },
        { timeout: 10_000 },
      ),
    ).toBeInTheDocument();
    expect(await screen.findByTestId('plugin-pkg')).toHaveTextContent(
      '@kwkevinchan/backstage-plugin-ai-chat',
    );
  }, 15_000);

  it('starts cleanly without Signals plugin and with asyncTaskToolResultBlueprints registered', async () => {
    const progressCardModule = createFrontendModule({
      pluginId: 'ai-chat',
      extensions: asyncTaskToolResultBlueprints(['temporal:start-workflow']),
    });
    renderTestApp({
      features: [aiChatPlugin, progressCardModule],
      apis: [[aiChatApiRef, mockApi()]],
      initialRouteEntries: ['/ai-chat'],
    });
    expect(
      await screen.findByLabelText(
        'Message',
        { exact: true },
        { timeout: 10_000 },
      ),
    ).toBeInTheDocument();
  }, 15_000);

  it('degrades to polling instead of crashing when signalApiRef throws on subscribe', async () => {
    const brokenSignals = {
      subscribe: () => {
        throw new Error('signals backend unavailable');
      },
    };
    renderTestApp({
      features: [aiChatPlugin],
      apis: [
        [aiChatApiRef, mockApi()],
        [signalApiRef, brokenSignals],
      ],
      initialRouteEntries: ['/ai-chat'],
    });
    expect(
      await screen.findByLabelText(
        'Message',
        { exact: true },
        { timeout: 10_000 },
      ),
    ).toBeInTheDocument();
  }, 15_000);

  it('adds the chat page with a title and icon for the sidebar', () => {
    const tester = createExtensionTester(
      aiChatPlugin.getExtension('page:ai-chat'),
    );
    expect(tester.get(coreExtensionData.routePath)).toBe('/ai-chat');
    expect(tester.get(coreExtensionData.title)).toBe('AI chat');
    expect(tester.get(coreExtensionData.icon)).toBeTruthy();
  });

  it('adds the API of the chat backend and the side panel API', () => {
    expect(aiChatPlugin.getExtension('api:ai-chat')).toBeDefined();
    expect(aiChatPlugin.getExtension('api:ai-chat/panel')).toBeDefined();
    expect(aiChatPlugin.getExtension('api:ai-chat/tool-results')).toBeDefined();
    expect(
      aiChatPlugin.getExtension('api:ai-chat/reference-sources'),
    ).toBeDefined();
  });

  it('collects the sources of AiChatReferenceSourceBlueprint in order, the first one for an id wins', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const Docs = () => null;
    const Later = () => null;
    const Template = () => null;
    const tester = createExtensionTester(
      aiChatPlugin.getExtension('api:ai-chat/reference-sources'),
    )
      .add(
        AiChatReferenceSourceBlueprint.make({
          name: 'docs',
          params: {
            id: 'docs-page',
            title: 'Documentation page',
            component: Docs,
          },
        }),
      )
      .add(
        AiChatReferenceSourceBlueprint.make({
          name: 'later',
          params: { id: 'docs-page', title: 'Again', component: Later },
        }),
      )
      .add(
        AiChatReferenceSourceBlueprint.make({
          name: 'template',
          params: { id: 'template', title: 'Template', component: Template },
        }),
      );
    const factory = tester.get(ApiBlueprint.dataRefs.factory);
    const api = factory.factory({}) as AiChatReferenceSourcesApi;
    expect(api.getSources()).toEqual([
      { id: 'docs-page', title: 'Documentation page', component: Docs },
      { id: 'template', title: 'Template', component: Template },
    ]);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('docs-page is registered already'),
    );
    warn.mockRestore();
  });

  it('collects the result components of AiChatToolResultBlueprint, the first one for an id wins', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const First = () => null;
    const Later = () => null;
    const Other = () => null;
    const tester = createExtensionTester(
      aiChatPlugin.getExtension('api:ai-chat/tool-results'),
    )
      .add(
        AiChatToolResultBlueprint.make({
          name: 'first',
          params: { actionId: 'example:list', component: First },
        }),
      )
      .add(
        AiChatToolResultBlueprint.make({
          name: 'later',
          params: { actionId: 'example:list', component: Later },
        }),
      )
      .add(
        AiChatToolResultBlueprint.make({
          name: 'other',
          params: {
            actionId: 'example:other',
            component: Other,
            pinResultOutsideSteps: true,
          },
        }),
      );
    const factory = tester.get(ApiBlueprint.dataRefs.factory);
    const api = factory.factory({}) as AiChatToolResultsApi;
    expect(api.getComponent('example:list')).toBe(First);
    expect(api.getComponent('example:other')).toBe(Other);
    expect(api.getResult?.('example:other')).toEqual({
      actionId: 'example:other',
      component: Other,
      pinResultOutsideSteps: true,
    });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('example:list is registered already'),
    );
    warn.mockRestore();
  });

  it('mounts the side panel at the app root', () => {
    const tester = createExtensionTester(
      aiChatPlugin.getExtension('app-root-element:ai-chat/panel'),
    );
    expect(tester.get(coreExtensionData.reactElement)).toBeTruthy();
  });

  it('adds the entity page AI chat tab', () => {
    const tester = createExtensionTester(
      aiChatPlugin.getExtension('entity-content:ai-chat/entity-ai-chat'),
    );
    expect(tester.get(coreExtensionData.routePath)).toBe('/ai-chat');
    expect(tester.get(EntityContentBlueprint.dataRefs.title)).toBe('AI chat');
  });

  it('lets an app override the page path', () => {
    const overridden = aiChatPlugin.withOverrides({
      extensions: [
        aiChatPlugin
          .getExtension('page:ai-chat')
          .override({ params: { path: '/assistant' } }),
      ],
    });
    const page = createExtensionTester(overridden.getExtension('page:ai-chat'));
    expect(page.get(coreExtensionData.routePath)).toBe('/assistant');
  });
});
