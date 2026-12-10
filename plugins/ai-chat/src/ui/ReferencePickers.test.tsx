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

import type { Entity } from '@backstage/catalog-model';
import { ConfigReader } from '@backstage/core-app-api';
import { configApiRef } from '@backstage/core-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import { catalogApiMock } from '@backstage/plugin-catalog-react/testUtils';
import { searchApiRef, type SearchApi } from '@backstage/plugin-search-react';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { detail, mockApi, streamResponse } from '../testData';
import { CatalogEntityPicker } from './CatalogEntityPicker';
import { SessionView } from './SessionView';

const mixedEntities: Entity[] = [
  {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'Component',
    metadata: { name: 'payments', namespace: 'default', title: 'Payments' },
    spec: {},
  },
  {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'System',
    metadata: { name: 'billing', namespace: 'default', title: 'Billing' },
    spec: {},
  },
  {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'User',
    metadata: { name: 'alice', namespace: 'default', title: 'Alice' },
    spec: {},
  },
  {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'Group',
    metadata: { name: 'team-a', namespace: 'default', title: 'Team A' },
    spec: {},
  },
  {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'Location',
    metadata: { name: 'catalog-root', namespace: 'default' },
    spec: {},
  },
];

describe('CatalogEntityPicker kind filtering', () => {
  it('defaults to core kinds (excluding User, Group, Location) and lets the user switch presets', async () => {
    const catalog = catalogApiMock({ entities: mixedEntities });
    const onAdd = jest.fn();
    const onClose = jest.fn();

    await renderInTestApp(
      <TestApiProvider apis={[[catalogApiRef, catalog]]}>
        <CatalogEntityPicker onAdd={onAdd} onClose={onClose} />
      </TestApiProvider>,
    );

    const list = await screen.findByRole('list', { name: 'Entities' });
    expect(within(list).getByText('Payments')).toBeInTheDocument();
    expect(within(list).getByText('Billing')).toBeInTheDocument();
    expect(within(list).queryByText('Alice')).not.toBeInTheDocument();
    expect(within(list).queryByText('Team A')).not.toBeInTheDocument();
    expect(within(list).queryByText('catalog-root')).not.toBeInTheDocument();

    // Switch to Group & User.
    await userEvent.click(screen.getByRole('button', { name: 'Group & User' }));
    await waitFor(() => expect(screen.getByText('Alice')).toBeInTheDocument());
    expect(screen.getByText('Team A')).toBeInTheDocument();
    expect(screen.queryByText('Payments')).not.toBeInTheDocument();

    // Switch to System.
    await userEvent.click(screen.getByRole('button', { name: 'System' }));
    await waitFor(() =>
      expect(screen.getByText('Billing')).toBeInTheDocument(),
    );
    expect(screen.queryByText('Payments')).not.toBeInTheDocument();
    expect(screen.queryByText('Alice')).not.toBeInTheDocument();

    // Switch to All.
    await userEvent.click(screen.getByRole('button', { name: 'All' }));
    await waitFor(() =>
      expect(screen.getByText('catalog-root')).toBeInTheDocument(),
    );
    expect(screen.getByText('Payments')).toBeInTheDocument();
    expect(screen.getByText('Alice')).toBeInTheDocument();
  });

  it('respects aiChat.input.references.defaultKinds from app-config', async () => {
    const catalog = catalogApiMock({ entities: mixedEntities });
    const config = new ConfigReader({
      aiChat: {
        input: {
          references: {
            defaultKinds: ['System'],
          },
        },
      },
    });

    await renderInTestApp(
      <TestApiProvider
        apis={[
          [catalogApiRef, catalog],
          [configApiRef, config],
        ]}
      >
        <CatalogEntityPicker onAdd={jest.fn()} onClose={jest.fn()} />
      </TestApiProvider>,
    );

    const list = await screen.findByRole('list', { name: 'Entities' });
    expect(within(list).getByText('Billing')).toBeInTheDocument();
    expect(within(list).queryByText('Payments')).not.toBeInTheDocument();
  });
});

describe('TechDocs reference source', () => {
  it('searches TechDocs via searchApiRef, attaches title/path/excerpt, and sends it with the message', async () => {
    const query = jest.fn<
      ReturnType<SearchApi['query']>,
      Parameters<SearchApi['query']>
    >(async () => ({
      results: [
        {
          type: 'techdocs',
          document: {
            title: 'Payments Runbook',
            location: '/docs/default/component/payments/runbook/',
            text: 'Restart the payments worker when queue depth exceeds 500.',
          },
        },
      ],
    }));

    const api = mockApi();
    api.sendMessage.mockResolvedValue(
      streamResponse([
        { type: 'start', messageId: 'run_r-2' },
        { type: 'finish', finishReason: 'stop' },
      ]),
    );

    await renderInTestApp(
      <TestApiProvider apis={[[searchApiRef, { query }]]}>
        <SessionView api={api} detail={detail()} toolsets={[]} />
      </TestApiProvider>,
      { routeEntries: ['/catalog/default/component/payments'] },
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Add reference' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'TechDocs page' }),
    );

    const dialog = screen.getByRole('dialog', { name: 'TechDocs page' });
    await userEvent.type(
      within(dialog).getByRole('searchbox', { name: 'Search TechDocs' }),
      'runbook',
    );
    await waitFor(() =>
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({ term: 'runbook', types: ['techdocs'] }),
        expect.anything(),
      ),
    );

    const list = await within(dialog).findByRole('list', { name: 'TechDocs' });
    await userEvent.click(
      within(list).getByRole('button', { name: /Payments Runbook/ }),
    );

    expect(
      screen.queryByRole('dialog', { name: 'TechDocs page' }),
    ).not.toBeInTheDocument();

    const box = screen.getByRole('list', { name: 'Sent with the message' });
    expect(within(box).getByText('Payments Runbook')).toBeInTheDocument();

    await userEvent.type(
      screen.getByLabelText('Message'),
      'summarize this{Enter}',
    );
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.sendMessage.mock.calls[0][1].references).toEqual([
      {
        kind: 'text',
        title: 'Payments Runbook',
        url: '/docs/default/component/payments/runbook/',
        text: expect.stringContaining(
          '/docs/default/component/payments/runbook/',
        ),
      },
    ]);
    expect(api.sendMessage.mock.calls[0][1].references?.[0]).toMatchObject({
      text: expect.stringContaining('Restart the payments worker'),
    });
  });

  it('omits TechDocs page from Add reference when searchApiRef is not installed', async () => {
    const api = mockApi();
    await renderInTestApp(
      <TestApiProvider apis={[]}>
        <SessionView api={api} detail={detail()} toolsets={[]} />
      </TestApiProvider>,
      { routeEntries: ['/catalog/default/component/payments'] },
    );

    await userEvent.click(
      screen.getByRole('button', { name: 'Add reference' }),
    );
    expect(
      await screen.findByRole('menuitem', { name: 'Current page' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('menuitem', { name: 'TechDocs page' }),
    ).not.toBeInTheDocument();
  });
});
