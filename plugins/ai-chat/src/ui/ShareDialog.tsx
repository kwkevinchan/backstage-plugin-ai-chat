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

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@backstage/ui';
import { RiCheckLine, RiLink } from '@remixicon/react';
import type {
  ChatShare,
  ChatShareAudience,
  ChatShareMode,
  ChatShareRecipient,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';
import { describeError } from '../application/describeError';
import { formatTime } from './formatTime';
import { RecipientSearch } from './RecipientSearch';
import { ANYONE_SIGNED_IN, ShareRecipientLabel } from './ShareRecipientLabel';
import { cx } from './styles';

export interface ShareDialogProps {
  api: AiChatApi;
  sessionId: string;
  /** The full URL of the session. */
  shareUrl: string;
  shares: ChatShare[];
  /**
   * Whether the list of shares is still loading, loaded, or failed to load.
   * Copy link is not shown while the list is loading.
   */
  sharesStatus: 'loading' | 'loaded' | 'error';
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
  const {
    api,
    sessionId,
    shareUrl,
    shares,
    sharesStatus,
    onSharesChange,
    onClose,
  } = props;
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
                  ? `, created ${formatTime(share.createdAt)}`
                  : ''}
                {share.expired ? ', expired' : ''}
                {share.expiresAt && !share.expired
                  ? `, expires ${formatTime(share.expiresAt)}`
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
