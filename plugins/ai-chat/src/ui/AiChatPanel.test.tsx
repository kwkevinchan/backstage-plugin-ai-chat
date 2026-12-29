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
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  identityApiRef,
  type BackstageUserIdentity,
  type IdentityApi,
} from '@backstage/core-plugin-api';
import {
  translationApiRef,
  type TranslationApi,
} from '@backstage/frontend-plugin-api';
import { renderInTestApp, TestApiProvider } from '@backstage/test-utils';
import {
  AiChatLauncher,
  aiChatPanelApiRef,
} from '@kwkevinchan/backstage-plugin-ai-chat-react';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { aiChatApiRef } from '../api';
import {
  ACTIVE_SESSION_STORAGE_KEY,
  createAiChatPanelStore,
} from '../application/panelStore';
import {
  answer as agentAnswer,
  detail,
  items,
  mockApi,
  session,
  streamResponse,
  user,
} from '../testData';
import { rootRouteRef } from '../routes';
import { AiChatPanel } from './AiChatPanel';
import { ChatPageContent } from './ChatPage';

function Navigation() {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <>
      <button type="button" onClick={() => navigate('/catalog')}>
        Catalog
      </button>
      <button type="button" onClick={() => navigate('/settings')}>
        Settings
      </button>
      <button type="button" onClick={() => navigate('/ai-chat')}>
        Full chat
      </button>
      <div data-testid="where">{`${location.pathname}${location.search}`}</div>
    </>
  );
}

function answer(text: string) {
  return streamResponse([
    { type: 'start', messageId: 'run_r-1' },
    { type: 'start-step' },
    { type: 'text-start', id: 't' },
    { type: 'text-delta', id: 't', delta: text },
    { type: 'text-end', id: 't' },
    { type: 'finish-step' },
    { type: 'finish', finishReason: 'stop' },
  ]);
}

async function renderPanel(
  api: ReturnType<typeof mockApi>,
  options: {
    entry?: string;
    launcher?: ReactNode;
    identityApi?: Partial<IdentityApi>;
    translationApi?: TranslationApi;
    mountedRoutes?: Record<string, typeof rootRouteRef>;
  } = {},
) {
  const panelApi = createAiChatPanelStore();
  const apis: Array<readonly [never, never]> = [
    [aiChatApiRef as never, api as never],
    [aiChatPanelApiRef as never, panelApi as never],
  ];
  if (options.identityApi) {
    apis.push([identityApiRef as never, options.identityApi as never]);
  }
  if (options.translationApi) {
    apis.push([translationApiRef as never, options.translationApi as never]);
  }
  const mountedChatPath = options.mountedRoutes
    ? Object.entries(options.mountedRoutes).find(
        ([, ref]) => ref === rootRouteRef,
      )?.[0]
    : undefined;
  const chatRoutePath =
    mountedChatPath === undefined
      ? '/ai-chat/*'
      : `${mountedChatPath.replace(/\/+$/, '')}/*`;
  const view = await renderInTestApp(
    <TestApiProvider apis={apis}>
      <Navigation />
      <Routes>
        <Route path="/catalog" element={<div>Catalog page</div>} />
        <Route path="/settings" element={<div>Settings page</div>} />
        <Route path={chatRoutePath} element={<ChatPageContent />} />
      </Routes>
      <AiChatPanel />
      {options.launcher}
    </TestApiProvider>,
    {
      routeEntries: [options.entry ?? '/catalog'],
      ...(options.mountedRoutes && { mountedRoutes: options.mountedRoutes }),
    },
  );
  return { panelApi, ...view };
}

beforeEach(() => {
  window.sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
});

