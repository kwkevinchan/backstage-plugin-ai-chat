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

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { Button } from '@backstage/ui';
import { EntityDisplayName } from '@backstage/plugin-catalog-react';
import { RiCheckLine, RiLink } from '@remixicon/react';
import type {
  ChatShare,
  ChatShareAudience,
  ChatShareMode,
  ChatShareRecipient,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';
import { describeError } from '../application/describeError';
import { cx } from './styles';

/** How long the recipient search waits after the last key before it searches. */
export const SHARE_RECIPIENT_SEARCH_DEBOUNCE_MS = 250;

/** The longest search text that `GET /share-recipients` accepts. */
const MAX_SEARCH_LENGTH = 200;

const ANYONE_SIGNED_IN = 'Anyone signed in with the link';

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

/** The key of one candidate: the subject, and the entity it was found through. */
export function recipientKey(item: ChatShareRecipient): string {
  return `${item.subjectRef}|${item.via?.entityRef ?? ''}`;
}

/** The name of a candidate: "Payments → Payments Team" when found through another entity. */
export function recipientName(item: ChatShareRecipient): string {
  return item.via ? `${item.via.title} → ${item.title}` : item.title;
}

function isSignedInShare(share: ChatShare): boolean {
  return share.audience === 'signed-in';
}

/**
 * The recipient of a share in the list and in the "Live sharing with" banner:
 * the display name of a named user or group with its ref next to it, or
 * "Anyone signed in with the link".
 */
export function ShareRecipientLabel(props: { share: ChatShare }) {
  const { share } = props;
  if (isSignedInShare(share) || !share.subjectRef) {
    return <span className={cx('share-recipient')}>{ANYONE_SIGNED_IN}</span>;
  }
  return (
    <span className={cx('share-recipient')}>
      <EntityDisplayName entityRef={share.subjectRef} hideIcon />
      <span className={cx('share-recipient-ref')}>{share.subjectRef}</span>
    </span>
  );
}

/** A name of a share for an accessible label. */
export function shareRecipientText(share: ChatShare): string {
  return isSignedInShare(share) || !share.subjectRef
    ? ANYONE_SIGNED_IN
    : share.subjectRef;
}

type Search =
  | { state: 'loading' }
  | { state: 'done'; items: ChatShareRecipient[]; truncated: boolean }
  | { state: 'error'; message: string };

/**
 * The search menu of "Specific people or groups": a combobox whose listbox
 * shows the candidates of `GET /share-recipients`. It searches 250 ms after
 * typing stops, and a response of an earlier search that arrives late is
 * dropped. Arrow keys move the active option, Enter selects it, Escape
 * closes the list.
 */
function RecipientSearch(props: {
  api: AiChatApi;
  disabled: boolean;
  selected: ChatShareRecipient | undefined;
  onSelect(item: ChatShareRecipient | undefined): void;
}) {
  const { api, disabled, selected, onSelect } = props;
  const id = useId();
  const listId = `${id}-list`;
  const inputRef = useRef<HTMLInputElement>(null);
  const focusInputRef = useRef(false);
  const [term, setTerm] = useState('');
  const [search, setSearch] = useState<Search>({ state: 'loading' });
  const [open, setOpen] = useState(true);
  const [active, setActive] = useState(-1);

  useEffect(() => {
    if (!selected && focusInputRef.current) {
      focusInputRef.current = false;
      inputRef.current?.focus();
    }
  }, [selected]);

  useEffect(() => {
    if (selected) return () => undefined;
    let cancelled = false;
    setSearch({ state: 'loading' });
    const trimmed = term.trim();
    const timer = setTimeout(
      () => {
        api.searchShareRecipients(trimmed).then(
          response => {
            if (cancelled) return;
            setSearch({
              state: 'done',
              items: response.items,
              truncated: response.truncated,
            });
            setActive(response.items.length > 0 ? 0 : -1);
          },
          error => {
            if (cancelled) return;
            setSearch({ state: 'error', message: describeError(error) });
            setActive(-1);
          },
        );
      },
      trimmed ? SHARE_RECIPIENT_SEARCH_DEBOUNCE_MS : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, term, selected]);

  // Keep the highlighted row visible: the list shows about five rows.
  useEffect(() => {
    if (!open || active < 0) return;
    const option = document.getElementById(`${id}-option-${active}`);
    option?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open, id, search]);

  if (selected) {
    return (
      <div className={cx('share-form-field')}>
        <span id={`${id}-label`}>Recipient</span>
        <div
          className={cx('share-recipient-selected')}
          aria-labelledby={`${id}-label`}
        >
          <span className={cx('share-recipient-name')}>
            {recipientName(selected)}
          </span>
          <span className={cx('share-recipient-meta')}>
            {selected.via ? `${selected.via.kind} · ` : ''}
            {selected.kind} · {selected.subjectRef}
          </span>
          <Button
            variant="tertiary"
            size="small"
            isDisabled={disabled}
            onPress={() => {
              focusInputRef.current = true;
              onSelect(undefined);
              setTerm('');
              setOpen(true);
            }}
            aria-label="Change recipient"
          >
            Change
          </Button>
        </div>
      </div>
    );
  }

  const items = search.state === 'done' ? search.items : [];
  const listOpen = open;
  const optionId = (index: number) => `${id}-option-${index}`;

  const choose = (item: ChatShareRecipient) => {
    onSelect(item);
    setOpen(false);
    // The search starts empty again after the share is created.
    setTerm('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // While an input method is composing text, Enter confirms the text and
    // the arrow keys move inside it; they are not menu keys.
    // keyCode 229: some browsers end a composition with this key.
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (items.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive(prev => {
        let next = prev + step;
        if (prev < 0) {
          next = step > 0 ? 0 : items.length - 1;
        }
        return (next + items.length) % items.length;
      });
    } else if (event.key === 'Enter') {
      if (listOpen && active >= 0 && items[active]) {
        event.preventDefault();
        choose(items[active]);
      }
    } else if (event.key === 'Escape') {
      if (open) {
        event.preventDefault();
        setOpen(false);
      }
    }
  };

  return (
    <div className={cx('share-form-field', 'share-recipient-search')}>
      <label htmlFor={`${id}-input`}>Recipient</label>
      <input
        ref={inputRef}
        id={`${id}-input`}
        type="text"
        role="combobox"
        aria-expanded={listOpen}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={
          listOpen && active >= 0 && items[active]
            ? optionId(active)
            : undefined
        }
        autoComplete="off"
        maxLength={MAX_SEARCH_LENGTH}
        value={term}
        placeholder="Search people or groups by name"
        disabled={disabled}
        onClick={() => setOpen(true)}
        onChange={event => {
          setTerm(event.target.value);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
      />
      {listOpen && (
        <div className={cx('share-recipient-results')}>
          {search.state === 'loading' && (
            <div className={cx('share-recipient-note')} role="status">
              Searching…
            </div>
          )}
          {search.state === 'error' && (
            <div className={cx('chat-error')} role="alert">
              Could not search the recipients: {search.message}
            </div>
          )}
          {search.state === 'done' && items.length === 0 && (
            <div className={cx('share-recipient-note')} role="status">
              No match. You can only find entities that you can see in the
              catalog.
            </div>
          )}
          <ul
            id={listId}
            role="listbox"
            aria-label="Recipients"
            className={cx('share-recipient-list')}
            hidden={items.length === 0}
          >
            {items.map((item, index) => (
              <li
                key={recipientKey(item)}
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                className={cx(
                  'share-recipient-option',
                  index === active && 'share-recipient-option-active',
                )}
                // The option is chosen on mouse down, before the input loses focus.
                onMouseDown={event => event.preventDefault()}
                onClick={() => choose(item)}
                // Keyboard selection is on the combobox input (arrows and Enter).
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    choose(item);
                  }
                }}
                onMouseEnter={() => setActive(index)}
              >
                <span className={cx('share-recipient-name')}>
                  {recipientName(item)}
                </span>
                <span className={cx('share-recipient-meta')}>
                  {item.via ? `${item.via.kind} → ` : ''}
                  {item.kind} · {item.subjectRef}
                </span>
              </li>
            ))}
          </ul>
          {search.state === 'done' && search.truncated && (
            <div className={cx('share-recipient-note')} role="status">
              More matches exist. Type more of the name to narrow the search.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export interface ShareDialogProps {
  api: AiChatApi;
  sessionId: string;
  /** Full shareable URL for this session; defaults to the current origin + `/ai-chat/<sessionId>`. */
  shareUrl?: string;
  shares: ChatShare[];
  /**
   * Whether the list of shares is still loading, loaded, or failed to load.
   * Copy link is not shown while the list is loading.
   */
  sharesStatus?: 'loading' | 'loaded' | 'error';
  /** The error of loading the list of shares, shown in the dialog. */
  sharesLoadError?: string;
  onSharesChange(shares: ChatShare[]): void;
  onClose(): void;
}

/**
 * Panel for creating, refreshing, and revoking read-only shares of a session
 * (SH-07, SH-10).
 */
export function ShareDialog(props: ShareDialogProps) {
  const { api, sessionId, shares, onSharesChange, onClose } = props;
  const sharesStatus = props.sharesStatus ?? 'loaded';
  const [audience, setAudience] = useState<ChatShareAudience>('subject');
  const [selected, setSelected] = useState<ChatShareRecipient>();
  const [signedInAllowed, setSignedInAllowed] = useState(false);
  const [mode, setMode] = useState<ChatShareMode>('snapshot');
  const [includeToolOutputs, setIncludeToolOutputs] = useState(true);
  const toolOutputsTouchedRef = useRef(false);
  const [includeLaterToolOutputs, setIncludeLaterToolOutputs] = useState(false);
  const [hours, setHours] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const audienceName = useId();

  useEffect(
    () => () => {
      if (copiedTimerRef.current !== undefined) {
        clearTimeout(copiedTimerRef.current);
      }
    },
    [],
  );

  // Signed-in sharing is offered only when the backend says it is on. While
  // the answer is loading, when it fails, and with a backend that does not
  // send the field, the option is not shown.
  useEffect(() => {
    let cancelled = false;
    api.getInputConfig().then(
      config => {
        if (!cancelled) {
          setSignedInAllowed(config.sharing?.signedInUsers === true);
        }
      },
      () => {
        if (!cancelled) setSignedInAllowed(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api]);

  const chooseAudience = (next: ChatShareAudience) => {
    setAudience(next);
    if (!toolOutputsTouchedRef.current) {
      const checked = next === 'subject';
      setIncludeToolOutputs(checked);
      if (!checked) setIncludeLaterToolOutputs(false);
    }
  };

  const shareUrl =
    props.shareUrl ??
    `${
      typeof window !== 'undefined' ? window.location.origin : ''
    }/ai-chat/${encodeURIComponent(sessionId)}`;

  const copyLink = async () => {
    setError(undefined);
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('Clipboard is not available');
      }
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      if (copiedTimerRef.current !== undefined) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setError('Could not copy the conversation link.');
    }
  };

  const signedIn = audience === 'signed-in';
  const canCreate = signedIn || Boolean(selected);
  const isGroupTarget =
    !signedIn &&
    Boolean(selected?.subjectRef.toLowerCase().startsWith('group:'));
  // The list holds the shares that are not cancelled; an expired live share
  // is still one of them.
  const showCopyLink = sharesStatus !== 'loading' && shares.length > 0;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canCreate) return;
    setBusy(true);
    setError(undefined);
    try {
      const parsedHours = hours.trim() ? Number(hours.trim()) : undefined;
      const created = await api.createShare(sessionId, {
        ...(signedIn
          ? { audience: 'signed-in' as const }
          : {
              audience: 'subject' as const,
              subjectRef: selected!.subjectRef,
              ...(selected!.via && { viaRef: selected!.via.entityRef }),
            }),
        mode,
        includeToolOutputs,
        ...(mode === 'live' && {
          includeLaterToolOutputs,
          ...(parsedHours !== undefined &&
            !Number.isNaN(parsedHours) && { hours: parsedHours }),
        }),
      });
      onSharesChange([...shares, created]);
      setSelected(undefined);
      setHours('');
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  };

  const refresh = async (shareId: string) => {
    setBusy(true);
    setError(undefined);
    try {
      const updated = await api.updateShare(sessionId, shareId, {
        refresh: true,
      });
      onSharesChange(shares.map(s => (s.id === shareId ? updated : s)));
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (shareId: string) => {
    setBusy(true);
    setError(undefined);
    try {
      await api.revokeShare(sessionId, shareId);
      onSharesChange(shares.filter(s => s.id !== shareId));
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={cx('share-dialog')}
      role="region"
      aria-label="Share conversation"
    >
      <div className={cx('share-dialog-header')}>
        <h3>Share conversation</h3>
        <div className={cx('share-dialog-header-actions')}>
          {showCopyLink && (
            <Button
              variant="secondary"
              size="small"
              iconStart={
                copied ? <RiCheckLine size="1em" /> : <RiLink size="1em" />
              }
              onPress={copyLink}
            >
              {copied ? 'Link copied' : 'Copy link'}
            </Button>
          )}
          <Button
            variant="tertiary"
            size="small"
            onPress={onClose}
            aria-label="Close share dialog"
          >
            Close
          </Button>
        </div>
      </div>

      <div className={cx('share-disclosure')}>
        {signedIn ? (
          <>
            <p>
              Anyone who can sign in to Backstage and has the link can read this
              conversation, including people who join later.
            </p>
            {includeToolOutputs && (
              <p>
                They will see tool outputs retrieved with your permissions, even
                if their own permissions do not allow it.
              </p>
            )}
          </>
        ) : (
          <p>
            Recipients will see tool outputs retrieved with your permissions.
          </p>
        )}
        <p>
          References attached to messages are shared even when tool outputs are
          not included.
        </p>
        <p>
          Recipients can copy this conversation into their own session. Copied
          messages, plans, images, references, and the page each message was
          sent from cannot be taken back.
        </p>
        {isGroupTarget && (
          <p role="note">
            When sharing with a group, anyone who joins the group later will
            also be able to see this conversation.
          </p>
        )}
      </div>

      {props.sharesLoadError && (
        <div className={cx('chat-error')} role="alert">
          Could not load the shares: {props.sharesLoadError}
        </div>
      )}

      {error && (
        <div className={cx('chat-error')} role="alert">
          {error}
        </div>
      )}

      <form onSubmit={submit} className={cx('share-form')}>
        {signedInAllowed && (
          <fieldset className={cx('share-audience')}>
            <legend>Share with</legend>
            <label className={cx('share-form-checkbox')}>
              <input
                type="radio"
                name={audienceName}
                checked={!signedIn}
                onChange={() => chooseAudience('subject')}
                disabled={busy}
              />
              Specific people or groups
            </label>
            <label className={cx('share-form-checkbox')}>
              <input
                type="radio"
                name={audienceName}
                checked={signedIn}
                onChange={() => chooseAudience('signed-in')}
                disabled={busy}
              />
              {ANYONE_SIGNED_IN}
            </label>
          </fieldset>
        )}

        {!signedIn && (
          <RecipientSearch
            api={api}
            disabled={busy}
            selected={selected}
            onSelect={setSelected}
          />
        )}

        <label className={cx('share-form-field')}>
          Mode
          <select
            value={mode}
            onChange={e => setMode(e.target.value as ChatShareMode)}
            disabled={busy}
          >
            <option value="snapshot">Snapshot</option>
            <option value="live">Live updating</option>
          </select>
        </label>

        <label className={cx('share-form-checkbox')}>
          <input
            type="checkbox"
            checked={includeToolOutputs}
            onChange={e => {
              toolOutputsTouchedRef.current = true;
              setIncludeToolOutputs(e.target.checked);
              if (!e.target.checked) setIncludeLaterToolOutputs(false);
            }}
            disabled={busy}
          />
          Include tool outputs
        </label>

        {mode === 'live' && (
          <>
            <label className={cx('share-form-checkbox')}>
              <input
                type="checkbox"
                checked={includeLaterToolOutputs}
                onChange={e => setIncludeLaterToolOutputs(e.target.checked)}
                disabled={busy || !includeToolOutputs}
              />
              Include later tool outputs
            </label>
            <label className={cx('share-form-field')}>
              Expires in (hours)
              <input
                type="number"
                min={1}
                step={1}
                value={hours}
                onChange={e => setHours(e.target.value)}
                placeholder="Default"
                disabled={busy}
              />
            </label>
          </>
        )}

        <div>
          <Button
            type="submit"
            variant="primary"
            size="small"
            isDisabled={busy || !canCreate}
          >
            Create share
          </Button>
        </div>
      </form>

      {shares.length > 0 && (
        <ul className={cx('share-list')} aria-label="Active shares">
          {shares.map(share => (
            <li key={share.id} className={cx('share-list-item')}>
              <span className={cx('share-list-subject')}>
                <ShareRecipientLabel share={share} /> ({share.mode}
                {share.mode === 'snapshot' && share.createdAt
                  ? `, created ${formatTimestamp(share.createdAt)}`
                  : ''}
                {share.expired ? ', expired' : ''}
                {share.expiresAt && !share.expired
                  ? `, expires ${formatTimestamp(share.expiresAt)}`
                  : ''}
                )
              </span>
              <span className={cx('share-list-actions')}>
                {share.mode === 'snapshot' && (
                  <Button
                    variant="secondary"
                    size="small"
                    isDisabled={busy}
                    onPress={() => refresh(share.id)}
                  >
                    Refresh
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="small"
                  isDisabled={busy}
                  onPress={() => revoke(share.id)}
                >
                  Stop sharing
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
