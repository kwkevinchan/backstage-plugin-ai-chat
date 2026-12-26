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

import { useState } from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import {
  aiChatPageContextApiRef,
  useAiChatPageContext,
  type PageContextContribution,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { createAiChatPageContextStore } from '../application/pageContextStore';
import {
  call,
  detail,
  items,
  mockApi,
  run,
  streamResponse,
  user,
} from '../testData';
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

  it('evaluates lazy useAiChatPageContext callback only on Send, overrides route rules, and skips full DOM scan when data is provided', async () => {
    document.title = 'Deploy Wizard';
    const pageContextStore = createAiChatPageContextStore();
    const evaluateHook = jest.fn();

    function WizardHost() {
      const [draft, setDraft] = useState('initial');
      useAiChatPageContext(() => {
        evaluateHook(draft);
        const cyclic: Record<string, unknown> = { draft, raw: 'ok\u0000nul' };
        cyclic.self = cyclic;
        return {
          label: 'Custom Deploy Wizard',
          entityRef: 'component:default/checkout',
          params: { env: 'override-stage', step: '2' },
          actions: ['acme:deploy-wizard'],
          data: cyclic as PageContextContribution['data'],
        };
      });
      return (
        <main>
          <h1>Wizard</h1>
          <button type="button" onClick={() => setDraft('updated-draft')}>
            Update draft
          </button>
          <div role="alert">Missing canary percentage</div>
          <p>Large main body skipped in lightweight mode</p>
        </main>
      );
    }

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
              queryParams: ['env'],
              actions: ['acme:get-deploy'],
            },
          ],
        },
      })),
      listSessionTools: jest.fn(async () => []),
      sendMessage: jest.fn(async () => replyStream('Reviewed wizard draft')),
    });

    await renderInTestApp(
      <TestApiProvider apis={[[aiChatPageContextApiRef, pageContextStore]]}>
        <div>
          <WizardHost />
          <aside data-ai-chat-root="true">
            <SessionView
              api={api}
              detail={detail()}
              toolsets={[]}
              page={{ path: '/acme/deploys/42' }}
            />
          </aside>
        </div>
      </TestApiProvider>,
      { routeEntries: ['/acme/deploys/42?env=prod'] },
    );

    await waitFor(() => {
      expect(api.getInputConfig).toHaveBeenCalled();
      expect(api.listSessionTools).toHaveBeenCalled();
    });

    // Update component state before sending: lazy callback must NOT run on render or state change.
    await userEvent.click(screen.getByRole('button', { name: 'Update draft' }));
    expect(evaluateHook).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText('Message'), 'Validate my draft');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(evaluateHook).toHaveBeenCalledTimes(1);
    expect(evaluateHook).toHaveBeenCalledWith('updated-draft');

    const [, sent] = (api.sendMessage as jest.Mock).mock.calls[0];
    expect(sent.page).toEqual({
      path: '/acme/deploys/42',
      entityRef: 'component:default/checkout',
      title: 'Deploy Wizard',
      label: 'Custom Deploy Wizard',
      params: { env: 'override-stage', step: '2' },
      actions: ['acme:deploy-wizard'],
      alerts: ['Missing canary percentage'],
      data: { draft: 'updated-draft', raw: 'oknul', self: '[circular]' },
    });
    expect(sent.page.snapshot).toBeUndefined();
  });

  it('falls back to full DOM snapshot when hook overrides actions with unavailable tools and provides no data', async () => {
    document.title = 'Custom Inspector';
    const pageContextStore = createAiChatPageContextStore();

    function InspectorHost() {
      useAiChatPageContext({
        label: 'Custom Inspector',
        params: { view: 'diff' },
        actions: ['acme:unavailable-tool'],
      });
      return (
        <main>
          <h1>Inspector</h1>
          <p>Fallback inspector details</p>
        </main>
      );
    }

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
      listSessionTools: jest.fn(async () => [
        {
          id: 'catalog:get-catalog-entity',
          description: 'Read entity',
          readOnly: true,
        },
      ]),
      sendMessage: jest.fn(async () => replyStream('Read fallback')),
    });

    await renderInTestApp(
      <TestApiProvider apis={[[aiChatPageContextApiRef, pageContextStore]]}>
        <div>
          <InspectorHost />
          <aside data-ai-chat-root="true">
            <SessionView
              api={api}
              detail={detail()}
              toolsets={[]}
              page={{ path: '/catalog/default/component/payments' }}
            />
          </aside>
        </div>
      </TestApiProvider>,
      { routeEntries: ['/catalog/default/component/payments'] },
    );

    await waitFor(() => {
      expect(api.getInputConfig).toHaveBeenCalled();
      expect(api.listSessionTools).toHaveBeenCalled();
    });

    await userEvent.type(screen.getByLabelText('Message'), 'Explain this diff');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    const [, sent] = (api.sendMessage as jest.Mock).mock.calls[0];
    expect(sent.page.label).toBe('Custom Inspector');
    expect(sent.page.params).toEqual({ view: 'diff' });
    expect(sent.page.actions).toEqual(['acme:unavailable-tool']);
    expect(sent.page.snapshot).toContain('Fallback inspector details');
  });

  it('captures fresh DOM and plugin hook context when approving read_current_page on a target page, and omits page on /ai-chat', async () => {
    document.title = 'Live Deploy Status';
    const pageContextStore = createAiChatPageContextStore();

    function StatusHost() {
      useAiChatPageContext(() => ({
        label: 'Live Deploy 99',
        data: { phase: 'canary', progress: 80 },
      }));
      return (
        <main>
          <h1>Deploy 99</h1>
          <div role="alert">Canary error rate spiked to 5%</div>
        </main>
      );
    }

    const waitingDetail = detail({
      run: run('waiting_approval'),
      awaitingDecision: ['rcp-1'],
      items: items(
        user('Did the deploy recover?'),
        call('rcp-1', 'read_current_page', {
          reason: 'Check updated canary metrics',
        }),
      ),
    });

    const apiTarget = mockApi({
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
      decide: jest.fn(async () => replyStream('Saw canary 5% alert')),
    });

    const targetView = await renderInTestApp(
      <TestApiProvider apis={[[aiChatPageContextApiRef, pageContextStore]]}>
        <div>
          <StatusHost />
          <aside data-ai-chat-root="true">
            <SessionView
              api={apiTarget}
              detail={waitingDetail}
              toolsets={[]}
              page={{ path: '/acme/deploys/99' }}
            />
          </aside>
        </div>
      </TestApiProvider>,
      { routeEntries: ['/acme/deploys/99'] },
    );

    await waitFor(() => expect(apiTarget.getInputConfig).toHaveBeenCalled());
    expect(
      screen.getByText(
        'Allow AI to read the content of the page you are currently viewing.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Reason: Check updated canary metrics'),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(apiTarget.decide).toHaveBeenCalledTimes(1));
    const [, callId, req] = (apiTarget.decide as jest.Mock).mock.calls[0];
    expect(callId).toBe('rcp-1');
    expect(req.approved).toBe(true);
    expect(req.page).toEqual(
      expect.objectContaining({
        path: '/acme/deploys/99',
        title: 'Live Deploy Status',
        label: 'Live Deploy 99',
        data: { phase: 'canary', progress: 80 },
      }),
    );
    expect(req.page.snapshot).toContain('Canary error rate spiked to 5%');
    expect(req.page.alerts).toBeUndefined();
    expect(req.page.dialogs).toBeUndefined();
    targetView.unmount();

    // Guardrail 3: on /ai-chat route, clicking Allow omits page and never captures AI Chat DOM.
    const apiChatRoot = mockApi({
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
      decide: jest.fn(async () => replyStream('Not on a target page')),
    });

    await renderInTestApp(
      <div data-ai-chat-root="true">
        <SessionView api={apiChatRoot} detail={waitingDetail} toolsets={[]} />
      </div>,
      { routeEntries: ['/ai-chat/s-1'] },
    );

    await waitFor(() => expect(apiChatRoot.getInputConfig).toHaveBeenCalled());
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(apiChatRoot.decide).toHaveBeenCalledTimes(1));
    const [, , chatRootReq] = (apiChatRoot.decide as jest.Mock).mock.calls[0];
    expect(chatRootReq).toEqual({ approved: true });
  });

  it('approves read_current_page with the allowed query parameters, overridden by the hook, and a full snapshot', async () => {
    document.title = 'Deploy 42';
    const pageContextStore = createAiChatPageContextStore();
    function DeployHost() {
      useAiChatPageContext({
        entityRef: 'component:default/checkout',
        params: { env: 'stage', step: '2' },
        actions: ['acme:get-deploy'],
      });
      return (
        <main>
          <p>Canary at 5 percent</p>
        </main>
      );
    }
    const api = mockApi({
      listSessionTools: jest.fn(async () => [
        { id: 'acme:get-deploy', description: 'Read', readOnly: true },
      ]),
      decide: jest.fn(async () => replyStream('Read it')),
    });
    const inputConfig = {
      ...(await api.getInputConfig()),
      pageSnapshot: { enabled: true, maxChars: 6000 },
      pageContext: {
        routes: [
          {
            path: '/acme/deploys/:id',
            queryParams: ['env', 'region'],
            actions: ['acme:get-deploy'],
          },
        ],
      },
    };

    await renderInTestApp(
      <TestApiProvider apis={[[aiChatPageContextApiRef, pageContextStore]]}>
        <div>
          <DeployHost />
          <aside data-ai-chat-root="true">
            <SessionView
              api={api}
              detail={detail({
                run: run('waiting_approval'),
                awaitingDecision: ['rcp-1'],
                items: items(user('look'), call('rcp-1', 'read_current_page')),
              })}
              toolsets={[]}
              inputConfig={inputConfig}
              page={{ path: '/acme/deploys/42' }}
            />
          </aside>
        </div>
      </TestApiProvider>,
      {
        routeEntries: ['/acme/deploys/42?env=prod&region=eu&token=secret'],
      },
    );
    await waitFor(() => expect(api.listSessionTools).toHaveBeenCalled());

    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));

    await waitFor(() => expect(api.decide).toHaveBeenCalledTimes(1));
    // A decision has no `actions`, and is a full snapshot even though a tool
    // of the page is available.
    expect((api.decide as jest.Mock).mock.calls[0][2]).toEqual({
      approved: true,
      page: {
        path: '/acme/deploys/42',
        entityRef: 'component:default/checkout',
        title: 'Deploy 42',
        params: { env: 'stage', region: 'eu', step: '2' },
        snapshot: expect.stringContaining('Canary at 5 percent'),
      },
    });
  });
});
