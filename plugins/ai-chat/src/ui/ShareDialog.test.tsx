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

import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  ChatShare,
  ChatShareRecipient,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { answer, detail, items, mockApi, session, user } from '../testData';
import { SessionView } from './SessionView';
import { TranslationProvider } from '../__testUtils__/translation';

function renderView(ui: ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>, {
    wrapper: TranslationProvider,
  });
}

function shareFixture(overrides: Partial<ChatShare> = {}): ChatShare {
  return {
    id: 'sh-1',
    audience: 'subject',
    subjectRef: 'user:default/bob',
    mode: 'snapshot',
    upToSeq: 2,
    expired: false,
    createdBy: 'user:default/guest',
    createdAt: '2026-01-01T10:00:00.000Z',
    ...overrides,
  };
}

/** Searches the recipient menu and picks the candidate with this subject ref. */
async function pickRecipient(subjectRef: string, text = subjectRef) {
  const input = screen.getByRole('combobox', { name: 'Recipient' });
  await userEvent.clear(input);
  await userEvent.type(input, text);
  const list = await screen.findByRole('listbox', { name: 'Recipients' });
  const options = await within(list).findAllByRole('option');
  const option = options.find(item => item.textContent?.includes(subjectRef));
  if (!option) throw new Error(`No candidate ${subjectRef}`);
  await userEvent.click(option);
  await screen.findByRole('button', { name: 'Change recipient' });
}

