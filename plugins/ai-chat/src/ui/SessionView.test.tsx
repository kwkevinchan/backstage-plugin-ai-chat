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

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderInTestApp } from '@backstage/test-utils';
import type { ChatSession } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  answer,
  call,
  detail,
  items,
  mockApi,
  run,
  session,
  user,
} from '../testData';
import { SessionView } from './SessionView';
import {
  running,
  waiting,
  open,
  answerStream,
} from './__testUtils__/sessionView';

describe('the thread', () => {
  it('shows a table of the answer, and no image of it', async () => {
    const api = mockApi();
    await open(
      api,
      detail({
        items: items(
          user('table'),
          answer(
            '| Service | Restarts |\n| --- | --- |\n| payments | 1 |\n\n![x](https://example.test/x.png)',
          ),
        ),
      }),
    );
    const table = await screen.findByRole('table');
    expect(within(table).getByRole('cell', { name: 'payments' })).toBeVisible();
    expect(document.querySelector('img')).toBeNull();
  });

  it('decides a call from its card: the decision goes to the backend with the call id', async () => {
    const api = mockApi();
    api.decide.mockResolvedValue(answerStream());
    await open(api, waiting());
    const card = await screen.findByRole('region', {
      name: 'Approval: Restart service',
    });
    await userEvent.click(within(card).getByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(api.decide).toHaveBeenCalledTimes(1));
    expect(api.decide.mock.calls[0].slice(0, 3)).toEqual([
      's-1',
      'c1',
      expect.objectContaining({ approved: true }),
    ]);
  });

  it('does not stop the run on Escape in the box', async () => {
    const api = mockApi();
    const box = await open(api, waiting());
    await userEvent.type(box, 'draft{Escape}');
    expect(api.cancelRun).not.toHaveBeenCalled();
    expect(box).toHaveValue('draft');
    expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
  });

  it('stops a run that waits for a decision', async () => {
    const api = mockApi();
    await open(api, waiting());
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() =>
      expect(api.cancelRun).toHaveBeenCalledWith('s-1', 'r-1'),
    );
  });

  it('shows no empty message while the answer has not started', async () => {
    const api = mockApi();
    await open(api, running());
    expect(
      document.querySelectorAll('[class*="chat-message-assistant"]'),
    ).toHaveLength(0);
    expect(screen.getByText('start the work')).toBeInTheDocument();
  });

  it('has a disabled Send while the box is empty, and sends with it when no run goes on', async () => {
    const api = mockApi();
    api.sendMessage.mockResolvedValue(answerStream());
    const box = await open(api, detail());
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    await userEvent.type(box, 'hello');
    expect(send).toBeEnabled();
    await userEvent.click(send);
    await waitFor(() => expect(api.sendMessage).toHaveBeenCalledTimes(1));
    expect(box).toHaveValue('');
  });
});

describe('what the model saw (D-34)', () => {
  const ended = (shared?: boolean) =>
    detail({
      items: items(user('which service?'), answer('service-a', 1)),
      runs: [
        {
          ...run('completed'),
          usage: { steps: 1, toolCalls: 0, elapsedSeconds: 1 },
        },
      ],
      ...(shared && { shared: { mode: 'live' as const } }),
    });

  it('reads the model inputs of the run of the session for the owner', async () => {
    const api = mockApi();
    await open(api, ended());

    await userEvent.click(await screen.findByText('What the model saw'));

    expect(api.listModelInputs).toHaveBeenCalledWith('s-1', 'r-1');
    expect(
      await screen.findByText('Nothing was recorded for this answer.'),
    ).toBeInTheDocument();
  });

  it('is not offered to a sharee', async () => {
    const api = mockApi();
    // A sharee has no box to write in.
    await renderInTestApp(
      <SessionView api={api} detail={ended(true)} toolsets={[]} />,
      { routeEntries: ['/ai-chat/s-1'] },
    );

    expect(await screen.findByText('service-a')).toBeInTheDocument();
    expect(screen.queryByText('What the model saw')).not.toBeInTheDocument();
    expect(api.listModelInputs).not.toHaveBeenCalled();
  });
});

