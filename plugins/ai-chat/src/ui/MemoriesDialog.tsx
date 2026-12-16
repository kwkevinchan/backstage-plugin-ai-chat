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

import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { Button, ButtonIcon, SearchField } from '@backstage/ui';
import {
  RiAddLine,
  RiArrowUpCircleLine,
  RiBrainLine,
  RiCheckLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiPencilLine,
  RiRefreshLine,
} from '@remixicon/react';
import type {
  ChatMemory,
  ChatMemoryKind,
  ChatMemorySource,
  CreateChatMemoryRequest,
  UpdateChatMemoryRequest,
} from '../api';
import { cx } from './styles';

export const MEMORY_CONTENT_MAX_LENGTH = 500;

type KindFilter = 'all' | ChatMemoryKind;

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

function kindLabel(kind: ChatMemoryKind): string {
  return kind === 'long_term' ? 'Long-term' : 'Short-term';
}

function sourceLabel(source: ChatMemorySource): string {
  return source === 'stated' ? 'Stated' : 'Inferred';
}

export interface MemoriesDialogProps {
  items: readonly ChatMemory[];
  loading: boolean;
  error?: string;
  onReload(): Promise<void> | void;
  onCreate(request: CreateChatMemoryRequest): Promise<ChatMemory | undefined>;
  onUpdate(
    id: string,
    request: UpdateChatMemoryRequest,
  ): Promise<ChatMemory | undefined>;
  onDelete(id: string): Promise<boolean>;
  onClearError(): void;
  onClose(): void;
}

/**
 * Modal panel for viewing, filtering, creating, editing, promoting, and
 * deleting the signed-in user's personal memories.
 */
