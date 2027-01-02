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

import { useEffect, useRef, useState } from 'react';
import {
  ComposerPrimitive,
  QueueItemPrimitive,
  useAui,
  useAuiState,
} from '@assistant-ui/react';
import { Button } from '@backstage/ui';
import {
  RiArrowDownLine,
  RiArrowDownSLine,
  RiArrowRightSLine,
  RiArrowUpLine,
  RiDeleteBinLine,
  RiPencilLine,
} from '@remixicon/react';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import {
  MAX_MESSAGE_LENGTH,
  type ChatMessageReference,
  type ChatPageContext,
  type ChatQueuePausedReason,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { SessionQueueAdapter } from '../adapters/assistantUi/queueAdapter';
import { pageLabel, referenceTag } from '../domain/references';
import { aiChatTranslationRef, type Translate } from '../translation';
import { textOf, type UiText } from '../domain/uiText';
import { ChatImages } from './Attachments';
import { ReferenceTagContent } from './SendContents';
import { cx } from './styles';

/** Why the queue is paused, for the screen. The reason is not known after a reload. */
const PAUSED_TEXT: Record<
  ChatQueuePausedReason | 'unknown',
  (t: Translate) => string
> = {
  run_not_completed: t => t('queue.pausedRunNotCompleted'),
  credentials: t => t('queue.pausedCredentials'),
  shutting_down: t => t('queue.pausedShuttingDown'),
  unknown: t => t('queue.paused'),
};

/** From this number of queued messages on, the list can be folded away. */
const FOLDABLE_FROM = 3;

export const DRAFT_RECOVERED_TEXT: UiText = {
  say: t => t('queue.draftRecovered'),
};

export interface ComposerQueueProps {
  /** The two lanes and their actions; both come from the backend. */
  queue: SessionQueueAdapter;
  paused: boolean;
  pausedReason?: ChatQueuePausedReason;
  /** One line about what the last action found (a message that was sent already, say). */
  notice?: UiText;
  onContinue(): void;
  /** A move is on its way: the arrows wait for it. */
  moving?: boolean;
  /** "Send now" can be pressed: no other request is on its way. */
  canSendNow: boolean;
  /** Most messages in the queue. */
  maxMessages: number;
  /** Called when an in-progress queue edit cannot be saved because the item left the queue. */
  onRecoverDraft?(draft: string): void;
}

/** Locked page and reference chips captured when a queued or inserted message was created. */
function QueueContextChips(props: {
  page?: ChatPageContext;
  references: readonly ChatMessageReference[];
  onRemovePage?(): void;
}) {
  const { page, references, onRemovePage } = props;
  if (!page && references.length === 0) return null;
  return (
    <ul
      className={cx('chat-ref-tags', 'chat-queue-refs')}
      aria-label="Locked context of queued message"
    >
      {page && (
        <li>
          <span
            className={cx('chat-ref-tag', 'chat-ref-page')}
            title={page.entityRef ?? page.path}
          >
            <span className={cx('chat-ref-detail')}>Page</span>
            <span className={cx('chat-ref-label')}>{pageLabel(page)}</span>
            {onRemovePage && (
              <button
                type="button"
                className={cx('chat-ref-remove')}
                aria-label="Remove page from queued message"
                onClick={onRemovePage}
              >
                ×
              </button>
            )}
          </span>
        </li>
      )}
      {references.map((reference, index) => (
        <li
          // References of a queued/inserted message preserve their submission order.
          // eslint-disable-next-line react/no-array-index-key
          key={index}
          className={cx('chat-ref-tag')}
          title={referenceTag(reference).description}
        >
          <ReferenceTagContent reference={reference} />
        </li>
      ))}
    </ul>
  );
}

/** A message inserted into the run: no Delete and no Send now, it is in the run already. */
function InsertedRow({ queue }: { queue: SessionQueueAdapter }) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const id = useAuiState(s => s.queueItem.id);
  return (
    <li className={cx('chat-pending-item')}>
      <QueueItemPrimitive.Text className={cx('chat-pending-text')} />
      <QueueContextChips
        page={queue.pageOf(id)}
        references={queue.referencesOf(id)}
      />
      <ChatImages
        attachments={queue.attachmentsOf(id)}
        className="chat-queue-images"
      />
      <span className={cx('chat-pending-label')}>{t('queue.waiting')}</span>
    </li>
  );
}

