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

import { useCallback, useEffect, useId } from 'react';
import { Button, ButtonIcon } from '@backstage/ui';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import {
  RiAlertLine,
  RiBrainLine,
  RiCloseLine,
  RiRefreshLine,
  RiSparkling2Line,
} from '@remixicon/react';
import type {
  ApplyChatMemoryOrganizationRequest,
  ApplyChatMemoryOrganizationResult,
  ChatMemory,
  ChatMemoryOrganizePreview,
  CreateChatMemoryRequest,
  UpdateChatMemoryRequest,
} from '../api';
import { useMemoryList } from '../application/useMemoryList';
import { useMemoryOrganize } from '../application/useMemoryOrganize';
import type { PersonalMemoriesUsage } from '../application/usePersonalMemories';
import { aiChatTranslationRef } from '../translation';
import { textOf, type UiText } from '../domain/uiText';
import { MemoryForm, MemoryListView } from './MemoryList';
import {
  MemoryOrganizeFooter,
  MemoryOrganizeReview,
} from './MemoryOrganizeReview';
import { isUnhandledEscape } from './overlays';
import { cx } from './styles';

export interface MemoriesDialogProps {
  items: readonly ChatMemory[];
  usage?: PersonalMemoriesUsage;
  loading: boolean;
  error?: UiText;
  onReload(): Promise<void> | void;
  onCreate(request: CreateChatMemoryRequest): Promise<ChatMemory | undefined>;
  onUpdate(
    id: string,
    request: UpdateChatMemoryRequest,
  ): Promise<ChatMemory | undefined>;
  onDelete(id: string): Promise<boolean>;
  onPreviewOrganize?(signal?: AbortSignal): Promise<ChatMemoryOrganizePreview>;
  onApplyOrganize?(
    request: ApplyChatMemoryOrganizationRequest,
  ): Promise<ApplyChatMemoryOrganizationResult>;
  onClearError(): void;
  onClose(): void;
}

/**
 * Modal panel for viewing, filtering, creating, editing, promoting, deleting,
 * and organizing the signed-in user's personal memories.
 */