describe('AiChatPanel', () => {
  it('keeps the open conversation mounted when the route changes', async () => {
    const api = mockApi();
    api.sendMessage.mockResolvedValue(answer('Hello from the model'));
    await renderPanel(api);

    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    await userEvent.type(screen.getByLabelText('Message'), 'hi{Enter}');

    expect(await screen.findByText('hi')).toBeInTheDocument();
    expect(await screen.findByText('Hello from the model')).toBeInTheDocument();
    const gets = api.getSession.mock.calls.length;
    const sends = api.sendMessage.mock.calls.length;
    expect(gets).toBeGreaterThan(0);
    expect(sends).toBe(1);

    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));

    expect(screen.getByTestId('where')).toHaveTextContent('/settings');
    expect(screen.queryByText('Catalog page')).not.toBeInTheDocument();
    expect(screen.getByText('Settings page')).toBeInTheDocument();
    expect(screen.getByText('hi')).toBeInTheDocument();
    expect(screen.getByText('Hello from the model')).toBeInTheDocument();
    expect(api.getSession).toHaveBeenCalledTimes(gets);
    expect(api.sendMessage).toHaveBeenCalledTimes(sends);
    expect(api.createSession).toHaveBeenCalledTimes(1);
  });

  it('opens a conversation from the launcher and sends the prompt with the entity', async () => {
    const api = mockApi();
    api.sendMessage.mockResolvedValue(answer('On the catalog page'));
    await renderPanel(api, {
      launcher: (
        <AiChatLauncher
          prompt="where is this"
          entityRef="component:default/example.com"
        >
          Ask about example.com
        </AiChatLauncher>
      ),
    });

    await userEvent.click(
      screen.getByRole('button', { name: 'Ask about example.com' }),
    );

    expect(await screen.findByText('where is this')).toBeInTheDocument();
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.createSession).toHaveBeenCalledTimes(1);
    expect(api.sendMessage).toHaveBeenCalledWith(
      's-1',
      {
        text: 'where is this',
        page: {
          path: '/catalog',
          entityRef: 'component:default/example.com',
        },
      },
      expect.anything(),
    );
  });

  it('sends the message without an entity that is not an entity reference', async () => {
    const api = mockApi();
    api.sendMessage.mockResolvedValue(answer('Still here'));
    await renderPanel(api, {
      launcher: (
        <AiChatLauncher prompt="where is this" entityRef="a b">
          Bad entity
        </AiChatLauncher>
      ),
    });

    await userEvent.click(screen.getByRole('button', { name: 'Bad entity' }));

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.sendMessage).toHaveBeenCalledWith(
      's-1',
      { text: 'where is this', page: { path: '/catalog' } },
      expect.anything(),
    );
  });

  it('keeps the entity for the next message when the launcher has no prompt', async () => {
    const api = mockApi();
    api.sendMessage.mockResolvedValue(answer('About the component'));
    await renderPanel(api, {
      launcher: (
        <AiChatLauncher entityRef="component:default/example.com">
          Entity only
        </AiChatLauncher>
      ),
    });

    await userEvent.click(screen.getByRole('button', { name: 'Entity only' }));
    expect(api.createSession).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText('Message'), 'hi{Enter}');

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.createSession).toHaveBeenCalledTimes(1);
    expect(api.sendMessage).toHaveBeenCalledWith(
      's-1',
      {
        text: 'hi',
        page: {
          path: '/catalog',
          entityRef: 'component:default/example.com',
        },
      },
      expect.anything(),
    );
  });

  it('opens itself to show an MCP sign-in error on a page that is not the chat', async () => {
    await renderPanel(mockApi(), {
      entry: '/catalog?mcpAuthError=access_denied',
    });

    const panel = await screen.findByRole('complementary', { name: 'AI chat' });
    expect(await within(panel).findByRole('alert')).toHaveTextContent(
      'MCP authorization was denied',
    );
  });

  it('keeps the composer enabled when an entity-only launch interrupts a pending prompt launch', async () => {
    let resolvePendingSession!: (value: typeof session) => void;
    const pendingCreate = new Promise<typeof session>(resolve => {
      resolvePendingSession = resolve;
    });
    const api = mockApi();
    api.createSession
      .mockReturnValueOnce(pendingCreate)
      .mockResolvedValueOnce({ ...session, id: 's-2' });
    api.getSession.mockImplementation(async id =>
      detail({ session: { ...session, id } }),
    );
    api.sendMessage.mockResolvedValue(answer('About the entity'));

    await renderPanel(api, {
      launcher: (
        <>
          <AiChatLauncher prompt="where is this">Prompt launch</AiChatLauncher>
          <AiChatLauncher entityRef="component:default/example.com">
            Entity only
          </AiChatLauncher>
        </>
      ),
    });

    await userEvent.click(
      screen.getByRole('button', { name: 'Prompt launch' }),
    );
    await userEvent.type(screen.getByLabelText('Message'), 'hello');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Entity only' }));
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();

    await act(async () => {
      resolvePendingSession(session);
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();

    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.sendMessage).toHaveBeenCalledWith(
      's-2',
      {
        text: 'hello',
        page: {
          path: '/catalog',
          entityRef: 'component:default/example.com',
        },
      },
      expect.anything(),
    );
  });

  it('starts a conversation from the panel itself', async () => {
    const api = mockApi();
    api.sendMessage.mockResolvedValue(answer('Hello from the model'));
    await renderPanel(api);

    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    await userEvent.type(screen.getByLabelText('Message'), 'hi{Enter}');

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.createSession).toHaveBeenCalledTimes(1);
    expect(api.sendMessage).toHaveBeenCalledWith(
      's-1',
      { text: 'hi', page: { path: '/catalog' } },
      expect.anything(),
    );
  });

  it('keeps the conversation when the panel is closed and opened again', async () => {
    const api = mockApi();
    api.sendMessage.mockResolvedValue(answer('Hello from the model'));
    await renderPanel(api);

    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    await userEvent.type(screen.getByLabelText('Message'), 'hi{Enter}');
    expect(await screen.findByText('Hello from the model')).toBeInTheDocument();
    const gets = api.getSession.mock.calls.length;

    await userEvent.click(
      screen.getByRole('button', { name: 'Close AI chat' }),
    );

    // The conversation stays in the document. The frame is hidden, which the
    // panel style removes from view; jsdom does not apply that stylesheet.
    const frame = document.querySelector('aside');
    expect(frame).toHaveAttribute('hidden');
    expect(frame).toHaveTextContent('hi');
    expect(frame).toHaveTextContent('Hello from the model');
    expect(
      screen.getByRole('button', { name: 'Open AI chat' }),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));

    expect(frame).not.toHaveAttribute('hidden');
    expect(screen.getByText('hi')).toBeInTheDocument();
    expect(screen.getByText('Hello from the model')).toBeInTheDocument();
    expect(api.getSession).toHaveBeenCalledTimes(gets);
    expect(api.createSession).toHaveBeenCalledTimes(1);
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('does not let the entity on the query string replace the launched entity', async () => {
    const api = mockApi();
    api.sendMessage.mockResolvedValue(answer('On the catalog page'));
    await renderPanel(api, {
      entry: '/catalog?entityRef=component:default/other',
      launcher: (
        <AiChatLauncher
          prompt="where is this"
          entityRef="component:default/example.com"
        >
          Ask about example.com
        </AiChatLauncher>
      ),
    });

    await userEvent.click(
      screen.getByRole('button', { name: 'Ask about example.com' }),
    );
    expect(await screen.findByText('where is this')).toBeInTheDocument();
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.sendMessage.mock.calls[0][1]).toEqual({
      text: 'where is this',
      page: {
        path: '/catalog',
        entityRef: 'component:default/example.com',
      },
    });

    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await userEvent.type(screen.getByLabelText('Message'), 'again{Enter}');

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(2));
    expect(api.sendMessage.mock.calls[1][1]).toEqual({
      text: 'again',
      page: {
        path: '/settings',
        entityRef: 'component:default/example.com',
      },
    });
    expect(api.createSession).toHaveBeenCalledTimes(1);
    expect(api.getSession.mock.calls.length).toBeGreaterThan(0);
  });

  it('does not render until identityApi.getBackstageIdentity resolves', async () => {
    let resolveIdentity!: (identity: BackstageUserIdentity) => void;
    const identityPromise = new Promise<BackstageUserIdentity>(resolve => {
      resolveIdentity = resolve;
    });
    const api = mockApi();
    await renderPanel(api, {
      identityApi: {
        getBackstageIdentity: () => identityPromise,
      },
    });

    expect(
      screen.queryByRole('button', { name: 'Open AI chat' }),
    ).not.toBeInTheDocument();
    expect(document.querySelector('aside')).not.toBeInTheDocument();

    await act(async () => {
      resolveIdentity({
        type: 'user',
        userEntityRef: 'user:default/guest',
        ownershipEntityRefs: ['user:default/guest'],
      });
      await Promise.resolve();
    });

    expect(
      await screen.findByRole('button', { name: 'Open AI chat' }),
    ).toBeInTheDocument();
  });

  it('stays hidden when identityApi.getBackstageIdentity rejects', async () => {
    const api = mockApi();
    await renderPanel(api, {
      identityApi: {
        getBackstageIdentity: () => Promise.reject(new Error('not signed in')),
      },
    });

    expect(
      screen.queryByRole('button', { name: 'Open AI chat' }),
    ).not.toBeInTheDocument();
    expect(document.querySelector('aside')).not.toBeInTheDocument();
  });

  it('moves focus to the input on open, closes on Escape, restores focus and updates aria-expanded', async () => {
    const api = mockApi();
    await renderPanel(api, {
      launcher: <AiChatLauncher>Ask from page</AiChatLauncher>,
    });

    const openTab = screen.getByRole('button', { name: 'Open AI chat' });
    const launcher = screen.getByRole('button', { name: 'Ask from page' });
    expect(openTab).toHaveAttribute('aria-expanded', 'false');
    expect(launcher).toHaveAttribute('aria-expanded', 'false');

    // Open via the edge tab: focus moves into the composer textarea.
    await userEvent.click(openTab);
    expect(launcher).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Message')).toHaveFocus();

    // Pressing Escape closes the panel and restores focus to the edge tab.
    await userEvent.keyboard('{Escape}');
    expect(launcher).toHaveAttribute('aria-expanded', 'false');
    const restoredTab = screen.getByRole('button', { name: 'Open AI chat' });
    expect(restoredTab).toHaveAttribute('aria-expanded', 'false');
    expect(restoredTab).toHaveFocus();

    // Open via AiChatLauncher: closing via Escape returns focus to the launcher.
    await userEvent.click(launcher);
    expect(launcher).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Message')).toHaveFocus();

    await userEvent.keyboard('{Escape}');
    expect(launcher).toHaveAttribute('aria-expanded', 'false');
    expect(launcher).toHaveFocus();
  });

  it('keeps panel and full page on the same session working independently', async () => {
    const shared = { ...session, id: 's-shared' };
    const sharedDetail = detail({
      session: shared,
      items: items(user('hello from history'), agentAnswer('existing answer')),
    });
    const api = mockApi({
      listSessions: jest.fn().mockResolvedValue([shared]),
      getSession: jest.fn().mockResolvedValue(sharedDetail),
      createSession: jest.fn().mockResolvedValue(shared),
    });
    api.sendMessage
      .mockResolvedValueOnce(answer('panel reply'))
      .mockResolvedValueOnce(answer('page reply'));

    const panelApi = createAiChatPanelStore();
    await renderInTestApp(
      <TestApiProvider
        apis={[
          [aiChatApiRef, api],
          [aiChatPanelApiRef, panelApi],
        ]}
      >
        <Routes>
          <Route path="/ai-chat/*" element={<ChatPageContent />} />
        </Routes>
        <AiChatPanel />
      </TestApiProvider>,
      { routeEntries: ['/ai-chat/s-shared'] },
    );

    // Full page loads the shared session, and the duplicate edge tab is hidden on /ai-chat.
    expect(await screen.findByText('hello from history')).toBeInTheDocument();
    expect(screen.getByText('existing answer')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Open AI chat' }),
    ).not.toBeInTheDocument();

    // Opening the side panel programmatically still keeps both runtimes independent.
    act(() => {
      panelApi.open();
    });
    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    await userEvent.type(
      await within(aside).findByLabelText('Message'),
      'from panel{Enter}',
    );
    expect(await within(aside).findByText('panel reply')).toBeInTheDocument();

    // Send a message from the full page's own runtime as well.
    const allInputs = screen.getAllByLabelText('Message');
    const pageInput = allInputs.find(el => !aside.contains(el))!;
    expect(pageInput).toBeDefined();
    await userEvent.type(pageInput, 'from page{Enter}');
    expect(await screen.findByText('page reply')).toBeInTheDocument();
    expect(api.sendMessage).toHaveBeenCalledTimes(2);
    expect(api.sendMessage.mock.calls[0][0]).toBe('s-shared');
    expect(api.sendMessage.mock.calls[1][0]).toBe('s-shared');
    expect(aside).not.toHaveTextContent('page reply');
    expect(within(aside).getByText('panel reply')).toBeInTheDocument();
  });

  it('hides the edge tab on /ai-chat routes but keeps it on entity /ai-chat tabs', async () => {
    const api = mockApi();
    const { unmount } = await renderPanel(api, { entry: '/ai-chat' });
    expect(
      screen.queryByRole('button', { name: 'Open AI chat' }),
    ).not.toBeInTheDocument();
    unmount();

    await renderPanel(api, {
      entry: '/catalog/default/component/example-payments/ai-chat',
    });
    expect(
      screen.getByRole('button', { name: 'Open AI chat' }),
    ).toBeInTheDocument();
  });

  it('uses rootRouteRef when the chat page is mounted at a custom path', async () => {
    const api = mockApi();
    const mountedRoutes = { '/tools/assistant': rootRouteRef };

    const first = await renderPanel(api, {
      entry: '/tools/assistant',
      mountedRoutes,
    });
    expect(
      screen.queryByRole('button', { name: 'Open AI chat' }),
    ).not.toBeInTheDocument();
    first.unmount();

    const second = await renderPanel(api, {
      entry: '/tools/assistant/s-1',
      mountedRoutes,
    });
    expect(
      screen.queryByRole('button', { name: 'Open AI chat' }),
    ).not.toBeInTheDocument();
    second.unmount();

    // /ai-chat is no longer treated as the chat page when mounted elsewhere.
    await renderPanel(api, {
      entry: '/ai-chat',
      mountedRoutes,
    });
    expect(
      screen.getByRole('button', { name: 'Open AI chat' }),
    ).toBeInTheDocument();
  });

  it('ignores Escape outside the panel and during IME composition', async () => {
    const api = mockApi();
    await renderPanel(api, {
      launcher: <input aria-label="Catalog search" />,
    });

    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    const composer = within(aside).getByLabelText('Message');
    expect(composer).toHaveFocus();

    // IME composition Escape inside the panel does not close it.
    fireEvent.keyDown(composer, { key: 'Escape', isComposing: true });
    fireEvent.keyDown(composer, { key: 'Escape', keyCode: 229 });
    expect(aside).not.toHaveAttribute('hidden');

    // Escape pressed while focus is outside the panel does not close it or steal focus.
    const externalInput = screen.getByLabelText('Catalog search');
    externalInput.focus();
    expect(externalInput).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(aside).not.toHaveAttribute('hidden');
    expect(externalInput).toHaveFocus();
  });

  it('keeps focus in the panel input when opened via AiChatLauncher with a prompt', async () => {
    const api = mockApi();
    api.sendMessage.mockResolvedValue(answer('Prompt reply'));
    await renderPanel(api, {
      launcher: <AiChatLauncher prompt="hello">Launch prompt</AiChatLauncher>,
    });

    await userEvent.click(
      screen.getByRole('button', { name: 'Launch prompt' }),
    );
    expect(await screen.findByText('Prompt reply')).toBeInTheDocument();
    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    expect(within(aside).getByLabelText('Message')).toHaveFocus();
  });

  it('attaches two images in a new panel conversation using one session and sends their attachmentIds', async () => {
    const png = (name: string) =>
      new File([new Uint8Array(4)], name, { type: 'image/png' });
    const api = mockApi({
      listToolsets: jest.fn().mockResolvedValue([
        { id: 'read', title: 'Read', default: true, egress: false },
        { id: 'write', title: 'Write', default: false, egress: true },
      ]),
    });
    api.getInputConfig.mockResolvedValue({
      images: {
        enabled: true,
        mediaTypes: ['image/png'],
        maxPerMessage: 4,
        maxBytes: 1024,
        maxBytesPerInput: 20 * 1024 * 1024,
        maxPendingPerSession: 12,
      },
      insertMaxPerRun: 5,
      queueMaxMessages: 5,
      references: { maxPerMessage: 5, maxTextLength: 4000 },
    });
    api.uploadAttachment.mockImplementation(async (_s, file, name) => ({
      id: `att-${name}`,
      mediaType: file.type,
      name,
      size: file.size,
    }));
    api.sendMessage.mockResolvedValue(answer('Saw both images'));
    Object.assign(URL, {
      createObjectURL: jest.fn(() => 'blob:1'),
      revokeObjectURL: jest.fn(),
    });

    await renderPanel(api);
    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    await within(aside).findByRole('button', { name: 'Attach' });
    await waitFor(() => expect(api.listToolsets).toHaveBeenCalled());

    const input = within(aside).getByLabelText('Message');
    fireEvent.paste(input, {
      clipboardData: {
        files: [png('a.png'), png('b.png')],
        getData: () => '',
      },
    });
    await waitFor(() => expect(api.uploadAttachment).toHaveBeenCalledTimes(2));
    expect(api.createSession).toHaveBeenCalledTimes(1);
    expect(api.createSession).toHaveBeenCalledWith({
      enabledToolsets: ['read'],
    });
    expect(api.uploadAttachment.mock.calls.map(c => c[0])).toEqual([
      's-1',
      's-1',
    ]);

    await userEvent.type(input, 'check images{Enter}');
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.createSession).toHaveBeenCalledTimes(1);
    expect(api.sendMessage.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        text: 'check images',
        attachmentIds: ['att-a.png', 'att-b.png'],
      }),
    );
  });

  it('deletes a pending attachment from the panel draft session when removed before sending', async () => {
    const api = mockApi();
    api.getInputConfig.mockResolvedValue({
      insertMaxPerRun: 5,
      queueMaxMessages: 5,
      references: { maxPerMessage: 5, maxTextLength: 4000 },
      images: {
        enabled: true,
        mediaTypes: ['image/png'],
        maxPerMessage: 4,
        maxBytes: 1024,
        maxBytesPerInput: 20 * 1024 * 1024,
        maxPendingPerSession: 12,
      },
    });
    api.uploadAttachment.mockImplementation(async (_s, file, name) => ({
      id: `att-${name}`,
      mediaType: file.type,
      name,
      size: file.size,
    }));
    renderPanel(api);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Open AI chat' }),
    );
    const aside = await screen.findByRole('complementary', { name: 'AI chat' });
    await waitFor(() => expect(api.listToolsets).toHaveBeenCalled());

    const input = within(aside).getByLabelText('Message');
    const png = (name: string) => new File(['x'], name, { type: 'image/png' });
    fireEvent.paste(input, {
      clipboardData: {
        files: [png('a.png')],
        getData: () => '',
      },
    });
    await waitFor(() => expect(api.uploadAttachment).toHaveBeenCalledTimes(1));
    await userEvent.click(
      within(aside).getByRole('button', { name: 'Remove a.png' }),
    );
    await waitFor(() =>
      expect(api.deleteAttachment).toHaveBeenCalledWith('s-1', 'att-a.png'),
    );
  });

  it('stores the model chosen after an image had created the draft session', async () => {
    const api = mockApi();
    const inputConfig = await api.getInputConfig();
    api.getInputConfig.mockResolvedValue({
      ...inputConfig,
      images: { ...inputConfig.images, enabled: true },
      models: [
        { id: 'small', title: 'Small', images: true, reasoning: true },
        { id: 'large', title: 'Large', images: true, reasoning: false },
      ],
      agentModels: {
        default: {
          defaultModelId: 'small',
          allowedModelIds: ['small', 'large'],
        },
      },
    });
    api.uploadAttachment.mockResolvedValue({
      id: 'att-1',
      mediaType: 'image/png',
      name: 'a.png',
      size: 4,
    });
    Object.assign(URL, {
      createObjectURL: jest.fn(() => 'blob:1'),
      revokeObjectURL: jest.fn(),
    });
    await renderPanel(api);
    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    await within(aside).findByRole('button', { name: 'Attach' });

    fireEvent.paste(within(aside).getByLabelText('Message'), {
      clipboardData: {
        files: [new File([new Uint8Array(4)], 'a.png', { type: 'image/png' })],
        getData: () => '',
      },
    });
    await waitFor(() => expect(api.uploadAttachment).toHaveBeenCalledTimes(1));
    expect(api.createSession).toHaveBeenCalledTimes(1);

    await userEvent.selectOptions(
      within(aside).getByLabelText('Model'),
      'large',
    );

    await waitFor(() =>
      expect(api.updateSession.mock.calls).toEqual([
        ['s-1', { modelId: 'large', reasoningEffort: null }],
      ]),
    );
    expect(within(aside).getByLabelText('Model')).toHaveValue('large');
    expect(api.createSession).toHaveBeenCalledTimes(1);
  });

  it('omits Attach in the panel when the model cannot read images', async () => {
    const api = mockApi();
    api.getInputConfig.mockResolvedValue({
      images: {
        enabled: false,
        mediaTypes: ['image/png'],
        maxPerMessage: 4,
        maxBytes: 1024,
        maxBytesPerInput: 20 * 1024 * 1024,
        maxPendingPerSession: 12,
      },
      insertMaxPerRun: 5,
      queueMaxMessages: 5,
      references: { maxPerMessage: 5, maxTextLength: 4000 },
    });
    await renderPanel(api);
    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    await waitFor(() => expect(api.getInputConfig).toHaveBeenCalled());
    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    expect(within(aside).queryByRole('button', { name: 'Attach' })).toBeNull();
  });
});

