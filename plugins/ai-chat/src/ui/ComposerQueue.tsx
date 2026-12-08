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
  MAX_MESSAGE_LENGTH,
  type ChatQueuePausedReason,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { SessionQueueAdapter } from '../adapters/assistantUi/queueAdapter';
import { ChatImages } from './Attachments';
import { cx } from './styles';

/** Why the queue is paused, for the screen. The reason is not known after a reload. */
export const PAUSED_TEXT: Record<ChatQueuePausedReason | 'unknown', string> = {
  run_not_completed: 'Queue paused. The last run did not end normally.',
  credentials:
    'Queue paused. Your sign-in is about to expire; Continue uses your new sign-in.',
  shutting_down: 'Queue paused. The server was shutting down.',
  unknown: 'Queue paused. Nothing is sent until you continue.',
};

export const QUEUE_FIRST_NOTE = 'New messages go first, the queue follows';
export const WAITING_TEXT =
  'The agent has not read this yet. It will at the next step.';
export const DRAFT_RECOVERED_TEXT =
  'That message was sent or removed already. Your draft was moved to the message box.';
export const queueFullText = (max: number) =>
  `The queue is full: it holds at most ${max} messages.`;

export interface ComposerQueueProps {
  /** The two lanes and their actions; both come from the backend. */
  queue: SessionQueueAdapter;
  paused: boolean;
  pausedReason?: ChatQueuePausedReason;
  /** One line about what the last action found (a message that was sent already, say). */
  notice?: string;
  onContinue(): void;
  /** A move is on its way: the arrows wait for it. */
  moving?: boolean;
  /** "Send now" can move a queued message into the run: it is `running`, and no send now is on its way. */
  canSendNow: boolean;
  /** Most messages in the queue. */
  maxMessages: number;
  /** Called when an in-progress queue edit cannot be saved because the item left the queue. */
  onRecoverDraft?(draft: string): void;
}

/** A message inserted into the run: no Delete and no Send now, it is in the run already. */
function InsertedRow({ queue }: { queue: SessionQueueAdapter }) {
  const id = useAuiState(s => s.queueItem.id);
  return (
    <li className={cx('chat-pending-item')}>
      <QueueItemPrimitive.Text className={cx('chat-pending-text')} />
      <ChatImages
        attachments={queue.attachmentsOf(id)}
        className="chat-queue-images"
      />
      <span className={cx('chat-pending-label')}>{WAITING_TEXT}</span>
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
  const aui = useAui();
  const id = useAuiState(s => s.queueItem.id);
  const text = useAuiState(s =>
    s.queueItem.parts
      .map(part => (part.type === 'text' ? part.text : ''))
      .join(''),
  );
  const [draft, setDraft] = useState<string>();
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
    const save = async () => {
      if (!draft.trim() || overLimit) return;
      if (draft.trim() === text) {
        draftRef.current = undefined;
        setDraft(undefined);
        return;
      }
      const saved = await queue.editText(id, draft);
      if (saved) {
        draftRef.current = undefined;
        setDraft(undefined);
      } else {
        const failedDraft = draft;
        draftRef.current = undefined;
        setDraft(undefined);
        recoverRef.current?.(failedDraft);
      }
    };
    const cancel = () => {
      draftRef.current = undefined;
      setDraft(undefined);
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
          {overLimit && (
            <div
              className={cx(
                'chat-composer-limit',
                'chat-composer-limit-exceeded',
              )}
              role="alert"
            >
              Message exceeds the {MAX_MESSAGE_LENGTH.toLocaleString()}
              -character limit ({draft.length.toLocaleString()} /{' '}
              {MAX_MESSAGE_LENGTH.toLocaleString()}).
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
      <QueueItemPrimitive.Text className={cx('chat-queue-text')} title={text} />
      <ChatImages
        attachments={queue.attachmentsOf(id)}
        className="chat-queue-images"
      />
      <span className={cx('chat-queue-actions')}>
        <button
          type="button"
          aria-label="Move up"
          disabled={index <= 0 || props.moving}
          onClick={() =>
            aui.queueItem.move({ lane: 'queue', insertBefore: ids[index - 1] })
          }
        >
          Up
        </button>
        <button
          type="button"
          aria-label="Move down"
          disabled={index < 0 || index >= ids.length - 1 || props.moving}
          onClick={() =>
            aui.queueItem.move({ lane: 'queue', insertAfter: ids[index + 1] })
          }
        >
          Down
        </button>
        <button type="button" aria-label="Edit" onClick={() => setDraft(text)}>
          Edit
        </button>
        <QueueItemPrimitive.Remove aria-label="Delete">
          Delete
        </QueueItemPrimitive.Remove>
        <QueueItemPrimitive.Steer
          aria-label="Send now"
          title="Add this message to the run that goes on"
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
  const { queue, paused } = props;
  const queued = queue.items.length;
  const inserted = queue.steerItems.length;
  return (
    <>
      {(queued > 0 || props.notice) && (
        <section className={cx('chat-queue')} aria-label="Queue">
          {queued > 0 && (
            <div className={cx('chat-queue-title')}>
              <strong>Queued ({queued})</strong>
              {paused && <span>{QUEUE_FIRST_NOTE}</span>}
            </div>
          )}
          {paused && queued > 0 && (
            <div className={cx('chat-queue-paused')} role="status">
              {PAUSED_TEXT[props.pausedReason ?? 'unknown']}{' '}
              <Button variant="primary" size="small" onPress={props.onContinue}>
                Continue
              </Button>
            </div>
          )}
          {queued >= props.maxMessages && (
            <div className={cx('chat-queue-notice')}>
              {queueFullText(props.maxMessages)}
            </div>
          )}
          {props.notice && (
            <div className={cx('chat-queue-notice')} role="status">
              {props.notice}
            </div>
          )}
          {queued > 0 && (
            <ul className={cx('chat-queue-list')}>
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
    </>
  );
}
