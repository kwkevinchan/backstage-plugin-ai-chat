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

import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { detail, mockApi, session, streamResponse } from '../testData';
import { ACTIVE_SESSION_STORAGE_KEY } from '../application/panelStore';
import { renderPage, where, tools } from './__testUtils__/chatPage';

beforeEach(() => {
  window.sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
});

describe('the new conversation with images', () => {
  const png = (name: string) =>
    new File([new Uint8Array(4)], name, { type: 'image/png' });
  const paste = (files: File[]) =>
    fireEvent.paste(screen.getByLabelText('Message'), {
      clipboardData: { files, getData: () => '' },
    });

  function imagesApi(enabled = true) {
    const api = mockApi({ listToolsets: jest.fn().mockResolvedValue(tools) });
    api.getInputConfig.mockResolvedValue({
      images: {
        enabled,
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
    api.getSession.mockResolvedValue(detail());
    api.sendMessage.mockResolvedValue(
      streamResponse([
        { type: 'start', messageId: 'run_r-1' },
        { type: 'finish', finishReason: 'stop' },
      ]),
    );
    Object.assign(URL, {
      createObjectURL: jest.fn(() => 'blob:1'),
      revokeObjectURL: jest.fn(),
    });
    return api;
  }

  it('has no Attach when the model reads no images', async () => {
    const api = imagesApi(false);
    await renderPage(api);
    await waitFor(() => expect(api.getInputConfig).toHaveBeenCalled());
    await waitFor(() => expect(api.listToolsets).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Attach' })).toBeNull();
    paste([png('a.png')]);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(api.createSession).not.toHaveBeenCalled();
    expect(api.uploadAttachment).not.toHaveBeenCalled();
  });

  it('creates the session on the first image, once for two images, and the first message goes to it with both', async () => {
    const api = imagesApi();
    await renderPage(api);
    await screen.findByRole('button', { name: 'Attach' });
    paste([png('a.png'), png('b.png')]);
    await waitFor(() => expect(api.uploadAttachment).toHaveBeenCalledTimes(2));
    expect(api.createSession).toHaveBeenCalledTimes(1);
    expect(api.createSession).toHaveBeenCalledWith({
      enabledToolsets: ['read'],
    });
    expect(api.uploadAttachment.mock.calls.map(c => c[0])).toEqual([
      's-1',
      's-1',
    ]);
    expect(where()).toBe('/ai-chat');

    await userEvent.type(screen.getByLabelText('Message'), 'look{Enter}');
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.createSession).toHaveBeenCalledTimes(1);
    expect(where()).toBe('/ai-chat/s-1');
    expect(api.sendMessage.mock.calls[0][0]).toBe('s-1');
    expect(api.sendMessage.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        text: 'look',
        attachmentIds: ['att-a.png', 'att-b.png'],
      }),
    );
  });

  it('deletes a pending attachment from the draft session when removed before sending', async () => {
    const api = imagesApi();
    await renderPage(api);
    await screen.findByRole('button', { name: 'Attach' });
    paste([png('a.png')]);
    await waitFor(() => expect(api.uploadAttachment).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole('button', { name: 'Remove a.png' }));
    await waitFor(() =>
      expect(api.deleteAttachment).toHaveBeenCalledWith('s-1', 'att-a.png'),
    );
  });

  it('does not show an empty New conversation in the sidebar when only an image was uploaded', async () => {
    const api = imagesApi();
    const stored: (typeof session)[] = [];
    api.createSession.mockImplementation(async () => {
      const created = { ...session, id: 's-draft', title: undefined };
      stored.push(created);
      return created;
    });
    api.listSessions.mockImplementation(async () => [...stored]);

    await renderPage(api);
    await screen.findByRole('button', { name: 'Attach' });
    paste([png('a.png')]);
    await waitFor(() => expect(api.uploadAttachment).toHaveBeenCalledTimes(1));
    expect(api.createSession).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('New conversation')).not.toBeInTheDocument();
  });

  it('writes a change of the toolsets after the first image before the first run', async () => {
    const api = imagesApi();
    let written: (value: unknown) => void = () => {};
    api.updateSession.mockImplementation(
      () =>
        new Promise(resolve => {
          written = () =>
            resolve({ ...session, enabledToolsets: ['read', 'write'] });
        }) as never,
    );
    await renderPage(api);
    await screen.findByRole('button', { name: 'Attach' });
    paste([png('a.png')]);
    await waitFor(() => expect(api.uploadAttachment).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByText(/Toolsets \(/));
    await userEvent.click(screen.getByLabelText(/Write/));
    await userEvent.type(screen.getByLabelText('Message'), 'go{Enter}');
    await waitFor(() =>
      expect(api.updateSession).toHaveBeenCalledWith('s-1', {
        enabledToolsets: ['read', 'write'],
      }),
    );
    // The first message waits for the toolsets.
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(where()).toBe('/ai-chat');

    written(undefined);
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(api.createSession).toHaveBeenCalledTimes(1);
    expect(api.updateSession).toHaveBeenCalledTimes(1);
  });

  it('does not send, and says why, when the toolsets could not be written', async () => {
    const api = imagesApi();
    api.updateSession.mockRejectedValue(new Error('Service Unavailable'));
    await renderPage(api);
    await screen.findByRole('button', { name: 'Attach' });
    paste([png('a.png')]);
    await waitFor(() => expect(api.uploadAttachment).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByText(/Toolsets \(/));
    await userEvent.click(screen.getByLabelText(/Write/));
    await userEvent.type(screen.getByLabelText('Message'), 'go{Enter}');

    expect(await screen.findByText('Service Unavailable')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByLabelText('Message')).toHaveValue('go'),
    );
    expect(screen.getByRole('button', { name: 'Remove a.png' })).toBeVisible();
    // The image put back has no file to preview: its name stands for it.
    expect(screen.getByText('a.png')).toBeVisible();
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(where()).toBe('/ai-chat');
  });
});