export function MemoriesDialog(props: MemoriesDialogProps) {
  const {
    items,
    loading,
    error,
    onReload,
    onCreate,
    onUpdate,
    onDelete,
    onClearError,
    onClose,
  } = props;

  const titleId = useId();
  const contentInputId = useId();
  const kindSelectId = useId();

  const [filterKind, setFilterKind] = useState<KindFilter>('all');
  const [search, setSearch] = useState('');

  const [draftContent, setDraftContent] = useState('');
  const [draftKind, setDraftKind] = useState<ChatMemoryKind>('long_term');
  const [creating, setCreating] = useState(false);

  const [editingId, setEditingId] = useState<string>();
  const [editContent, setEditContent] = useState('');
  const [editKind, setEditKind] = useState<ChatMemoryKind>('long_term');
  const [busyId, setBusyId] = useState<string>();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229
      ) {
        return;
      }
      event.preventDefault();
      if (editingId) {
        setEditingId(undefined);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingId, onClose]);

  const counts = useMemo(() => {
    let longTerm = 0;
    let shortTerm = 0;
    for (const item of items) {
      if (item.kind === 'long_term') longTerm += 1;
      else shortTerm += 1;
    }
    return { all: items.length, long_term: longTerm, short_term: shortTerm };
  }, [items]);

  const filteredItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    return items.filter(item => {
      if (filterKind !== 'all' && item.kind !== filterKind) return false;
      if (query && !item.content.toLowerCase().includes(query)) return false;
      return true;
    });
  }, [filterKind, items, search]);

  const trimmedDraft = draftContent.trim();
  const draftTooLong = draftContent.length > MEMORY_CONTENT_MAX_LENGTH;
  const canCreate = Boolean(trimmedDraft) && !draftTooLong && !creating;

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (!canCreate) return;
    setCreating(true);
    try {
      const created = await onCreate({
        content: trimmedDraft,
        kind: draftKind,
      });
      if (created) {
        setDraftContent('');
        setDraftKind('long_term');
      }
    } finally {
      setCreating(false);
    }
  };

  const startEdit = (item: ChatMemory) => {
    onClearError();
    setEditingId(item.id);
    setEditContent(item.content);
    setEditKind(item.kind);
  };

  const cancelEdit = () => {
    setEditingId(undefined);
  };

  const handleSaveEdit = async (event: FormEvent, item: ChatMemory) => {
    event.preventDefault();
    const trimmed = editContent.trim();
    if (!trimmed || editContent.length > MEMORY_CONTENT_MAX_LENGTH) return;
    setBusyId(item.id);
    try {
      const updated = await onUpdate(item.id, {
        content: trimmed,
        kind: editKind,
      });
      if (updated) {
        setEditingId(undefined);
      }
    } finally {
      setBusyId(undefined);
    }
  };

  const handlePromote = async (item: ChatMemory) => {
    setBusyId(item.id);
    try {
      await onUpdate(item.id, { kind: 'long_term' });
    } finally {
      setBusyId(undefined);
    }
  };

  const handleDelete = async (item: ChatMemory) => {
    setBusyId(item.id);
    try {
      const removed = await onDelete(item.id);
      if (removed && editingId === item.id) {
        setEditingId(undefined);
      }
    } finally {
      setBusyId(undefined);
    }
  };

  return (
    <div
      className={cx('chat-memories-backdrop')}
      data-testid="memories-dialog-backdrop"
      role="presentation"
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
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
              <p className={cx('chat-memories-subtitle')}>
                Preferences and context remembered across your conversations.
              </p>
            </div>
          </div>
          <div className={cx('chat-memories-header-actions')}>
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
            <ButtonIcon
              variant="tertiary"
              size="small"
              icon={<RiCloseLine size="1em" />}
              aria-label="Close personal memories"
              onPress={onClose}
            />
          </div>
        </div>

        <div className={cx('chat-memories-body')}>
          {error && (
            <div className={cx('chat-error')} role="alert">
              {error}
            </div>
          )}

          <form
            className={cx('chat-memories-form')}
            onSubmit={handleCreate}
            aria-label="Add personal memory"
          >
            <label
              htmlFor={contentInputId}
              className={cx('chat-memories-form-label')}
            >
              Add a memory
            </label>
            <textarea
              id={contentInputId}
              className={cx('chat-memories-textarea')}
              rows={2}
              maxLength={MEMORY_CONTENT_MAX_LENGTH}
              placeholder="For example: Always reply concisely in bullet points, or I maintain service-billing."
              value={draftContent}
              disabled={creating}
              onChange={event => {
                if (error) onClearError();
                setDraftContent(event.target.value);
              }}
            />
            <div className={cx('chat-memories-form-footer')}>
              <div className={cx('chat-memories-form-controls')}>
                <label
                  htmlFor={kindSelectId}
                  className={cx('chat-memories-kind-label')}
                >
                  Retention
                </label>
                <select
                  id={kindSelectId}
                  className={cx('chat-memories-select')}
                  aria-label="Memory kind"
                  value={draftKind}
                  disabled={creating}
                  onChange={event =>
                    setDraftKind(event.target.value as ChatMemoryKind)
                  }
                >
                  <option value="long_term">Long-term</option>
                  <option value="short_term">Short-term</option>
                </select>
                <span
                  className={cx(
                    'chat-memories-char-count',
                    draftTooLong && 'chat-memories-char-count-over',
                  )}
                >
                  {draftContent.length} / {MEMORY_CONTENT_MAX_LENGTH}
                </span>
              </div>
              <Button
                type="submit"
                variant="primary"
                size="small"
                iconStart={<RiAddLine size="1em" />}
                isDisabled={!canCreate}
              >
                {creating ? 'Adding...' : 'Add memory'}
              </Button>
            </div>
          </form>

          <div className={cx('chat-memories-toolbar')}>
            <div
              className={cx('chat-memories-tabs')}
              role="tablist"
              aria-label="Filter memories by kind"
            >
              {(
                [
                  ['all', `All (${counts.all})`],
                  ['long_term', `Long-term (${counts.long_term})`],
                  ['short_term', `Short-term (${counts.short_term})`],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={filterKind === value}
                  className={cx(
                    'chat-memories-tab',
                    filterKind === value && 'chat-memories-tab-selected',
                  )}
                  onClick={() => setFilterKind(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className={cx('chat-memories-search')}>
              <SearchField
                aria-label="Search memories"
                placeholder="Search memories"
                size="small"
                value={search}
                onChange={setSearch}
              />
            </div>
          </div>

          {loading && items.length === 0 && (
            <div className={cx('chat-memories-empty')}>
              Loading personal memories...
            </div>
          )}

          {!(loading && items.length === 0) && filteredItems.length === 0 && (
            <div className={cx('chat-memories-empty')}>
              {items.length === 0
                ? 'No personal memories yet. Add one above or ask the assistant to remember something for you.'
                : 'No memories match the current filter.'}
            </div>
          )}

          {filteredItems.length > 0 && (
            <ul
              className={cx('chat-memories-list')}
              aria-label="Personal memories list"
            >
              {filteredItems.map(item => {
                const isEditing = editingId === item.id;
                const isBusy = busyId === item.id;
                const editTooLong =
                  editContent.length > MEMORY_CONTENT_MAX_LENGTH;
                const canSaveEdit =
                  Boolean(editContent.trim()) && !editTooLong && !isBusy;

                return (
                  <li key={item.id} className={cx('chat-memories-item')}>
                    {isEditing ? (
                      <form
                        className={cx('chat-memories-edit-form')}
                        onSubmit={event => handleSaveEdit(event, item)}
                      >
                        <textarea
                          className={cx('chat-memories-textarea')}
                          aria-label="Edit memory content"
                          rows={2}
                          maxLength={MEMORY_CONTENT_MAX_LENGTH}
                          value={editContent}
                          disabled={isBusy}
                          onChange={event => setEditContent(event.target.value)}
                        />
                        <div className={cx('chat-memories-form-footer')}>
                          <div className={cx('chat-memories-form-controls')}>
                            <select
                              className={cx('chat-memories-select')}
                              aria-label="Edit memory kind"
                              value={editKind}
                              disabled={isBusy}
                              onChange={event =>
                                setEditKind(
                                  event.target.value as ChatMemoryKind,
                                )
                              }
                            >
                              <option value="long_term">Long-term</option>
                              <option value="short_term">Short-term</option>
                            </select>
                            <span
                              className={cx(
                                'chat-memories-char-count',
                                editTooLong && 'chat-memories-char-count-over',
                              )}
                            >
                              {editContent.length} / {MEMORY_CONTENT_MAX_LENGTH}
                            </span>
                          </div>
                          <div className={cx('chat-memories-item-actions')}>
                            <Button
                              variant="secondary"
                              size="small"
                              isDisabled={isBusy}
                              onPress={cancelEdit}
                            >
                              Cancel
                            </Button>
                            <Button
                              type="submit"
                              variant="primary"
                              size="small"
                              iconStart={<RiCheckLine size="1em" />}
                              isDisabled={!canSaveEdit}
                            >
                              Save
                            </Button>
                          </div>
                        </div>
                      </form>
                    ) : (
                      <>
                        <div className={cx('chat-memories-item-top')}>
                          <p className={cx('chat-memories-item-content')}>
                            {item.content}
                          </p>
                          <div className={cx('chat-memories-badges')}>
                            <span
                              className={cx(
                                'chat-memories-badge',
                                item.kind === 'long_term'
                                  ? 'chat-memories-badge-long'
                                  : 'chat-memories-badge-short',
                              )}
                            >
                              {kindLabel(item.kind)}
                            </span>
                            <span
                              className={cx(
                                'chat-memories-badge',
                                item.source === 'stated'
                                  ? 'chat-memories-badge-stated'
                                  : 'chat-memories-badge-inferred',
                              )}
                            >
                              {sourceLabel(item.source)}
                            </span>
                          </div>
                        </div>
                        <div className={cx('chat-memories-item-bottom')}>
                          <div className={cx('chat-memories-meta')}>
                            <span>
                              Used {item.useCount}{' '}
                              {item.useCount === 1 ? 'time' : 'times'}
                            </span>
                            {item.lastUsedAt && (
                              <span>
                                Last used {formatTimestamp(item.lastUsedAt)}
                              </span>
                            )}
                            {item.kind === 'short_term' && item.expiresAt && (
                              <span>
                                Expires {formatTimestamp(item.expiresAt)}
                              </span>
                            )}
                          </div>
                          <div className={cx('chat-memories-item-actions')}>
                            {item.kind === 'short_term' && (
                              <Button
                                variant="secondary"
                                size="small"
                                iconStart={<RiArrowUpCircleLine size="1em" />}
                                isDisabled={isBusy}
                                onPress={() => void handlePromote(item)}
                              >
                                Promote to long-term
                              </Button>
                            )}
                            <ButtonIcon
                              variant="tertiary"
                              size="small"
                              icon={<RiPencilLine size="1em" />}
                              aria-label="Edit memory"
                              isDisabled={isBusy}
                              onPress={() => startEdit(item)}
                            />
                            <ButtonIcon
                              variant="tertiary"
                              size="small"
                              icon={<RiDeleteBinLine size="1em" />}
                              aria-label="Delete memory"
                              isDisabled={isBusy}
                              onPress={() => void handleDelete(item)}
                            />
                          </div>
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