describe('SessionView sharing UI and fork (P2-05)', () => {
  it('shows SH-07 disclosure text, group warning, and creates/refreshes/stops shares', async () => {
    const existing = shareFixture();
    const refreshed = shareFixture({ upToSeq: 4 });
    const createdGroup = shareFixture({
      id: 'sh-2',
      subjectRef: 'group:default/sre',
      mode: 'snapshot',
    });
    const api = mockApi({
      listShares: jest.fn().mockResolvedValue([existing]),
      createShare: jest.fn().mockResolvedValue(createdGroup),
      updateShare: jest.fn().mockResolvedValue(refreshed),
      revokeShare: jest.fn().mockResolvedValue(undefined),
    });

    renderView(
      <SessionView
        api={api}
        detail={detail({ items: items(user('hi'), answer('hello')) })}
        toolsets={[]}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    const dialog = screen.getByRole('region', { name: 'Share conversation' });
    expect(dialog).toHaveTextContent(
      'Recipients will see tool outputs retrieved with your permissions.',
    );
    expect(dialog).toHaveTextContent(
      'Recipients can copy this conversation into their own session. Copied messages, plans, images, references, and the page each message was sent from cannot be taken back.',
    );
    expect(dialog).toHaveTextContent(
      'References attached to messages are shared even when tool outputs are not included.',
    );
    expect(
      screen.queryByText(/anyone who joins the group later/i),
    ).not.toBeInTheDocument();

    // Typing a group ref reveals the group membership warning (SH-07).
    await pickRecipient('group:default/sre', 'sre');
    expect(
      screen.getByText(/anyone who joins the group later/i),
    ).toBeInTheDocument();

    // Create a share.
    await userEvent.click(screen.getByRole('button', { name: 'Create share' }));
    expect(api.createShare).toHaveBeenCalledWith(session.id, {
      audience: 'subject',
      subjectRef: 'group:default/sre',
      mode: 'snapshot',
      includeToolOutputs: true,
    });
    expect(await screen.findByText(/group:default\/sre/)).toBeInTheDocument();

    // Refresh existing snapshot share.
    const refreshButtons = screen.getAllByRole('button', { name: 'Refresh' });
    await userEvent.click(refreshButtons[0]);
    expect(api.updateShare).toHaveBeenCalledWith(session.id, 'sh-1', {
      refresh: true,
    });

    // Stop sharing removes it from the list.
    const stopButtons = screen.getAllByRole('button', { name: 'Stop sharing' });
    await userEvent.click(stopButtons[0]);
    expect(api.revokeShare).toHaveBeenCalledWith(session.id, 'sh-1');
    await waitFor(() =>
      expect(screen.queryByText(/user:default\/bob/)).not.toBeInTheDocument(),
    );
  });

  it('keeps the references notice when tool outputs are turned off', async () => {
    const api = mockApi({
      listShares: jest.fn().mockResolvedValue([]),
      createShare: jest.fn().mockResolvedValue(shareFixture()),
    });

    renderView(
      <SessionView
        api={api}
        detail={detail({ items: items(user('hi'), answer('hello')) })}
        toolsets={[]}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    const dialog = screen.getByRole('region', { name: 'Share conversation' });
    await userEvent.click(screen.getByLabelText('Include tool outputs'));
    expect(screen.getByLabelText('Include tool outputs')).not.toBeChecked();
    expect(dialog).toHaveTextContent(
      'References attached to messages are shared even when tool outputs are not included.',
    );

    await pickRecipient('user:default/bob', 'bob');
    await userEvent.click(screen.getByRole('button', { name: 'Create share' }));
    expect(api.createShare).toHaveBeenCalledWith(session.id, {
      audience: 'subject',
      subjectRef: 'user:default/bob',
      mode: 'snapshot',
      includeToolOutputs: false,
    });
  });

  it('shows the live-sharing banner at the top for owners and stops live sharing on click (SH-10)', async () => {
    const liveShare = shareFixture({
      id: 'sh-live',
      subjectRef: 'user:default/carol',
      mode: 'live',
      upToSeq: undefined,
      expiresAt: '2026-01-02T10:00:00.000Z',
      expired: false,
    });
    const api = mockApi({
      listShares: jest.fn().mockResolvedValue([liveShare]),
      revokeShare: jest.fn().mockResolvedValue(undefined),
    });

    renderView(
      <SessionView
        api={api}
        detail={detail({ items: items(user('hi'), answer('hello')) })}
        toolsets={[]}
      />,
    );

    const banner = await screen.findByRole('status', { name: 'Live sharing' });
    expect(banner).toHaveTextContent('user:default/carol');

    await userEvent.click(
      screen.getByRole('button', {
        name: 'Stop live sharing with user:default/carol',
      }),
    );
    expect(api.revokeShare).toHaveBeenCalledWith(session.id, 'sh-live');
    await waitFor(() =>
      expect(
        screen.queryByRole('status', { name: 'Live sharing' }),
      ).not.toBeInTheDocument(),
    );
  });

  it('renders read-only snapshot banner with timestamp, hides composer, and copies on click (SH-04, SH-12)', async () => {
    const forked = { ...session, id: 's-forked', ownerRef: 'user:default/bob' };
    const api = mockApi({
      forkSession: jest.fn().mockResolvedValue(forked),
    });
    const onForked = jest.fn();

    renderView(
      <SessionView
        api={api}
        detail={detail({
          items: items(user('question'), answer('reply')),
          shared: {
            mode: 'snapshot',
            snapshotAt: '2026-01-01T10:00:00.000Z',
          },
        })}
        toolsets={[]}
        onForked={onForked}
      />,
    );

    const banner = screen.getByRole('status', { name: 'Shared conversation' });
    expect(banner).toHaveTextContent('Shared snapshot');
    expect(banner).toHaveTextContent(
      new Date('2026-01-01T10:00:00.000Z').toLocaleString(),
    );
    expect(screen.queryByLabelText('Message')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Share' }),
    ).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Copy to my sessions' }),
    );
    expect(api.forkSession).toHaveBeenCalledWith(session.id);
    await waitFor(() => expect(onForked).toHaveBeenCalledWith(forked));
  });

  it('renders read-only live banner for a live sharee (SH-12)', () => {
    const api = mockApi();

    renderView(
      <SessionView
        api={api}
        detail={detail({
          items: items(user('question'), answer('reply')),
          shared: {
            mode: 'live',
            expiresAt: '2026-01-02T10:00:00.000Z',
          },
        })}
        toolsets={[]}
      />,
    );

    const banner = screen.getByRole('status', { name: 'Shared conversation' });
    expect(banner).toHaveTextContent('Shared live conversation');
    expect(banner).toHaveTextContent(
      new Date('2026-01-02T10:00:00.000Z').toLocaleString(),
    );
    expect(screen.queryByLabelText('Message')).not.toBeInTheDocument();
  });

  it('shows creation timestamp on snapshot shares and copies the conversation link', async () => {
    const existing = shareFixture({
      subjectRef: 'user:default/alice',
      createdAt: '2026-01-01T10:00:00.000Z',
    });
    const api = mockApi({
      listShares: jest.fn().mockResolvedValue([existing]),
    });
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    renderView(
      <SessionView
        api={api}
        detail={detail({ items: items(user('hi'), answer('hello')) })}
        toolsets={[]}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    const list = await screen.findByRole('list', { name: 'Active shares' });
    expect(list).toHaveTextContent(
      `user:default/alice (snapshot, created ${new Date(
        '2026-01-01T10:00:00.000Z',
      ).toLocaleString()})`,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/ai-chat/${session.id}`,
    );
    expect(
      await screen.findByRole('button', { name: 'Link copied' }),
    ).toBeInTheDocument();

    // Clipboard failure shows an alert instead of crashing.
    writeText.mockRejectedValueOnce(new Error('denied'));
    await userEvent.click(screen.getByRole('button', { name: 'Link copied' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not copy the conversation link.',
    );
  });
});

const SIGNED_IN_TEXT = 'Anyone signed in with the link';

function signedInConfig(enabled: boolean) {
  return jest.fn(async () => ({
    ...(await mockApi().getInputConfig()),
    sharing: { signedInUsers: enabled },
  }));
}

async function openShareDialog() {
  await userEvent.click(screen.getByRole('button', { name: 'Share' }));
  return screen.getByRole('region', { name: 'Share conversation' });
}

const copyLinkButton = () =>
  screen.queryByRole('button', { name: 'Copy link' });

describe('ShareDialog: new recipient menu and Copy link', () => {
  const view = (api: ReturnType<typeof mockApi>) =>
    renderView(
      <SessionView
        api={api}
        detail={detail({ items: items(user('hi'), answer('hello')) })}
        toolsets={[]}
      />,
    );

  it('shows Copy link only while a share that is not cancelled exists, for a named share', async () => {
    const created = shareFixture({
      id: 'sh-new',
      subjectRef: 'user:default/bob',
    });
    const api = mockApi({
      listShares: jest.fn().mockResolvedValue([]),
      createShare: jest.fn().mockResolvedValue(created),
      revokeShare: jest.fn().mockResolvedValue(undefined),
    });
    view(api);
    const dialog = await openShareDialog();
    await waitFor(() => expect(api.listShares).toHaveBeenCalled());
    expect(copyLinkButton()).not.toBeInTheDocument();

    await pickRecipient('user:default/bob', 'bob');
    await userEvent.click(screen.getByRole('button', { name: 'Create share' }));
    expect(
      await within(dialog).findByRole('button', { name: 'Copy link' }),
    ).toBeInTheDocument();

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Stop sharing' }),
    );
    await waitFor(() => expect(copyLinkButton()).not.toBeInTheDocument());
  });

  it('shows Copy link after a signed-in share is created and hides it after the last share is stopped', async () => {
    const created = shareFixture({
      id: 'sh-all',
      audience: 'signed-in',
      subjectRef: undefined,
    });
    const api = mockApi({
      getInputConfig: signedInConfig(true),
      listShares: jest.fn().mockResolvedValue([]),
      createShare: jest.fn().mockResolvedValue(created),
      revokeShare: jest.fn().mockResolvedValue(undefined),
    });
    view(api);
    const dialog = await openShareDialog();
    await waitFor(() => expect(api.listShares).toHaveBeenCalled());
    expect(copyLinkButton()).not.toBeInTheDocument();

    await userEvent.click(
      await screen.findByRole('radio', { name: SIGNED_IN_TEXT }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create share' }));
    expect(api.createShare).toHaveBeenCalledWith(session.id, {
      audience: 'signed-in',
      mode: 'snapshot',
      includeToolOutputs: false,
    });
    expect(
      await within(dialog).findByRole('button', { name: 'Copy link' }),
    ).toBeInTheDocument();
    const list = within(dialog).getByRole('list', { name: 'Active shares' });
    expect(list).toHaveTextContent(SIGNED_IN_TEXT);

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Stop sharing' }),
    );
    await waitFor(() => expect(copyLinkButton()).not.toBeInTheDocument());
  });

  it('does not show Copy link while the list of shares is loading', async () => {
    let resolve: (shares: ChatShare[]) => void = () => undefined;
    const api = mockApi({
      listShares: jest.fn(
        () =>
          new Promise<ChatShare[]>(r => {
            resolve = r;
          }),
      ),
    });
    view(api);
    await openShareDialog();
    expect(copyLinkButton()).not.toBeInTheDocument();
    resolve([shareFixture()]);
    expect(
      await screen.findByRole('button', { name: 'Copy link' }),
    ).toBeInTheDocument();
  });

  it('keeps Copy link when only an expired live share is left', async () => {
    const api = mockApi({
      listShares: jest.fn().mockResolvedValue([
        shareFixture({
          mode: 'live',
          upToSeq: undefined,
          expiresAt: '2026-01-02T10:00:00.000Z',
          expired: true,
        }),
      ]),
    });
    view(api);
    await openShareDialog();
    expect(
      await screen.findByRole('button', { name: 'Copy link' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('list', { name: 'Active shares' }),
    ).toHaveTextContent('expired');
  });

  it('shows an error when the list of shares cannot be loaded', async () => {
    const api = mockApi({
      listShares: jest.fn().mockRejectedValue(new Error('shares unavailable')),
    });
    view(api);
    // With the dialog closed, the page shows the error.
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load the shares: shares unavailable',
    );
    const dialog = await openShareDialog();
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Could not load the shares: shares unavailable',
    );
    expect(copyLinkButton()).not.toBeInTheDocument();
  });

  it('searches 250 ms after typing stops', async () => {
    const api = mockApi();
    view(api);
    await openShareDialog();
    const input = screen.getByRole('combobox', { name: 'Recipient' });
    await waitFor(() =>
      expect(api.searchShareRecipients).toHaveBeenCalledWith(''),
    );
    api.searchShareRecipients.mockClear();

    jest.useFakeTimers();
    try {
      const typer = userEvent.setup({
        advanceTimers: jest.advanceTimersByTime,
      });
      await typer.type(input, 'bo');
      expect(api.searchShareRecipients).not.toHaveBeenCalled();
      jest.advanceTimersByTime(200);
      await typer.type(input, 'b');
      jest.advanceTimersByTime(249);
      expect(api.searchShareRecipients).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(api.searchShareRecipients).toHaveBeenCalledTimes(1);
      expect(api.searchShareRecipients).toHaveBeenCalledWith('bob');
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not let an older search that returns late overwrite a newer one', async () => {
    type List = { items: ChatShareRecipient[]; truncated: boolean };
    const pending = new Map<string, (list: List) => void>();
    const api = mockApi({
      searchShareRecipients: jest.fn(
        (q: string) =>
          new Promise<List>(r => {
            pending.set(q, r);
          }),
      ),
    });
    view(api);
    await openShareDialog();
    const input = screen.getByRole('combobox', { name: 'Recipient' });

    await userEvent.type(input, 'b');
    await waitFor(() => expect(pending.has('b')).toBe(true));
    await userEvent.type(input, 'o');
    await waitFor(() => expect(pending.has('bo')).toBe(true));

    const list = () => screen.getByRole('listbox', { name: 'Recipients' });
    pending.get('bo')!({
      items: [
        { subjectRef: 'user:default/bob', title: 'Newer Bob', kind: 'User' },
      ],
      truncated: false,
    });
    expect(await screen.findByText('Newer Bob')).toBeInTheDocument();

    pending.get('b')!({
      items: [
        { subjectRef: 'user:default/ben', title: 'Older Ben', kind: 'User' },
      ],
      truncated: false,
    });
    await waitFor(() => expect(list()).toHaveTextContent('Newer Bob'));
    expect(screen.queryByText('Older Ben')).not.toBeInTheDocument();
  });

  it('searches, selects and creates with the keyboard only', async () => {
    const created = shareFixture({
      id: 'sh-k',
      subjectRef: 'group:default/sre',
    });
    const api = mockApi({ createShare: jest.fn().mockResolvedValue(created) });
    view(api);
    await openShareDialog();
    const input = screen.getByRole('combobox', { name: 'Recipient' });
    input.focus();
    expect(input).toHaveFocus();
    await userEvent.keyboard('sr');
    const list = await screen.findByRole('listbox', { name: 'Recipients' });
    await within(list).findByText('SRE');
    // The first option is active; ArrowDown moves to the group, Enter picks it.
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(
      await screen.findByRole('button', { name: 'Change recipient' }),
    ).toBeInTheDocument();

    const create = screen.getByRole('button', { name: 'Create share' });
    for (let i = 0; i < 12 && document.activeElement !== create; i++) {
      await userEvent.tab();
    }
    expect(create).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() =>
      expect(api.createShare).toHaveBeenCalledWith(session.id, {
        audience: 'subject',
        subjectRef: 'group:default/sre',
        mode: 'snapshot',
        includeToolOutputs: true,
      }),
    );
  });

  it('sends viaRef when the candidate was found through another entity', async () => {
    const api = mockApi({
      searchShareRecipients: jest.fn().mockResolvedValue({
        items: [
          {
            subjectRef: 'group:default/payments',
            title: 'Payments Team',
            kind: 'Group',
            via: {
              entityRef: 'system:default/payments',
              title: 'Payments',
              kind: 'System',
            },
          },
        ],
        truncated: false,
      }),
      createShare: jest
        .fn()
        .mockResolvedValue(
          shareFixture({ subjectRef: 'group:default/payments' }),
        ),
    });
    view(api);
    const dialog = await openShareDialog();
    expect(
      await screen.findByText('Payments → Payments Team'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByText('Payments → Payments Team'));
    expect(within(dialog).getByRole('note')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create share' }));
    await waitFor(() =>
      expect(api.createShare).toHaveBeenCalledWith(session.id, {
        audience: 'subject',
        subjectRef: 'group:default/payments',
        viaRef: 'system:default/payments',
        mode: 'snapshot',
        includeToolOutputs: true,
      }),
    );
  });

  it('says when nothing matches', async () => {
    const api = mockApi({
      searchShareRecipients: jest
        .fn()
        .mockResolvedValue({ items: [], truncated: false }),
    });
    view(api);
    await openShareDialog();
    expect(
      await screen.findByText(
        'No match. You can only find entities that you can see in the catalog.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create share' })).toBeDisabled();
  });

  it('unchecks tool outputs for signed-in shares unless the user changed it, and shows the warnings of each choice', async () => {
    const api = mockApi({ getInputConfig: signedInConfig(true) });
    view(api);
    const dialog = await openShareDialog();
    const outputs = screen.getByLabelText('Include tool outputs');
    expect(outputs).toBeChecked();
    expect(dialog).toHaveTextContent(
      'Recipients will see tool outputs retrieved with your permissions.',
    );

    await userEvent.click(
      await screen.findByRole('radio', { name: SIGNED_IN_TEXT }),
    );
    expect(outputs).not.toBeChecked();
    expect(dialog).toHaveTextContent(
      'Anyone who can sign in to Backstage and has the link can read this conversation, including people who join later.',
    );
    expect(dialog).not.toHaveTextContent(
      'Recipients will see tool outputs retrieved with your permissions.',
    );
    expect(dialog).not.toHaveTextContent(
      'They will see tool outputs retrieved with your permissions',
    );

    await userEvent.click(outputs);
    expect(outputs).toBeChecked();
    expect(dialog).toHaveTextContent(
      'They will see tool outputs retrieved with your permissions, even if their own permissions do not allow it.',
    );

    // The user changed the checkbox, so switching keeps it.
    await userEvent.click(
      screen.getByRole('radio', { name: 'Specific people or groups' }),
    );
    expect(outputs).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: SIGNED_IN_TEXT }));
    expect(outputs).toBeChecked();
  });

  it.each([
    ['says signed-in sharing is off', signedInConfig(false)],
    ['does not send the sharing field', undefined],
  ])(
    'does not offer signed-in sharing when input-config %s',
    async (_name, getInputConfig) => {
      const api = mockApi(getInputConfig ? { getInputConfig } : {});
      view(api);
      await openShareDialog();
      await waitFor(() => expect(api.getInputConfig).toHaveBeenCalled());
      await screen.findByRole('combobox', { name: 'Recipient' });
      expect(
        screen.queryByRole('radio', { name: SIGNED_IN_TEXT }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText('Share with')).not.toBeInTheDocument();
    },
  );

  it('does not re-fetch input-config when reopening ShareDialog', async () => {
    const api = mockApi({ getInputConfig: signedInConfig(true) });
    view(api);

    await openShareDialog();
    await screen.findByRole('radio', { name: SIGNED_IN_TEXT });
    expect(api.getInputConfig).toHaveBeenCalledTimes(1);

    await userEvent.click(
      screen.getByRole('button', { name: 'Close share dialog' }),
    );
    await openShareDialog();
    await screen.findByRole('radio', { name: SIGNED_IN_TEXT });
    expect(api.getInputConfig).toHaveBeenCalledTimes(1);
  });
});

describe('ShareDialog: review fixes of the recipient menu', () => {
  const view = (api: ReturnType<typeof mockApi>) =>
    renderView(
      <SessionView
        api={api}
        detail={detail({ items: items(user('hi'), answer('hello')) })}
        toolsets={[]}
      />,
    );

  const manyRecipients = Array.from({ length: 12 }, (_, i) => ({
    subjectRef: `user:default/person-${i}`,
    title: `Person ${i}`,
    kind: 'User',
  }));

  it('scrolls the highlighted row into view when the arrow keys move it', async () => {
    const scrollIntoView = jest.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const api = mockApi({
        searchShareRecipients: jest
          .fn()
          .mockResolvedValue({ items: manyRecipients, truncated: false }),
      });
      view(api);
      await openShareDialog();
      const input = screen.getByRole('combobox', { name: 'Recipient' });
      const list = await screen.findByRole('listbox', { name: 'Recipients' });
      await within(list).findByText('Person 11');
      input.focus();
      scrollIntoView.mockClear();
      for (let i = 0; i < 7; i++) {
        await userEvent.keyboard('{ArrowDown}');
      }
      const options = within(list).getAllByRole('option');
      expect(options[7]).toHaveAttribute('aria-selected', 'true');
      expect(scrollIntoView.mock.instances).toContain(options[7]);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('ignores Enter and the arrow keys while an input method is composing', async () => {
    const api = mockApi();
    view(api);
    await openShareDialog();
    const input = screen.getByRole('combobox', { name: 'Recipient' });
    const list = await screen.findByRole('listbox', { name: 'Recipients' });
    await within(list).findByText('SRE');
    input.focus();

    fireEvent.keyDown(input, { key: 'ArrowDown', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    fireEvent.keyDown(input, { key: 'ArrowDown', keyCode: 229 });
    expect(
      screen.queryByRole('button', { name: 'Change recipient' }),
    ).not.toBeInTheDocument();
    expect(within(list).getAllByRole('option')[0]).toHaveAttribute(
      'aria-selected',
      'true',
    );

    // Without a composition, the same keys move and select.
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(
      await screen.findByRole('button', { name: 'Change recipient' }),
    ).toBeInTheDocument();
  });

  it('clears the search box after a share is created', async () => {
    const api = mockApi({
      createShare: jest
        .fn()
        .mockResolvedValue(shareFixture({ subjectRef: 'user:default/bob' })),
    });
    view(api);
    await openShareDialog();
    await pickRecipient('user:default/bob', 'bob');
    await userEvent.click(screen.getByRole('button', { name: 'Create share' }));
    await waitFor(() => expect(api.createShare).toHaveBeenCalled());
    const input = await screen.findByRole('combobox', { name: 'Recipient' });
    expect(input).toHaveValue('');
    await userEvent.click(input);
    const list = await screen.findByRole('listbox', { name: 'Recipients' });
    expect(await within(list).findByText('Bob')).toBeInTheDocument();
  });

  it('opens the list again when the search box is clicked after Escape', async () => {
    const api = mockApi();
    view(api);
    await openShareDialog();
    const input = screen.getByRole('combobox', { name: 'Recipient' });
    await screen.findByRole('listbox', { name: 'Recipients' });
    input.focus();
    await userEvent.keyboard('{Escape}');
    expect(
      screen.queryByRole('listbox', { name: 'Recipients' }),
    ).not.toBeInTheDocument();
    await userEvent.click(input);
    expect(
      await screen.findByRole('listbox', { name: 'Recipients' }),
    ).toBeInTheDocument();
  });

  it('loads the list of shares again when the dialog is opened after a failed load', async () => {
    const api = mockApi({
      listShares: jest
        .fn()
        .mockRejectedValueOnce(new Error('shares unavailable'))
        .mockResolvedValueOnce([shareFixture()]),
    });
    view(api);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not load the shares: shares unavailable',
    );
    expect(api.listShares).toHaveBeenCalledTimes(1);

    const dialog = await openShareDialog();
    await waitFor(() => expect(api.listShares).toHaveBeenCalledTimes(2));
    expect(
      await within(dialog).findByRole('button', { name: 'Copy link' }),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('returns focus to the recipient search box after clicking Change', async () => {
    const api = mockApi();
    view(api);
    await openShareDialog();
    await pickRecipient('user:default/bob', 'bob');

    await userEvent.click(
      screen.getByRole('button', { name: 'Change recipient' }),
    );

    const input = await screen.findByRole('combobox', { name: 'Recipient' });
    expect(input).toHaveFocus();
  });
});