function QueuedRow(props: {
  queue: SessionQueueAdapter;
  moving?: boolean;
  canSendNow: boolean;
  onRecoverDraft?: (draft: string) => void;
}) {
  const { queue, onRecoverDraft } = props;
  const { t } = useTranslationRef(aiChatTranslationRef);
  const aui = useAui();
  const id = useAuiState(s => s.queueItem.id);
  const text = useAuiState(s =>
    s.queueItem.parts
      .map(part => (part.type === 'text' ? part.text : ''))
      .join(''),
  );
  const lockedPage = queue.pageOf(id);
  const lockedReferences = queue.referencesOf(id);
  const [draft, setDraft] = useState<string>();
  const [clearPage, setClearPage] = useState(false);
  const draftRef = useRef<string | undefined>(undefined);
  draftRef.current = draft;
  const originalRef = useRef(text);
  originalRef.current = text;
  const recoverRef = useRef(onRecoverDraft);
  recoverRef.current = onRecoverDraft;
  const ids = queue.items.map(item => item.id);
  const index = ids.indexOf(id);

  // If this row unmounts while the user has unsaved edits (for example, the
  // queued message was sent automatically), move the draft back to the main
  // composer so their edits are not silently lost.
  useEffect(
    () => () => {
      const current = draftRef.current;
      if (
        current !== undefined &&
        current.trim().length > 0 &&
        current.trim() !== originalRef.current.trim()
      ) {
        recoverRef.current?.(current);
      }
    },
    [],
  );

  if (draft !== undefined) {
    const overLimit = draft.length > MAX_MESSAGE_LENGTH;
    const effectiveClearPage = clearPage && Boolean(lockedPage);
    const save = async () => {
      if (!draft.trim() || overLimit) return;
      if (draft.trim() === text && !effectiveClearPage) {
        draftRef.current = undefined;
        setDraft(undefined);
        setClearPage(false);
        return;
      }
      const saved = await queue.editText(
        id,
        draft,
        effectiveClearPage ? { clearPage: true } : undefined,
      );
      if (saved) {
        draftRef.current = undefined;
        setDraft(undefined);
        setClearPage(false);
      } else {
        const failedDraft = draft;
        draftRef.current = undefined;
        setDraft(undefined);
        setClearPage(false);
        recoverRef.current?.(failedDraft);
      }
    };
    const cancel = () => {
      draftRef.current = undefined;
      setDraft(undefined);
      setClearPage(false);
    };
    return (
      <li className={cx('chat-queue-item', 'chat-queue-item-editing')}>
        <div className={cx('chat-queue-edit-field')}>
          <textarea
            className={cx('chat-composer-input')}
            aria-label="Queued message"
            aria-invalid={overLimit || undefined}
            rows={2}
            value={draft}
            onChange={event => setDraft(event.target.value)}
          />
          <QueueContextChips
            page={effectiveClearPage ? undefined : lockedPage}
            references={lockedReferences}
            onRemovePage={
              lockedPage && !effectiveClearPage
                ? () => setClearPage(true)
                : undefined
            }
          />
          {overLimit && (
            <div
              className={cx(
                'chat-composer-limit',
                'chat-composer-limit-exceeded',
              )}
              role="alert"
            >
              {t('queue.tooLong', {
                max: MAX_MESSAGE_LENGTH.toLocaleString(),
                length: draft.length.toLocaleString(),
              })}
            </div>
          )}
        </div>
        <span className={cx('chat-queue-actions')}>
          <button
            type="button"
            onClick={save}
            disabled={!draft.trim() || overLimit}
          >
            Save
          </button>
          <button type="button" onClick={cancel}>
            Cancel
          </button>
        </span>
      </li>
    );
  }
  return (
    <li className={cx('chat-queue-item')}>
      <div className={cx('chat-queue-item-body')}>
        <QueueItemPrimitive.Text
          className={cx('chat-queue-text')}
          title={text}
        />
        <QueueContextChips page={lockedPage} references={lockedReferences} />
      </div>
      <ChatImages
        attachments={queue.attachmentsOf(id)}
        className="chat-queue-images"
      />
      <span className={cx('chat-queue-actions')}>
        {ids.length > 1 && (
          <>
            <button
              type="button"
              className={cx('chat-queue-icon')}
              aria-label="Move up"
              title="Move up"
              disabled={index <= 0 || props.moving}
              onClick={() =>
                aui.queueItem.move({
                  lane: 'queue',
                  insertBefore: ids[index - 1],
                })
              }
            >
              <RiArrowUpLine size={14} aria-hidden />
            </button>
            <button
              type="button"
              className={cx('chat-queue-icon')}
              aria-label="Move down"
              title="Move down"
              disabled={index < 0 || index >= ids.length - 1 || props.moving}
              onClick={() =>
                aui.queueItem.move({
                  lane: 'queue',
                  insertAfter: ids[index + 1],
                })
              }
            >
              <RiArrowDownLine size={14} aria-hidden />
            </button>
          </>
        )}
        <button
          type="button"
          className={cx('chat-queue-icon')}
          aria-label="Edit"
          title="Edit"
          onClick={() => {
            setClearPage(false);
            setDraft(text);
          }}
        >
          <RiPencilLine size={14} aria-hidden />
        </button>
        <QueueItemPrimitive.Remove
          className={cx('chat-queue-icon')}
          aria-label="Delete"
          title="Delete"
        >
          <RiDeleteBinLine size={14} aria-hidden />
        </QueueItemPrimitive.Remove>
        <QueueItemPrimitive.Steer
          className={cx('chat-queue-send-now')}
          aria-label="Send now"
          title={t('queue.sendNowHint')}
          disabled={!props.canSendNow}
        >
          Send now
        </QueueItemPrimitive.Steer>
      </span>
    </li>
  );
}

