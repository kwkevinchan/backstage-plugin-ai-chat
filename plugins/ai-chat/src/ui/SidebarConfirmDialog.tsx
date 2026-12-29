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

import { useEffect, useId } from 'react';
import { Button } from '@backstage/ui';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import { aiChatTranslationRef } from '../translation';
import { cx } from './styles';

/** The action of a row that waits for the user to confirm it. */
export type PendingConfirm =
  | {
      kind: 'delete';
      title: string;
      isArchived: boolean;
      waitingApproval: boolean;
      onDelete(): void;
      onArchive?(): void;
    }
  | {
      kind: 'archive';
      title: string;
      onArchive(): void;
    };

/** Asks before a conversation is deleted, or archived with a pending approval. */
export function SidebarConfirmDialog({
  confirm,
  onClose,
}: {
  confirm: PendingConfirm;
  onClose(): void;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const confirmTitleId = useId();
  const confirmBodyId = useId();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className={cx('chat-confirm-backdrop')}>
      <div
        className={cx('chat-confirm-dialog')}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={confirmTitleId}
        aria-describedby={confirmBodyId}
      >
        <h2 id={confirmTitleId} className={cx('chat-confirm-title')}>
          {confirm.kind === 'delete'
            ? t('confirmDialog.deleteTitle')
            : t('confirmDialog.archiveTitle')}
        </h2>
        <p id={confirmBodyId} className={cx('chat-confirm-body')}>
          {confirm.kind === 'delete' ? (
            <>
              {t('confirmDialog.deleteBody', { title: confirm.title })}
              {!confirm.isArchived && ` ${t('confirmDialog.deleteArchive')}`}
              {confirm.waitingApproval &&
                ` ${t('confirmDialog.deleteApproval')}`}
            </>
          ) : (
            t('confirmDialog.archiveBody', { title: confirm.title })
          )}
        </p>
        <div className={cx('chat-confirm-actions')}>
          <Button variant="secondary" size="small" onPress={onClose}>
            Cancel
          </Button>
          {confirm.kind === 'delete' && confirm.onArchive && (
            <Button
              variant="secondary"
              size="small"
              onPress={() => {
                const runArchive = confirm.onArchive;
                onClose();
                runArchive?.();
              }}
            >
              Archive instead
            </Button>
          )}
          {confirm.kind === 'delete' ? (
            <Button
              variant="primary"
              size="small"
              onPress={() => {
                const runDelete = confirm.onDelete;
                onClose();
                runDelete();
              }}
            >
              Delete permanently
            </Button>
          ) : (
            <Button
              variant="primary"
              size="small"
              onPress={() => {
                const runArchive = confirm.onArchive;
                onClose();
                runArchive();
              }}
            >
              Archive and cancel approval
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
