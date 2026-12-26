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

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderInTestApp } from '@backstage/test-utils';
import { detail, mockApi, streamResponse } from '../testData';
import { SessionView } from './SessionView';

const replyStream = (text: string) =>
  streamResponse([
    { type: 'start', messageId: 'run_r-1' },
    { type: 'text-start', id: 't-1' },
    { type: 'text-delta', id: 't-1', delta: text },
    { type: 'text-end', id: 't-1' },
    { type: 'finish' },
  ]);

describe('SessionView current page snapshot capture', () => {
  beforeEach(() => {
    document.title = '';
  });

  it('captures current page title and visible snapshot at send time on non-chat pages while excluding AI Chat UI', async () => {
    document.title = 'Payments — Temporal Workflow';
    const api = mockApi({
      getInputConfig: jest.fn(async () => ({
        images: {
          enabled: false,
          mediaTypes: [],
          maxPerMessage: 4,
          maxBytes: 5_000_000,
          maxBytesPerInput: 20_000_000,
          maxPendingPerSession: 12,
        },
        insertMaxPerRun: 5,
        queueMaxMessages: 5,
        references: { maxPerMessage: 5, maxTextLength: 4000 },
        pageSnapshot: { enabled: true, maxChars: 6000 },
      })),
      sendMessage: jest.fn(async () => replyStream('Checked error')),
    });

    await renderInTestApp(
      <div>
        <main>
          <h1>Workflow wf-123</h1>
          <div role="alert">Activity chargeCard failed: HTTP 503</div>
        </main>
        <aside data-ai-chat-root="true">
          <SessionView
            api={api}
            detail={detail()}
            toolsets={[]}
            page={{ path: '/temporal/workflows/wf-123' }}
          />
        </aside>
      </div>,
      { routeEntries: ['/temporal/workflows/wf-123'] },
    );

    await waitFor(() => expect(api.getInputConfig).toHaveBeenCalled());

    const input = screen.getByLabelText('Message');
    await userEvent.type(input, 'Why did this fail?');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    const [, sent] = (api.sendMessage as jest.Mock).mock.calls[0];
    expect(sent.page).toEqual(
      expect.objectContaining({
        path: '/temporal/workflows/wf-123',
        title: 'Payments — Temporal Workflow',
      }),
    );
    expect(sent.page.snapshot).toContain(
      'Activity chargeCard failed: HTTP 503',
    );
    expect(sent.page.snapshot).not.toContain('Why did this fail?');
  });

  it('omits page snapshot when aiChat.input.pageSnapshot.enabled is false', async () => {
    document.title = 'Catalog Component';
    const api = mockApi({
      getInputConfig: jest.fn(async () => ({
        images: {
          enabled: false,
          mediaTypes: [],
          maxPerMessage: 4,
          maxBytes: 5_000_000,
          maxBytesPerInput: 20_000_000,
          maxPendingPerSession: 12,
        },
        insertMaxPerRun: 5,
        queueMaxMessages: 5,
        references: { maxPerMessage: 5, maxTextLength: 4000 },
        pageSnapshot: { enabled: false, maxChars: 6000 },
      })),
      sendMessage: jest.fn(async () => replyStream('Done')),
    });

    await renderInTestApp(
      <div>
        <main>
          <h1>Payments Service</h1>
          <div role="alert">Sensitive banner text</div>
        </main>
        <aside data-ai-chat-root="true">
          <SessionView
            api={api}
            detail={detail()}
            toolsets={[]}
            page={{ path: '/catalog/default/component/payments' }}
          />
        </aside>
      </div>,
      { routeEntries: ['/catalog/default/component/payments'] },
    );

    // Wait for inputConfig to resolve before sending.
    await waitFor(() => expect(api.getInputConfig).toHaveBeenCalled());

    await userEvent.type(screen.getByLabelText('Message'), 'hello');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    const [, sent] = (api.sendMessage as jest.Mock).mock.calls[0];
    expect(sent.page).toEqual({ path: '/catalog/default/component/payments' });
    expect(sent.page).not.toHaveProperty('snapshot');
  });

  it('does not attach page or snapshot on /ai-chat routes', async () => {
    document.title = 'AI Chat';
    const api = mockApi({
      getInputConfig: jest.fn(async () => ({
        images: {
          enabled: false,
          mediaTypes: [],
          maxPerMessage: 4,
          maxBytes: 5_000_000,
          maxBytesPerInput: 20_000_000,
          maxPendingPerSession: 12,
        },
        insertMaxPerRun: 5,
        queueMaxMessages: 5,
        references: { maxPerMessage: 5, maxTextLength: 4000 },
        pageSnapshot: { enabled: true, maxChars: 6000 },
      })),
      sendMessage: jest.fn(async () => replyStream('Hi')),
    });

    await renderInTestApp(
      <div>
        <main>
          <h1>Some heading</h1>
        </main>
        <div data-ai-chat-root="true">
          <SessionView api={api} detail={detail()} toolsets={[]} />
        </div>
      </div>,
      { routeEntries: ['/ai-chat/s-1'] },
    );

    await waitFor(() => expect(api.getInputConfig).toHaveBeenCalled());
    await userEvent.type(screen.getByLabelText('Message'), 'hello');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    const [, sent] = (api.sendMessage as jest.Mock).mock.calls[0];
    expect(sent.page).toBeUndefined();
  });

  it('omits page and snapshot after the user removes the Page chip', async () => {
    document.title = 'TechDocs';
    const api = mockApi({
      getInputConfig: jest.fn(async () => ({
        images: {
          enabled: false,
          mediaTypes: [],
          maxPerMessage: 4,
          maxBytes: 5_000_000,
          maxBytesPerInput: 20_000_000,
          maxPendingPerSession: 12,
        },
        insertMaxPerRun: 5,
        queueMaxMessages: 5,
        references: { maxPerMessage: 5, maxTextLength: 4000 },
        pageSnapshot: { enabled: true, maxChars: 6000 },
      })),
      sendMessage: jest.fn(async () => replyStream('Ok')),
    });

    await renderInTestApp(
      <div>
        <main>
          <h1>Runbook</h1>
          <p>Visible runbook details</p>
        </main>
        <aside data-ai-chat-root="true">
          <SessionView
            api={api}
            detail={detail()}
            toolsets={[]}
            page={{ path: '/docs/default/component/payments' }}
          />
        </aside>
      </div>,
      { routeEntries: ['/docs/default/component/payments'] },
    );

    await waitFor(() => expect(api.getInputConfig).toHaveBeenCalled());
    await userEvent.click(
      screen.getByRole('button', { name: /Leave out the current page/i }),
    );
    await userEvent.type(screen.getByLabelText('Message'), 'no page please');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    const [, sent] = (api.sendMessage as jest.Mock).mock.calls[0];
    expect(sent.page).toBeUndefined();
  });

  it('skips full DOM scan and forwards only whitelisted queryParams when a matched route action is available in session tools', async () => {
    document.title = 'Acme Deploy 42';
    const api = mockApi({
      getInputConfig: jest.fn(async () => ({
        images: {
          enabled: false,
          mediaTypes: [],
          maxPerMessage: 4,
          maxBytes: 5_000_000,
          maxBytesPerInput: 20_000_000,
          maxPendingPerSession: 12,
        },
        insertMaxPerRun: 5,
        queueMaxMessages: 5,
        references: { maxPerMessage: 5, maxTextLength: 4000 },
        pageSnapshot: { enabled: true, maxChars: 6000 },
        pageContext: {
          routes: [
            {
              path: '/acme/deploys/:id',
              label: 'Deploy :id',
              queryParams: ['env', 'tab', 'bad'],
              actions: ['acme:get-deploy'],
            },
          ],
        },
      })),
      listSessionTools: jest.fn(async () => [
        {
          id: 'acme:get-deploy',
          description: 'Inspect an Acme deployment',
          readOnly: true,
        },
      ]),
      sendMessage: jest.fn(async () => replyStream('Investigating deploy 42')),
    });

    await renderInTestApp(
      <div>
        <main>
          <h1>Deploy 42</h1>
          <div role="alert">Rollout failed: CrashLoopBackOff</div>
          <p>
            Large main body content that should be skipped in lightweight mode
          </p>
        </main>
        <div role="dialog">Error details dialog</div>
        <aside data-ai-chat-root="true">
          <SessionView
            api={api}
            detail={detail()}
            toolsets={[]}
            page={{ path: '/acme/deploys/42' }}
          />
        </aside>
      </div>,
      {
        routeEntries: [
          '/acme/deploys/42?env=prod&tab=logs&bad=a%00b&token=secret123',
        ],
      },
    );

    await waitFor(() => {
      expect(api.getInputConfig).toHaveBeenCalled();
      expect(api.listSessionTools).toHaveBeenCalled();
    });

    await userEvent.type(screen.getByLabelText('Message'), 'Why did it crash?');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    const [, sent] = (api.sendMessage as jest.Mock).mock.calls[0];
    expect(sent.page).toEqual({
      path: '/acme/deploys/42',
      title: 'Acme Deploy 42',
      params: { env: 'prod', tab: 'logs' },
      alerts: ['Rollout failed: CrashLoopBackOff'],
      dialogs: ['Error details dialog'],
    });
    expect(sent.page.snapshot).toBeUndefined();
    expect(sent.page.params).not.toHaveProperty('token');
    expect(sent.page.params).not.toHaveProperty('bad');
  });

  it('falls back to full DOM snapshot when none of the matched route actions are available in session tools', async () => {
    document.title = 'Payments — Catalog';
    const api = mockApi({
      getInputConfig: jest.fn(async () => ({
        images: {
          enabled: false,
          mediaTypes: [],
          maxPerMessage: 4,
          maxBytes: 5_000_000,
          maxBytesPerInput: 20_000_000,
          maxPendingPerSession: 12,
        },
        insertMaxPerRun: 5,
        queueMaxMessages: 5,
        references: { maxPerMessage: 5, maxTextLength: 4000 },
        pageSnapshot: { enabled: true, maxChars: 6000 },
      })),
      listSessionTools: jest.fn(async () => []),
      sendMessage: jest.fn(async () => replyStream('Read from snapshot')),
    });

    await renderInTestApp(
      <div>
        <main>
          <h1>Payments Service</h1>
          <p>Fallback paragraph text</p>
        </main>
        <aside data-ai-chat-root="true">
          <SessionView
            api={api}
            detail={detail()}
            toolsets={[]}
            page={{
              path: '/catalog/default/component/payments',
              entityRef: 'component:default/payments',
            }}
          />
        </aside>
      </div>,
      { routeEntries: ['/catalog/default/component/payments'] },
    );

    await waitFor(() => {
      expect(api.getInputConfig).toHaveBeenCalled();
      expect(api.listSessionTools).toHaveBeenCalled();
    });

    await userEvent.type(
      screen.getByLabelText('Message'),
      'What is this page?',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    const [, sent] = (api.sendMessage as jest.Mock).mock.calls[0];
    expect(sent.page.snapshot).toContain('Fallback paragraph text');
    expect(sent.page.alerts).toBeUndefined();
  });
});