describe('the box of the panel (B-04)', () => {
  const box = () => screen.getByRole('list', { name: 'Sent with the message' });

  it('keeps the page out on the same page, and sends it again on another page', async () => {
    const api = mockApi();
    api.sendMessage.mockResolvedValue(answer('Hello'));
    await renderPanel(api);

    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    expect(within(box()).getByTitle('/catalog')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Leave out the current page' }),
    );
    await userEvent.type(screen.getByLabelText('Message'), 'first{Enter}');
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.sendMessage.mock.calls[0][1]).toStrictEqual({ text: 'first' });
    expect(await screen.findByText('Hello')).toBeInTheDocument();

    // Still on the same page: the page stays out.
    expect(
      await screen.findByRole('button', { name: 'Add the current page' }),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(within(box()).getByTitle('/settings')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Message'), 'second{Enter}');
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(2));
    expect(api.sendMessage.mock.calls[1][1]).toStrictEqual({
      text: 'second',
      page: { path: '/settings' },
    });

    // Back on the first page, it is sent again too.
    await userEvent.click(screen.getByRole('button', { name: 'Catalog' }));
    expect(within(box()).getByTitle('/catalog')).toBeInTheDocument();
  });

  it('puts the references of open({ references }) in the box, where they can be removed before sending', async () => {
    const api = mockApi();
    api.sendMessage.mockResolvedValue(answer('Read them'));
    const { panelApi } = await renderPanel(api);

    act(() => {
      panelApi.open({
        references: [
          { kind: 'entity', entityRef: 'component:default/payments' },
          { kind: 'text', text: 'Step 1: restart.', title: 'Runbook' },
        ],
      });
    });

    expect(within(box()).getByText('payments')).toBeInTheDocument();
    expect(within(box()).getByText('Runbook')).toBeInTheDocument();
    expect(api.createSession).not.toHaveBeenCalled();

    await userEvent.click(
      screen.getByRole('button', { name: 'Remove payments' }),
    );
    await userEvent.type(screen.getByLabelText('Message'), 'what now{Enter}');

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.sendMessage.mock.calls[0][1]).toStrictEqual({
      text: 'what now',
      page: { path: '/catalog' },
      references: [
        { kind: 'text', text: 'Step 1: restart.', title: 'Runbook' },
      ],
    });
  });

  it('puts the references of <AiChatLauncher references> in the box, and keeps them while the panel is closed', async () => {
    const api = mockApi();
    await renderPanel(api, {
      launcher: (
        <AiChatLauncher
          references={[{ kind: 'entity', entityRef: 'system:default/billing' }]}
        >
          Ask about billing
        </AiChatLauncher>
      ),
    });

    await userEvent.click(
      screen.getByRole('button', { name: 'Ask about billing' }),
    );
    expect(within(box()).getByText('billing')).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Close AI chat' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    expect(within(box()).getByText('billing')).toBeInTheDocument();
  });

  it('puts the prompt of a launch with references in the input, and does not send it', async () => {
    const api = mockApi();
    api.sendMessage.mockResolvedValue(answer('About billing'));
    await renderPanel(api, {
      launcher: (
        <AiChatLauncher
          prompt="what is this"
          references={[{ kind: 'entity', entityRef: 'system:default/billing' }]}
        >
          Ask now
        </AiChatLauncher>
      ),
    });

    await userEvent.click(screen.getByRole('button', { name: 'Ask now' }));
    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    const input = within(aside).getByLabelText('Message');
    await waitFor(() => expect(input).toHaveValue('what is this'));
    expect(input).toHaveFocus();
    expect(within(box()).getByText('billing')).toBeInTheDocument();
    expect(api.createSession).not.toHaveBeenCalled();
    expect(api.sendMessage).not.toHaveBeenCalled();

    await userEvent.type(input, '{Enter}');
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.sendMessage.mock.calls[0][1]).toStrictEqual({
      text: 'what is this',
      page: { path: '/catalog' },
      references: [{ kind: 'entity', entityRef: 'system:default/billing' }],
    });
  });

  it('still sends the first message and its references when the panel closes before createSession finishes', async () => {
    let resolveCreate!: (s: typeof session) => void;
    const api = mockApi({
      createSession: jest.fn(
        () =>
          new Promise<typeof session>(resolve => {
            resolveCreate = resolve;
          }),
      ),
    });
    api.sendMessage.mockResolvedValue(answer('Deployed'));
    await renderPanel(api, {
      launcher: (
        <AiChatLauncher
          prompt="deploy the thing"
          references={[{ kind: 'entity', entityRef: 'system:default/billing' }]}
        >
          Ask now
        </AiChatLauncher>
      ),
    });

    await userEvent.click(screen.getByRole('button', { name: 'Ask now' }));
    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    const input = within(aside).getByLabelText('Message');
    await waitFor(() => expect(input).toHaveValue('deploy the thing'));

    // Submit the first message and immediately close the panel while createSession is still pending.
    await userEvent.type(input, '{Enter}');
    await waitFor(() => expect(api.createSession).toHaveBeenCalledTimes(1));
    await userEvent.click(
      screen.getByRole('button', { name: 'Close AI chat' }),
    );

    await act(async () => {
      resolveCreate({ ...session, id: 's-1' });
    });

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.sendMessage.mock.calls[0][0]).toBe('s-1');
    expect(api.sendMessage.mock.calls[0][1]).toStrictEqual({
      text: 'deploy the thing',
      page: { path: '/catalog' },
      references: [{ kind: 'entity', entityRef: 'system:default/billing' }],
    });
  });
});

