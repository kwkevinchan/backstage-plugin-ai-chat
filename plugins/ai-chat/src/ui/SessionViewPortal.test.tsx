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

import { ReactNode } from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { configApiRef } from '@backstage/core-plugin-api';
import {
  appTreeApiRef,
  coreExtensionData,
} from '@backstage/frontend-plugin-api';
import {
  MockConfigApi,
  renderInTestApp,
  TestApiProvider,
} from '@backstage/test-utils';
import {
  detail,
  insertedItem,
  items,
  mockApi,
  openStream,
  run,
  streamResponse,
  user,
} from '../testData';
import { SessionView } from './SessionView';

const SIDEBAR = (
  <nav>
    <a href="/docs">Docs</a>
    <a href="/catalog">Catalog</a>
  </nav>
);

const PORTAL = {
  title: 'Example Portal',
  pages: [
    { title: 'Catalog', path: '/catalog' },
    { title: 'Docs', path: '/docs' },
  ],
};

async function open(options: {
  api: ReturnType<typeof mockApi>;
  detail?: ReturnType<typeof detail>;
  sidebar?: ReactNode;
  apis?: Array<readonly [never, never]>;
  firstMessage?: string;
}) {
  const config = new MockConfigApi({ app: { title: 'Example Portal' } });
  await renderInTestApp(
    <TestApiProvider
      apis={[[configApiRef as never, config as never], ...(options.apis ?? [])]}
    >
      {options.sidebar}
      <SessionView
        api={options.api}
        detail={options.detail ?? detail()}
        toolsets={[]}
        firstMessage={options.firstMessage}
      />
    </TestApiProvider>,
    { routeEntries: ['/ai-chat/s-1'] },
  );
}

const sendingApi = () =>
  mockApi({
    sendMessage: jest.fn(async () =>
      streamResponse([
        { type: 'start', messageId: 'run_r-2' },
        { type: 'finish', finishReason: 'stop' },
      ]),
    ),
  });

describe('SessionView portal summary', () => {
  it('goes with a new message', async () => {
    const api = sendingApi();
    await open({ api, sidebar: SIDEBAR });

    await userEvent.type(screen.getByLabelText('Message'), 'hello{Enter}');

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.sendMessage.mock.calls[0][1]).toEqual({
      text: 'hello',
      portal: PORTAL,
    });
  });

  it('goes with the first message of a new session', async () => {
    const api = sendingApi();
    await open({ api, sidebar: SIDEBAR, firstMessage: 'first' });

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.sendMessage.mock.calls[0][1]).toMatchObject({
      text: 'first',
      portal: PORTAL,
    });
  });

  it('goes with a message that is added to the running run', async () => {
    const api = mockApi({
      follow: jest.fn().mockResolvedValue(openStream().response),
      insertMessage: jest.fn().mockResolvedValue(insertedItem(2, 'also this')),
    });
    await open({
      api,
      sidebar: SIDEBAR,
      detail: detail({ run: run('running'), items: items(user('start')) }),
    });

    await userEvent.type(screen.getByLabelText('Message'), 'also this{Enter}');

    await waitFor(() => expect(api.insertMessage).toHaveBeenCalledTimes(1));
    expect(api.insertMessage.mock.calls[0].slice(0, 3)).toEqual([
      's-1',
      'r-1',
      { text: 'also this', portal: PORTAL },
    ]);
  });

  it('is left out when the app shows no pages', async () => {
    const api = sendingApi();
    await open({ api });

    await userEvent.type(screen.getByLabelText('Message'), 'hello{Enter}');

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.sendMessage.mock.calls[0][1]).toEqual({ text: 'hello' });
  });

  it('is read from the app tree, not the sidebar, in the new frontend system', async () => {
    const data = new Map<string, string>([
      [coreExtensionData.routePath.id, '/api-docs'],
      [coreExtensionData.title.id, 'APIs'],
    ]);
    const node = {
      spec: { id: 'page:api-docs', plugin: { pluginId: 'api-docs' } },
      edges: {},
      instance: { getData: (ref: { id: string }) => data.get(ref.id) },
    };
    const appTreeApi = {
      getTree: () => ({ tree: { nodes: new Map([[node.spec.id, node]]) } }),
    };
    const api = sendingApi();
    await open({
      api,
      sidebar: SIDEBAR,
      apis: [[appTreeApiRef as never, appTreeApi as never]],
    });

    await userEvent.type(screen.getByLabelText('Message'), 'hello{Enter}');

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.sendMessage.mock.calls[0][1]).toEqual({
      text: 'hello',
      portal: {
        title: 'Example Portal',
        plugins: [{ id: 'api-docs' }],
        pages: [{ title: 'APIs', path: '/api-docs', plugin: 'api-docs' }],
        entityTabs: [],
      },
    });
  });

  it('does not stop the message when the app tree cannot be read', async () => {
    const appTreeApi = {
      getTree: () => {
        throw new Error('not ready');
      },
    };
    const api = sendingApi();
    await open({
      api,
      sidebar: SIDEBAR,
      apis: [[appTreeApiRef as never, appTreeApi as never]],
    });

    await userEvent.type(screen.getByLabelText('Message'), 'hello{Enter}');

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.sendMessage.mock.calls[0][1]).toEqual({ text: 'hello' });
  });
});
