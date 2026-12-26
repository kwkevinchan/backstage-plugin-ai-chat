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
import type { ChatInputConfig } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  answer,
  detail,
  items,
  mockApi,
  run,
  session,
  user,
} from '../testData';
import { SessionView } from './SessionView';

const INPUT_CONFIG: ChatInputConfig = {
  images: {
    enabled: false,
    mediaTypes: [],
    maxPerMessage: 0,
    maxBytes: 0,
    maxBytesPerInput: 0,
    maxPendingPerSession: 0,
  },
  insertMaxPerRun: 5,
  queueMaxMessages: 5,
  references: { maxPerMessage: 5, maxTextLength: 4000 },
  allowAutoApproveTasks: true,
};

async function open(
  api: ReturnType<typeof mockApi>,
  options: {
    detail?: ReturnType<typeof detail>;
    inputConfig?: Partial<ChatInputConfig>;
  } = {},
) {
  await renderInTestApp(
    <SessionView
      api={api}
      detail={
        options.detail ?? detail({ items: items(user('hi'), answer('ok')) })
      }
      toolsets={[]}
      inputConfig={{ ...INPUT_CONFIG, ...options.inputConfig }}
    />,
    { routeEntries: ['/ai-chat/s-1'] },
  );
}

const autoApprove = () =>
  screen.getByRole('checkbox', { name: 'Auto-approve tasks' });

describe('SessionView auto-approve switch', () => {
  it('stores the switch in the session, on and off', async () => {
    const api = mockApi({
      updateSession: jest.fn(async (_id, request) => ({
        ...session,
        autoApproveTasks: request.autoApproveTasks,
      })),
    });
    await open(api);
    expect(autoApprove()).not.toBeChecked();

    await userEvent.click(autoApprove());
    await waitFor(() => expect(autoApprove()).toBeChecked());
    await userEvent.click(autoApprove());
    await waitFor(() => expect(autoApprove()).not.toBeChecked());

    expect(api.updateSession.mock.calls).toEqual([
      ['s-1', { autoApproveTasks: true }],
      ['s-1', { autoApproveTasks: false }],
    ]);
  });

  it.each([false, true])(
    'goes back to %s and says why when it could not be stored',
    async stored => {
      const api = mockApi({
        updateSession: jest.fn().mockRejectedValue(new Error('not allowed')),
      });
      await open(api, {
        detail: detail({ session: { ...session, autoApproveTasks: stored } }),
      });

      await userEvent.click(autoApprove());

      expect(await screen.findByRole('alert')).toHaveTextContent('not allowed');
      expect((autoApprove() as HTMLInputElement).checked).toBe(stored);
    },
  );

  it('shows what the backend stored, not what was asked for', async () => {
    const api = mockApi({
      updateSession: jest
        .fn()
        .mockResolvedValue({ ...session, autoApproveTasks: false }),
    });
    await open(api);

    await userEvent.click(autoApprove());

    await waitFor(() => expect(api.updateSession).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(autoApprove()).not.toBeChecked());
  });

  it('cannot be changed while a run goes on', async () => {
    await open(mockApi(), {
      detail: detail({ run: run('waiting_approval'), items: items(user('a')) }),
    });
    expect(autoApprove()).toBeDisabled();
  });

  it('is missing when the backend does not allow it', async () => {
    await open(mockApi(), { inputConfig: { allowAutoApproveTasks: false } });
    expect(
      screen.queryByRole('checkbox', { name: 'Auto-approve tasks' }),
    ).toBeNull();
  });
});

describe('SessionView direct start', () => {
  const directStarts: ChatInputConfig['directStarts'] = [
    {
      sourceId: 'coding',
      title: 'Start coding task',
      inputSchema: {
        type: 'object',
        required: ['repo'],
        properties: { repo: { type: 'string', title: 'Repository' } },
      },
    },
  ];

  const start = async () => {
    await userEvent.click(
      screen.getByRole('button', { name: 'Start coding task' }),
    );
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Repository' }),
      'payments',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
  };

  it('starts the task in the session, then reads the conversation again', async () => {
    const api = mockApi({
      startAsyncTask: jest.fn().mockResolvedValue({}),
      getSession: jest.fn().mockResolvedValue(
        detail({
          items: items(user('hi'), answer('ok'), answer('Task was started')),
        }),
      ),
    });
    await open(api, { inputConfig: { directStarts } });

    await start();

    expect(await screen.findByText('Task was started')).toBeInTheDocument();
    expect(api.startAsyncTask.mock.calls).toEqual([
      ['s-1', { sourceId: 'coding', input: { repo: 'payments' } }],
    ]);
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it('shows the error of a task that did not start, and still reads the conversation again', async () => {
    const api = mockApi({
      startAsyncTask: jest.fn().mockResolvedValue({ error: 'no worker' }),
    });
    await open(api, { inputConfig: { directStarts } });

    await start();

    expect(await screen.findByText('no worker')).toBeInTheDocument();
    await waitFor(() => expect(api.getSession).toHaveBeenCalledWith('s-1'));
  });
});