describe('AiChatPanel session management', () => {
  it('switches to a historical session from the top menu and loads its messages', async () => {
    const older: typeof session = {
      ...session,
      id: 's-old',
      title: 'Deployment triage',
    };
    const untitled: typeof session = {
      ...session,
      id: 's-preview',
      title: undefined,
      previewTitle: 'Why did payments fail?',
    };
    const api = mockApi({
      listSessions: jest.fn().mockResolvedValue([older, untitled]),
      getSession: jest.fn(async id => {
        if (id === 's-old') {
          return detail({
            session: older,
            items: items(
              user('Check deployment status'),
              agentAnswer('All pods are healthy.'),
            ),
          });
        }
        return detail({
          session: untitled,
          items: items(
            user('Why did payments fail?'),
            agentAnswer('Timeout contacting upstream.'),
          ),
        });
      }),
    });

    await renderPanel(api);
    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    expect(api.listSessions).not.toHaveBeenCalled();

    // Open the session switcher dropdown and pick the first historical session.
    await userEvent.click(
      within(aside).getByRole('button', { name: 'Switch conversation' }),
    );
    await waitFor(() =>
      expect(api.listSessions).toHaveBeenCalledWith({ limit: 20 }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Deployment triage' }),
    );

    expect(
      await within(aside).findByText('Check deployment status'),
    ).toBeInTheDocument();
    expect(
      within(aside).getByText('All pods are healthy.'),
    ).toBeInTheDocument();
    expect(
      within(aside).getByRole('button', { name: 'Switch conversation' }),
    ).toHaveTextContent('Deployment triage');

    // Switch to another session using previewTitle fallback.
    await userEvent.click(
      within(aside).getByRole('button', { name: 'Switch conversation' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Why did payments fail?' }),
    );
    expect(
      await within(aside).findByText('Timeout contacting upstream.'),
    ).toBeInTheDocument();
    expect(
      within(aside).queryByText('All pods are healthy.'),
    ).not.toBeInTheDocument();
  });

  it('resets the panel to a clean draft when clicking New chat', async () => {
    const api = mockApi();
    api.sendMessage.mockResolvedValue(answer('First reply'));
    await renderPanel(api, {
      launcher: <AiChatLauncher prompt="initial ask">Ask</AiChatLauncher>,
    });

    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText('First reply')).toBeInTheDocument();
    expect(api.sendMessage).toHaveBeenCalledTimes(1);

    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    await userEvent.click(
      within(aside).getByRole('button', { name: 'New chat' }),
    );

    expect(within(aside).queryByText('First reply')).not.toBeInTheDocument();
    expect(
      within(aside).getByRole('button', { name: 'Switch conversation' }),
    ).toHaveTextContent('AI chat');
    const composer = within(aside).getByLabelText('Message');
    expect(composer).toHaveValue('');
    expect(composer).toHaveFocus();
    // Clicking New chat must not re-trigger the prior launcher prompt.
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    expect(api.createSession).toHaveBeenCalledTimes(1);
  });

  it('opens the current session in the full page and closes the panel', async () => {
    const older: typeof session = {
      ...session,
      id: 's-42',
      title: 'Payments incident',
    };
    const api = mockApi({
      listSessions: jest.fn().mockResolvedValue([older]),
      getSession: jest.fn().mockResolvedValue(
        detail({
          session: older,
          items: items(user('Inspect logs'), agentAnswer('No errors found.')),
        }),
      ),
    });

    await renderPanel(api);
    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    const aside = screen.getByRole('complementary', { name: 'AI chat' });

    await userEvent.click(
      within(aside).getByRole('button', { name: 'Switch conversation' }),
    );
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Payments incident' }),
    );
    expect(
      await within(aside).findByText('No errors found.'),
    ).toBeInTheDocument();

    await userEvent.click(
      within(aside).getByRole('button', { name: 'Open in full page' }),
    );

    expect(screen.getByTestId('where')).toHaveTextContent('/ai-chat/s-42');
    expect(aside).toHaveAttribute('hidden');
  });

  it('respects custom rootRouteRef when opening in full page, including draft state', async () => {
    const api = mockApi();
    await renderPanel(api, {
      entry: '/catalog',
      mountedRoutes: { '/tools/assistant': rootRouteRef },
    });

    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    const aside = screen.getByRole('complementary', { name: 'AI chat' });

    await userEvent.click(
      within(aside).getByRole('button', { name: 'Open in full page' }),
    );

    expect(screen.getByTestId('where')).toHaveTextContent('/tools/assistant');
  });

  it('shows an empty message when the user has no recent sessions', async () => {
    const api = mockApi({ listSessions: jest.fn().mockResolvedValue([]) });
    await renderPanel(api);

    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    await userEvent.click(
      within(aside).getByRole('button', { name: 'Switch conversation' }),
    );

    expect(
      await screen.findByRole('menuitem', { name: 'No recent conversations' }),
    ).toHaveAttribute('aria-disabled', 'true');
  });

  it('attaches page.snapshot on the first message of a new panel conversation when enabled', async () => {
    const api = mockApi({
      getInputConfig: jest.fn().mockResolvedValue({
        images: {
          enabled: false,
          mediaTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
          maxPerMessage: 4,
          maxBytes: 5 * 1024 * 1024,
          maxBytesPerInput: 20 * 1024 * 1024,
          maxPendingPerSession: 12,
        },
        insertMaxPerRun: 5,
        queueMaxMessages: 5,
        references: { maxPerMessage: 5, maxTextLength: 4000 },
        pageSnapshot: { enabled: true, maxChars: 6000 },
      }),
    });
    api.sendMessage.mockResolvedValue(answer('I see the catalog page'));
    await renderPanel(api);

    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    await waitFor(() => expect(api.getInputConfig).toHaveBeenCalledTimes(1));

    await userEvent.type(
      screen.getByLabelText('Message'),
      'what is on this page?{Enter}',
    );

    expect(
      await screen.findByText('I see the catalog page'),
    ).toBeInTheDocument();
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    const body = api.sendMessage.mock.calls[0][1];
    expect(body.page?.path).toBe('/catalog');
    expect(body.page?.snapshot).toContain('Catalog page');
    expect(body.page?.snapshot).not.toContain('Ask a question.');
  });

  it('auto-resumes the active session from ChatPage when opening the panel on another page', async () => {
    const fullPageSession: typeof session = {
      ...session,
      id: 's-from-page',
      title: 'Full page thread',
    };
    const api = mockApi({
      listSessions: jest.fn().mockResolvedValue([fullPageSession]),
      getSession: jest.fn().mockResolvedValue(
        detail({
          session: fullPageSession,
          items: items(
            user('Check cluster status'),
            agentAnswer('All pods are healthy.'),
          ),
        }),
      ),
    });

    await renderPanel(api, { entry: '/ai-chat/s-from-page' });
    expect(
      await screen.findByText('All pods are healthy.'),
    ).toBeInTheDocument();

    // Navigate away to Catalog and open the floating panel.
    await userEvent.click(screen.getByRole('button', { name: 'Catalog' }));
    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));

    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    expect(
      await within(aside).findByText('All pods are healthy.'),
    ).toBeInTheDocument();
  });

  it('auto-resumes the panel session when navigating to /ai-chat full page', async () => {
    const panelSession: typeof session = {
      ...session,
      id: 's-from-panel',
      title: 'Panel thread',
    };
    const api = mockApi({
      createSession: jest.fn().mockResolvedValue(panelSession),
      getSession: jest.fn().mockResolvedValue(
        detail({
          session: panelSession,
          items: items(
            user('Hello from panel'),
            agentAnswer('Continuing in full page!'),
          ),
        }),
      ),
    });
    api.sendMessage.mockResolvedValue(answer('Continuing in full page!'));

    await renderPanel(api, { entry: '/catalog' });
    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    await userEvent.type(
      within(aside).getByLabelText('Message'),
      'Hello from panel{Enter}',
    );
    expect(
      await within(aside).findByText('Continuing in full page!'),
    ).toBeInTheDocument();

    // Navigate to /ai-chat root via nav bar -> auto-redirects to /ai-chat/s-from-panel.
    await userEvent.click(screen.getByRole('button', { name: 'Full chat' }));
    await waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent(
        '/ai-chat/s-from-panel',
      ),
    );
  });

  it('clears activeSessionId and falls back to a clean draft when the stored session fails to load in the panel', async () => {
    window.sessionStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, 's-deleted');
    const api = mockApi({
      getSession: jest.fn().mockRejectedValue(new Error('404 Not Found')),
    });

    await renderPanel(api, { entry: '/catalog' });
    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));

    const aside = screen.getByRole('complementary', { name: 'AI chat' });
    expect(await within(aside).findByLabelText('Message')).toBeInTheDocument();
    expect(within(aside).queryByRole('alert')).toBeNull();
    expect(
      window.sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY),
    ).toBeNull();
  });

  it('closes only the share recipient list on first Escape and closes the panel on the second Escape', async () => {
    const existing = { ...session, id: 's-share-esc', title: 'Share test' };
    window.sessionStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, existing.id);
    const api = mockApi({
      listSessions: jest.fn().mockResolvedValue([existing]),
      getSession: jest.fn().mockResolvedValue(
        detail({
          session: existing,
          items: items(user('hi'), agentAnswer('hello')),
        }),
      ),
    });

    await renderPanel(api, { entry: '/catalog' });
    await userEvent.click(screen.getByRole('button', { name: 'Open AI chat' }));
    const aside = screen.getByRole('complementary', { name: 'AI chat' });

    await userEvent.click(
      await within(aside).findByRole('button', { name: 'Share' }),
    );
    const dialog = await within(aside).findByRole('region', {
      name: 'Share conversation',
    });
    const input = within(dialog).getByRole('combobox', { name: 'Recipient' });
    await within(dialog).findByRole('listbox', { name: 'Recipients' });

    await userEvent.click(input);
    expect(input).toHaveFocus();

    // First Escape closes the open recipient listbox while keeping the side panel open.
    await userEvent.keyboard('{Escape}');
    expect(
      within(dialog).queryByRole('listbox', { name: 'Recipients' }),
    ).not.toBeInTheDocument();
    expect(aside).not.toHaveAttribute('hidden');
    expect(input).toHaveFocus();

    // Second Escape closes the side panel now that the listbox is already closed.
    await userEvent.keyboard('{Escape}');
    expect(aside).toHaveAttribute('hidden');
  });

  it('keeps the floating panel visible on /catalog when ChatPage is mounted at the site root /', async () => {
    const api = mockApi();
    await renderPanel(api, {
      entry: '/catalog',
      mountedRoutes: { '/': rootRouteRef },
    });

    expect(
      screen.getByRole('button', { name: 'Open AI chat' }),
    ).toBeInTheDocument();
  });

  it('hides the floating panel when ChatPageContent is mounted at / with a non-UUID session id', async () => {
    const api = mockApi();
    const panelApi = createAiChatPanelStore();
    await renderInTestApp(
      <TestApiProvider
        apis={[
          [aiChatApiRef as never, api as never],
          [aiChatPanelApiRef as never, panelApi as never],
        ]}
      >
        <Routes>
          <Route path="/*" element={<ChatPageContent />} />
        </Routes>
        <AiChatPanel />
      </TestApiProvider>,
      {
        routeEntries: ['/custom-session-id'],
        mountedRoutes: { '/': rootRouteRef },
      },
    );

    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'Open AI chat' }),
      ).not.toBeInTheDocument();
    });
  });

  it('keeps the page visible while the translation of the open panel loads', async () => {
    const loading = {
      getTranslation: () => ({ ready: false }),
      translation$: () => ({
        subscribe: () => ({ unsubscribe: () => undefined, closed: false }),
      }),
    } as unknown as TranslationApi;
    const { panelApi } = await renderPanel(mockApi(), {
      translationApi: loading,
    });

    act(() => panelApi.open());

    expect(screen.getByText('Catalog page')).toBeVisible();
    expect(
      screen.queryByRole('complementary', { name: 'AI chat' }),
    ).not.toBeInTheDocument();
  });
});
