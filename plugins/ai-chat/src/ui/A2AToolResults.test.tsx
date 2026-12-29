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

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import {
  A2AAuthActionsContext,
  A2AAuthRequiredToolResult,
} from './A2AAuthRequiredToolResult';
import { AttachmentLoaderContext } from './Attachments';
import { BinaryArtifactToolResult } from './BinaryArtifactToolResult';
import { call, detail, items, mockApi, streamResponse } from '../testData';
import { renderPage, where } from './__testUtils__/chatPage';
import { ACTIVE_SESSION_STORAGE_KEY } from '../application/panelStore';
import { TranslationProvider } from '../__testUtils__/translation';

describe('A2AAuthRequiredToolResult', () => {
  it('renders authorization card with externalTaskId and triggers startOAuth', async () => {
    const startOAuth = jest.fn();
    render(
      <A2AAuthActionsContext.Provider
        value={{
          canStartOAuth: true,
          startOAuth,
        }}
      >
        <A2AAuthRequiredToolResult
          actionId="a2a:auth-required"
          input={{ targetId: 'deploy-bot' }}
          status="complete"
          output={{
            version: 1,
            kind: 'ai-chat.auth-required',
            targetId: 'deploy-bot',
            message: 'Please authenticate with GitHub first.',
            externalTaskId: 'task-auth-42',
          }}
        />
      </A2AAuthActionsContext.Provider>,
      { wrapper: TranslationProvider },
    );

    expect(
      screen.getByRole('region', {
        name: 'Authorization required: deploy-bot',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Please authenticate with GitHub first.'),
    ).toBeInTheDocument();
    expect(screen.getByText('task-auth-42')).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Authorize & continue' }),
    );
    expect(startOAuth).toHaveBeenCalledWith('deploy-bot', 'task-auth-42');
  });

  it('offers no Authorize button when the backend cannot authorize', () => {
    render(
      <A2AAuthActionsContext.Provider
        value={{ canStartOAuth: true, startOAuth: jest.fn() }}
      >
        <A2AAuthRequiredToolResult
          actionId="a2a:auth-required"
          input={{ targetId: 'deploy-bot' }}
          status="complete"
          output={{
            version: 1,
            kind: 'ai-chat.auth-required',
            targetId: 'deploy-bot',
            message: 'Sign in at the agent first.',
            authUrl: 'https://agent.example.com/login',
            canAuthorize: false,
          }}
        />
      </A2AAuthActionsContext.Provider>,
      { wrapper: TranslationProvider },
    );
    expect(screen.getByText('Sign in at the agent first.')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Authorize & continue' }),
    ).toBeNull();
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      'https://agent.example.com/login',
    );
  });

  it('hides action buttons in readOnly mode and rejects javascript: authUrl', () => {
    const { rerender } = render(
      <A2AAuthActionsContext.Provider
        value={{ canStartOAuth: true, startOAuth: jest.fn() }}
      >
        <A2AAuthRequiredToolResult
          actionId="a2a:auth-required"
          input={{ targetId: 'deploy-bot' }}
          status="complete"
          readOnly
          output={{
            version: 1,
            kind: 'ai-chat.auth-required',
            targetId: 'deploy-bot',
          }}
        />
      </A2AAuthActionsContext.Provider>,
      { wrapper: TranslationProvider },
    );
    expect(
      screen.queryByRole('button', { name: 'Authorize & continue' }),
    ).toBeNull();

    rerender(
      <A2AAuthActionsContext.Provider
        value={{ canStartOAuth: false, startOAuth: jest.fn() }}
      >
        <A2AAuthRequiredToolResult
          actionId="a2a:auth-required"
          input={{ targetId: 'deploy-bot' }}
          status="complete"
          output={{
            version: 1,
            kind: 'ai-chat.auth-required',
            targetId: 'deploy-bot',
            authUrl: ['javascript', 'alert(1)'].join(':'),
          }}
        />
      </A2AAuthActionsContext.Provider>,
    );
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('BinaryArtifactToolResult', () => {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    URL.createObjectURL = jest.fn(() => 'blob:mock-artifact-url');
    URL.revokeObjectURL = jest.fn();
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('previews raster image artifacts via authenticated loader and downloads on click', async () => {
    const blob = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], {
      type: 'image/png',
    });
    const load = jest.fn().mockResolvedValue(blob);

    render(
      <MemoryRouter>
        <AttachmentLoaderContext.Provider value={load}>
          <BinaryArtifactToolResult
            actionId="a2a:artifact"
            input={{ name: 'chart.png' }}
            status="complete"
            output={{
              version: 1,
              kind: 'ai-chat.artifact',
              sessionId: 's-1',
              attachmentId: 'att-img-1',
              name: 'chart.png',
              mediaType: 'image/png',
              size: 2048,
            }}
          />
        </AttachmentLoaderContext.Provider>
      </MemoryRouter>,
      { wrapper: TranslationProvider },
    );

    const img = await screen.findByRole('img', { name: 'chart.png' });
    expect(img).toHaveAttribute('src', 'blob:mock-artifact-url');
    expect(load).toHaveBeenCalledWith('att-img-1');
    expect(screen.getByText(/image\/png · 2\.0 KB/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it('renders non-image PDF artifacts without inline img and downloads via authenticated loader', async () => {
    const blob = new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46])], {
      type: 'application/pdf',
    });
    const load = jest.fn().mockResolvedValue(blob);

    render(
      <MemoryRouter>
        <AttachmentLoaderContext.Provider value={load}>
          <BinaryArtifactToolResult
            actionId="a2a:artifact"
            input={{ name: 'report.pdf' }}
            status="complete"
            output={{
              version: 1,
              kind: 'ai-chat.artifact',
              sessionId: 's-1',
              attachmentId: 'att-pdf-1',
              name: 'report.pdf',
              mediaType: 'application/pdf',
              size: 512,
            }}
          />
        </AttachmentLoaderContext.Provider>
      </MemoryRouter>,
      { wrapper: TranslationProvider },
    );

    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('report.pdf')).toBeInTheDocument();
    expect(screen.getByText(/application\/pdf · 512 B/)).toBeInTheDocument();
    expect(load).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Download' }));
    await waitFor(() => expect(load).toHaveBeenCalledWith('att-pdf-1'));
  });
});

describe('A2A OAuth callback handling on ChatPage', () => {
  beforeEach(() => {
    window.sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
  });

  it.each([
    [
      'asks the question again when the agent has no task',
      {},
      {
        text: 'Deploy service-a',
        page: { path: '/catalog/default/component/service-a' },
      },
    ],
    [
      'tells the agent to continue its task',
      { externalTaskId: 'task-auth-42' },
      { text: 'Authorization completed. Please continue.' },
    ],
  ])('on ?a2aAuthConnected= %s', async (_, task, sent) => {
    const api = mockApi({
      getSession: jest.fn().mockResolvedValue(
        detail({
          items: items(
            {
              kind: 'user_message',
              text: 'Deploy service-a',
              page: { path: '/catalog/default/component/service-a' },
            },
            call('c1'),
            {
              kind: 'tool_result',
              callId: 'c1',
              status: 'ok',
              output: {
                version: 1,
                kind: 'ai-chat.auth-required',
                targetId: 'deploy-bot',
                ...task,
              },
            },
          ),
        }),
      ),
      sendMessage: jest
        .fn()
        .mockResolvedValue(
          streamResponse([
            { type: 'start', messageId: 'run_r-2' },
            { type: 'start-step' },
            { type: 'text-start', id: 't' },
            { type: 'text-delta', id: 't', delta: 'Task resumed after OAuth.' },
            { type: 'text-end', id: 't' },
            { type: 'finish-step' },
            { type: 'finish', finishReason: 'stop' },
          ]),
        ),
    });

    await renderPage(
      api,
      '/ai-chat/s-1?a2aAuthConnected=deploy-bot&a2aTaskId=task-auth-42',
    );

    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.sendMessage.mock.calls[0][0]).toBe('s-1');
    expect(api.sendMessage.mock.calls[0][1]).toEqual(sent);
    expect(where()).toBe('/ai-chat/s-1');
  });

  it('displays ?a2aAuthError= alert even when an active session is stored and clears query params', async () => {
    window.sessionStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, 's-1');
    const api = mockApi();

    await renderPage(api, '/ai-chat?a2aAuthError=access_denied');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/A2A authorization was denied/i);
    expect(where()).toBe('/ai-chat');

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