export function MemoriesDialog(props: MemoriesDialogProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const {
    items,
    usage,
    loading,
    error,
    onReload,
    onCreate,
    onUpdate,
    onDelete,
    onPreviewOrganize,
    onApplyOrganize,
    onClearError,
    onClose,
  } = props;

  const titleId = useId();

  const list = useMemoryList({
    items,
    onCreate,
    onUpdate,
    onDelete,
    onClearError,
  });
  const { editingId, cancelEdit } = list;
  const organize = useMemoryOrganize({
    onPreview: onPreviewOrganize,
    onApply: onApplyOrganize,
    onClearError,
  });
  const { mode, cancel: cancelOrganize } = organize;
  const startOrganize = () => {
    cancelEdit();
    void organize.start();
  };

  const handleClose = useCallback(() => {
    cancelOrganize();
    onClose();
  }, [cancelOrganize, onClose]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isUnhandledEscape(event)) return;
      event.preventDefault();
      if (mode !== 'list') {
        cancelOrganize();
        return;
      }
      if (editingId) {
        cancelEdit();
        return;
      }
      handleClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cancelEdit, cancelOrganize, editingId, handleClose, mode]);

  const isFull =
    usage?.limit !== undefined &&
    usage.limit > 0 &&
    items.length >= usage.limit &&
    items.every(item => item.kind === 'long_term');

  const hasCoreUsage =
    usage?.pinnedCount !== undefined &&
    usage.coreUsedChars !== undefined &&
    usage.coreMaxChars !== undefined;

  const showCoreOverflow =
    hasCoreUsage &&
    usage.longTermInjectedCount !== undefined &&
    usage.longTermInjectedCount < (usage.pinnedCount ?? 0);

  const showLegacyInjectedLine =
    !hasCoreUsage &&
    usage?.longTermCount !== undefined &&
    usage.longTermInjectedCount !== undefined &&
    usage.longTermInjectedCount < usage.longTermCount;

  return (
    <div
      className={cx('chat-memories-backdrop')}
      data-testid="memories-dialog-backdrop"
      role="presentation"
      onClick={event => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      <div
        className={cx('chat-memories-dialog')}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-memories-dialog="true"
      >
        <div className={cx('chat-memories-header')}>
          <div className={cx('chat-memories-header-title')}>
            <span
              className={cx('chat-memories-header-icon')}
              aria-hidden="true"
            >
              <RiBrainLine size="1.15em" />
            </span>
            <div>
              <div className={cx('chat-memories-heading-row')}>
                <h2 id={titleId} className={cx('chat-memories-title')}>
                  Personal memories
                </h2>
                <span className={cx('chat-memories-count-pill')}>
                  {items.length}
                </span>
              </div>
              {usage?.limit !== undefined ? (
                <div className={cx('chat-memories-usage')}>
                  <span>
                    {t('memories.saved', {
                      saved: String(items.length),
                      limit: String(usage.limit),
                    })}
                  </span>
                  {hasCoreUsage && (
                    <span>
                      {t('memories.pinned', {
                        pinned: String(usage.pinnedCount),
                        used: usage.coreUsedChars!.toLocaleString(),
                        max: usage.coreMaxChars!.toLocaleString(),
                      })}
                    </span>
                  )}
                  {showCoreOverflow && (
                    <span>
                      {t('memories.coreOverflow', {
                        loaded: String(usage.longTermInjectedCount),
                        pinned: String(usage.pinnedCount),
                      })}
                    </span>
                  )}
                  {showLegacyInjectedLine && (
                    <span>
                      {t('memories.longTermRead', {
                        read: String(usage.longTermInjectedCount),
                        total: String(usage.longTermCount),
                      })}
                    </span>
                  )}
                </div>
              ) : (
                <p className={cx('chat-memories-subtitle')}>
                  {t('memories.description')}
                </p>
              )}
            </div>
          </div>
          <div className={cx('chat-memories-header-actions')}>
            {usage?.organizeEnabled && mode === 'list' && (
              <Button
                variant="secondary"
                size="small"
                iconStart={<RiSparkling2Line size="1em" />}
                isDisabled={loading || items.length < 2}
                onPress={startOrganize}
              >
                Organize
              </Button>
            )}
            {mode === 'list' && (
              <ButtonIcon
                variant="tertiary"
                size="small"
                icon={<RiRefreshLine size="1em" />}
                aria-label="Refresh memories"
                isDisabled={loading}
                onPress={() => {
                  onClearError();
                  void onReload();
                }}
              />
            )}
            <ButtonIcon
              variant="tertiary"
              size="small"
              icon={<RiCloseLine size="1em" />}
              aria-label="Close personal memories"
              onPress={handleClose}
            />
          </div>
        </div>

        <div className={cx('chat-memories-body')}>
          <MemoryOrganizeReview organize={organize} onStart={startOrganize} />

          {mode === 'list' && (
            <>
              {isFull && (
                <div className={cx('chat-memories-full-banner')} role="status">
                  <RiAlertLine
                    size="1.1em"
                    className={cx('chat-memories-full-icon')}
                    aria-hidden="true"
                  />
                  <span className={cx('chat-memories-full-text')}>
                    {t('memories.full')}
                  </span>
                  {usage?.organizeEnabled && items.length >= 2 && (
                    <Button
                      variant="secondary"
                      size="small"
                      isDisabled={loading}
                      onPress={startOrganize}
                    >
                      Organize now
                    </Button>
                  )}
                </div>
              )}

              {error && (
                <div className={cx('chat-error')} role="alert">
                  {textOf(t, error)}
                </div>
              )}

              <MemoryForm
                list={list}
                onTyping={() => {
                  if (error) onClearError();
                }}
              />
              <MemoryListView items={items} loading={loading} list={list} />
            </>
          )}
        </div>

        <MemoryOrganizeFooter organize={organize} />
      </div>
    </div>
  );
}