describe('SessionView fork actions', () => {
  it('forks the whole own session from the toolbar Fork button and shows Forking… while in flight', async () => {
    let resolveFork!: (s: ChatSession) => void;
    const forked = { ...session, id: 's-forked' };
    const api = mockApi({
      forkSession: jest.fn(
        () =>
          new Promise<ChatSession>(resolve => {
            resolveFork = resolve;
          }),
      ),
    });
    const onForked = jest.fn();

    await renderInTestApp(
      <SessionView
        api={api}
        detail={detail({
          items: items(user('first'), answer('reply one')),
        })}
        toolsets={[]}
        onForked={onForked}
      />,
      { routeEntries: ['/ai-chat/s-1'] },
    );

    const forkBtn = await screen.findByRole('button', { name: 'Fork' });
    await userEvent.click(forkBtn);

    expect(api.forkSession).toHaveBeenCalledWith('s-1');
    const inFlightBtn = screen.getByRole('button', { name: 'Forking…' });
    expect(inFlightBtn).toBeDisabled();

    resolveFork(forked);
    await waitFor(() => expect(onForked).toHaveBeenCalledWith(forked));
  });

  it('forks from a specific message with upToSeq and shows errors in the alert banner', async () => {
    const forked = { ...session, id: 's-branch' };
    const api = mockApi({
      forkSession: jest
        .fn()
        .mockResolvedValueOnce(forked)
        .mockRejectedValueOnce(new Error('Fork failed on server')),
    });
    const onForked = jest.fn();

    await renderInTestApp(
      <SessionView
        api={api}
        detail={detail({
          items: items(
            user('turn one'),
            call('c1'),
            {
              kind: 'tool_result',
              callId: 'c1',
              status: 'ok',
              output: { ok: true },
              runId: 'r-1',
            },
            answer('answer one'),
            { kind: 'user_message', text: 'turn two', runId: 'r-2' },
            { kind: 'agent_message', text: 'answer two', runId: 'r-2' },
          ),
        })}
        toolsets={[]}
        onForked={onForked}
      />,
      { routeEntries: ['/ai-chat/s-1'] },
    );

    const buttons = await screen.findAllByRole('button', {
      name: 'Fork from here',
    });
    expect(buttons).toHaveLength(4);

    // Click Fork from here on the first assistant reply (items seq 2..4 -> upToSeq 4).
    await userEvent.click(buttons[1]);
    expect(api.forkSession).toHaveBeenCalledWith('s-1', { upToSeq: 4 });
    await waitFor(() => expect(onForked).toHaveBeenCalledWith(forked));

    // Clicking another message when fork fails shows the error banner.
    await userEvent.click(buttons[0]);
    expect(api.forkSession).toHaveBeenLastCalledWith('s-1', { upToSeq: 1 });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Fork failed on server',
    );
  });
});

describe('progressive tool loading in SessionView', () => {
  it('reloads session tools and updates the on-demand hint after switching models', async () => {
    const listSessionTools = jest
      .fn()
      .mockResolvedValueOnce([
        {
          id: 'load_tools',
          title: 'Load tools',
          description: 'Load tools on demand',
          readOnly: true,
        },
        {
          id: 'k8s:get-pods',
          title: 'Get pods',
          description: 'Get pods',
          readOnly: true,
          onDemand: true,
        },
        {
          id: 'k8s:get-logs',
          title: 'Get logs',
          description: 'Get logs',
          readOnly: true,
          onDemand: true,
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'k8s:get-pods',
          title: 'Get pods',
          description: 'Get pods',
          readOnly: true,
        },
      ]);
    const updateSession = jest.fn().mockResolvedValue({
      ...session,
      modelId: 'full-model',
      enabledToolsets: ['k8s'],
    });
    const api = mockApi({ listSessionTools, updateSession });

    await renderInTestApp(
      <SessionView
        api={api}
        detail={detail({
          session: {
            ...session,
            modelId: 'default-model',
            enabledToolsets: ['k8s'],
          },
          items: items(user('hi'), answer('ok')),
        })}
        toolsets={[
          { id: 'k8s', title: 'Kubernetes', default: true, egress: false },
        ]}
        inputConfig={{
          insertMaxPerRun: 5,
          queueMaxMessages: 5,
          images: {
            enabled: false,
            mediaTypes: [],
            maxPerMessage: 0,
            maxBytes: 0,
            maxBytesPerInput: 0,
            maxPendingPerSession: 0,
          },
          references: { maxPerMessage: 0, maxTextLength: 0 },
          models: [
            {
              id: 'default-model',
              title: 'Default model',
              images: false,
              reasoning: false,
            },
            {
              id: 'full-model',
              title: 'Full tools model',
              images: false,
              reasoning: false,
            },
          ],
          agentModels: {
            default: {
              defaultModelId: 'default-model',
              allowedModelIds: ['default-model', 'full-model'],
            },
          },
        }}
      />,
      { routeEntries: ['/ai-chat/s-1'] },
    );

    await waitFor(() => expect(listSessionTools).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByText(/Toolsets \(1 of 1 on\)/));
    expect(
      await screen.findByText(
        '2 tools. The assistant loads a tool only when it needs it.',
      ),
    ).toBeInTheDocument();

    const modelSelect = screen.getByLabelText('Model');
    await userEvent.selectOptions(modelSelect, 'full-model');

    await waitFor(() =>
      expect(updateSession).toHaveBeenCalledWith('s-1', {
        modelId: 'full-model',
      }),
    );
    await waitFor(() => expect(listSessionTools).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        screen.queryByText(
          /The assistant loads a tool only when it needs it\./,
        ),
      ).not.toBeInTheDocument(),
    );
  });
});