/**
 * The queue of assistant-ui (`ComposerPrimitive.Queue`), above the box. Its
 * list has both lanes, the inserted messages first; the id tells the lane.
 * The pause, the limit and the notices are not in its model: drawn here.
 */
export function ComposerQueue(props: ComposerQueueProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const { queue, paused } = props;
  const queued = queue.items.length;
  const inserted = queue.steerItems.length;
  const [folded, setFolded] = useState(false);
  const foldable = queued >= FOLDABLE_FROM;
  const hidden = foldable && folded;
  const foldLabel = hidden ? 'Expand queue' : 'Collapse queue';
  return (
    <>
      {/* Inserted messages first: they close the conversation, above the queue. */}
      {inserted > 0 && (
        <ul className={cx('chat-pending')} aria-label="Waiting to be read">
          <ComposerPrimitive.Queue>
            {({ queueItem }) =>
              queue.laneOf(queueItem.id) === 'steer' ? (
                <InsertedRow queue={queue} />
              ) : null
            }
          </ComposerPrimitive.Queue>
        </ul>
      )}
      {(queued > 0 || props.notice) && (
        <section className={cx('chat-queue')} aria-label="Queue">
          {queued > 0 && (
            <div className={cx('chat-queue-title')}>
              {foldable && (
                <button
                  type="button"
                  className={cx('chat-queue-fold')}
                  aria-label={foldLabel}
                  title={foldLabel}
                  aria-expanded={!hidden}
                  onClick={() => setFolded(!hidden)}
                >
                  {hidden ? (
                    <RiArrowRightSLine size={16} aria-hidden />
                  ) : (
                    <RiArrowDownSLine size={16} aria-hidden />
                  )}
                </button>
              )}
              <strong>Queued ({queued})</strong>
              {paused && <span>{t('queue.newFirst')}</span>}
            </div>
          )}
          {paused && queued > 0 && (
            <div className={cx('chat-queue-paused')} role="status">
              {PAUSED_TEXT[props.pausedReason ?? 'unknown'](t)}{' '}
              <Button variant="primary" size="small" onPress={props.onContinue}>
                Continue
              </Button>
            </div>
          )}
          {queued >= props.maxMessages && (
            <div className={cx('chat-queue-notice')}>
              {t('queue.limit', { max: String(props.maxMessages) })}
            </div>
          )}
          {props.notice && (
            <div className={cx('chat-queue-notice')} role="status">
              {textOf(t, props.notice)}
            </div>
          )}
          {/* Folded rows stay mounted, so an edit in progress is kept. */}
          {queued > 0 && (
            <ul className={cx('chat-queue-list')} hidden={hidden}>
              <ComposerPrimitive.Queue>
                {({ queueItem }) =>
                  queue.laneOf(queueItem.id) === 'queue' ? (
                    <QueuedRow
                      queue={queue}
                      moving={props.moving}
                      canSendNow={props.canSendNow}
                      onRecoverDraft={props.onRecoverDraft}
                    />
                  ) : null
                }
              </ComposerPrimitive.Queue>
            </ul>
          )}
        </section>
      )}
    </>
  );
}
