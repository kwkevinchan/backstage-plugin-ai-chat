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
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { Button, ButtonIcon, SearchField } from '@backstage/ui';
import {
  RiAddLine,
  RiAlertLine,
  RiArrowLeftLine,
  RiArrowUpCircleLine,
  RiBrainLine,
  RiCheckLine,
  RiCloseLine,
  RiDeleteBinLine,
  RiPencilLine,
  RiRefreshLine,
  RiSparkling2Line,
} from '@remixicon/react';
import type {
  ApplyChatMemoryOrganizationRequest,
  ApplyChatMemoryOrganizationResult,
  ChatMemory,
  ChatMemoryKind,
  ChatMemoryOrganizeApplyChange,
  ChatMemoryOrganizePreview,
  ChatMemoryOrganizePreviewChange,
  ChatMemorySource,
  CreateChatMemoryRequest,
  UpdateChatMemoryRequest,
} from '../api';
import { describeError } from '../application/describeError';
import type { PersonalMemoriesUsage } from '../application/usePersonalMemories';
import { cx } from './styles';

export const MEMORY_CONTENT_MAX_LENGTH = 500;

const ORGANIZE_UNAVAILABLE_MESSAGE =
  'The model could not organize your memories. Nothing was changed.';

type KindFilter = 'all' | ChatMemoryKind;
type OrganizeMode = 'list' | 'organizing' | 'review' | 'preview-error';

interface ReviewChangeEntry {
  change: ChatMemoryOrganizePreviewChange;
  checked: boolean;
  draftContent: string;
  conflicted: boolean;
}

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

function changeTypeLabel(
  type: ChatMemoryOrganizePreviewChange['type'],
): string {
  if (type === 'merge') return 'Merge';
  if (type === 'rewrite') return 'Rewrite';
  return 'Delete';
}

export interface MemoriesDialogProps {
  items: readonly ChatMemory[];
  usage?: PersonalMemoriesUsage;
  loading: boolean;
  error?: string;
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

  const [organizeMode, setOrganizeMode] = useState<OrganizeMode>('list');
  const [preview, setPreview] = useState<ChatMemoryOrganizePreview>();
  const [reviewItems, setReviewItems] = useState<ReviewChangeEntry[]>([]);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string>();

  const mountedRef = useRef(true);
  const previewAbortRef = useRef<AbortController>();
  const opIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      opIdRef.current += 1;
      previewAbortRef.current?.abort();
      previewAbortRef.current = undefined;
    };
  }, []);

  const cancelOrganize = useCallback(() => {
    opIdRef.current += 1;
    previewAbortRef.current?.abort();
    previewAbortRef.current = undefined;
    setOrganizeMode('list');
    setPreview(undefined);
    setReviewItems([]);
    setApplyError(undefined);
    setApplying(false);
  }, []);

  const handleClose = useCallback(() => {
    opIdRef.current += 1;
    previewAbortRef.current?.abort();
    previewAbortRef.current = undefined;
    setOrganizeMode('list');
    setPreview(undefined);
    setReviewItems([]);
    setApplyError(undefined);
    setApplying(false);
    onClose();
  }, [onClose]);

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
      if (organizeMode !== 'list') {
        cancelOrganize();
        return;
      }
      if (editingId) {
        setEditingId(undefined);
        return;
      }
      handleClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cancelOrganize, editingId, handleClose, organizeMode]);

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

  const isFull =
    usage?.limit !== undefined &&
    usage.limit > 0 &&
    items.length >= usage.limit &&
    items.every(item => item.kind === 'long_term');

  const showInjectedLine =
    usage?.longTermCount !== undefined &&
    usage.longTermInjectedCount !== undefined &&
    usage.longTermInjectedCount < usage.longTermCount;

  const trimmedDraft = draftContent.trim();
  const draftTooLong = draftContent.length > MEMORY_CONTENT_MAX_LENGTH;
  const canCreate = Boolean(trimmedDraft) && !draftTooLong && !creating;

  const selectedCount = useMemo(
    () => reviewItems.filter(entry => entry.checked).length,
    [reviewItems],
  );

  const hasInvalidCheckedDraft = useMemo(
    () =>
      reviewItems.some(
        entry =>
          entry.checked &&
          entry.change.type !== 'delete' &&
          (!entry.draftContent.trim() ||
            entry.draftContent.length > MEMORY_CONTENT_MAX_LENGTH),
      ),
    [reviewItems],
  );

  const canApply = selectedCount > 0 && !hasInvalidCheckedDraft && !applying;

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

  const startOrganize = useCallback(async () => {
    if (!onPreviewOrganize) return;
    onClearError();
    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;
    const mine = ++opIdRef.current;

    setEditingId(undefined);
    setOrganizeMode('organizing');
    setPreview(undefined);
    setReviewItems([]);
    setApplyError(undefined);

    try {
      const result = await onPreviewOrganize(controller.signal);
      if (!mountedRef.current || mine !== opIdRef.current) return;
      previewAbortRef.current = undefined;
      setPreview(result);
      setReviewItems(
        result.changes.map(change => ({
          change,
          checked: true,
          draftContent: change.type === 'delete' ? '' : change.content,
          conflicted: false,
        })),
      );
      setOrganizeMode('review');
    } catch (cause) {
      if (!mountedRef.current || mine !== opIdRef.current) return;
      previewAbortRef.current = undefined;
      if (
        controller.signal.aborted ||
        (cause instanceof Error && cause.name === 'AbortError')
      ) {
        return;
      }
      setOrganizeMode('preview-error');
    }
  }, [onClearError, onPreviewOrganize]);

  const toggleReviewItem = (index: number) => {
    setReviewItems(prev =>
      prev.map((entry, idx) =>
        idx === index ? { ...entry, checked: !entry.checked } : entry,
      ),
    );
  };

  const updateReviewDraft = (index: number, value: string) => {
    setReviewItems(prev =>
      prev.map((entry, idx) =>
        idx === index ? { ...entry, draftContent: value } : entry,
      ),
    );
  };

  const handleApplyOrganize = useCallback(async () => {
    if (!onApplyOrganize || applying) return;
    const submitted = reviewItems
      .map((entry, reviewIndex) => ({ entry, reviewIndex }))
      .filter(({ entry }) => entry.checked);
    if (submitted.length === 0) return;

    const changes: ChatMemoryOrganizeApplyChange[] = submitted.map(
      ({ entry }) => {
        const sources = entry.change.sources.map(source => ({
          id: source.id,
          revision: source.revision,
        }));
        if (entry.change.type === 'delete') {
          return { type: 'delete', sources };
        }
        return {
          type: entry.change.type,
          content: entry.draftContent.trim(),
          sources,
        };
      },
    );

    const mine = ++opIdRef.current;
    setApplying(true);
    setApplyError(undefined);
    try {
      const result = await onApplyOrganize({ changes });
      if (!mountedRef.current || mine !== opIdRef.current) return;
      if (result.status === 'conflict') {
        const conflictedReviewIndices = new Set<number>();
        for (const submittedIndex of result.conflictIndices) {
          const mapped = submitted[submittedIndex];
          if (mapped !== undefined) {
            conflictedReviewIndices.add(mapped.reviewIndex);
          }
        }
        setReviewItems(prev =>
          prev.map((entry, idx) =>
            conflictedReviewIndices.has(idx)
              ? { ...entry, checked: false, conflicted: true }
              : entry,
          ),
        );
        setApplyError(
          result.message ||
            'Some memories changed since preview. Affected items were unchecked so you can apply the remaining changes.',
        );
        return;
      }
      cancelOrganize();
    } catch (cause) {
      if (!mountedRef.current || mine !== opIdRef.current) return;
      setApplyError(describeError(cause));
    } finally {
      if (mountedRef.current && mine === opIdRef.current) {
        setApplying(false);
      }
    }
  }, [applying, cancelOrganize, onApplyOrganize, reviewItems]);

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
                    {items.length} of {usage.limit} saved
                  </span>
                  {showInjectedLine && (
                    <span>
                      The assistant reads {usage.longTermInjectedCount} of{' '}
                      {usage.longTermCount} long-term memories
                    </span>
                  )}
                </div>
              ) : (
                <p className={cx('chat-memories-subtitle')}>
                  Preferences and context remembered across your conversations.
                </p>
              )}
            </div>
          </div>
          <div className={cx('chat-memories-header-actions')}>
            {usage?.organizeEnabled && organizeMode === 'list' && (
              <Button
                variant="secondary"
                size="small"
                iconStart={<RiSparkling2Line size="1em" />}
                isDisabled={loading || items.length < 2}
                onPress={() => void startOrganize()}
              >
                Organize
              </Button>
            )}
            {organizeMode === 'list' && (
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
          {organizeMode === 'organizing' && (
            <div className={cx('chat-memories-organize-state')} role="status">
              <p className={cx('chat-memories-organize-state-title')}>
                Organizing your memories...
              </p>
              <p className={cx('chat-memories-organize-state-desc')}>
                Reviewing your saved memories for duplicates and wording
                improvements. Nothing is changed until you apply.
              </p>
              <div className={cx('chat-memories-organize-state-actions')}>
                <Button
                  variant="secondary"
                  size="small"
                  onPress={cancelOrganize}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {organizeMode === 'preview-error' && (
            <div className={cx('chat-memories-organize-state')}>
              <div className={cx('chat-error')} role="alert">
                {ORGANIZE_UNAVAILABLE_MESSAGE}
              </div>
              <div className={cx('chat-memories-organize-state-actions')}>
                <Button
                  variant="secondary"
                  size="small"
                  onPress={cancelOrganize}
                >
                  Back
                </Button>
                <Button
                  variant="primary"
                  size="small"
                  iconStart={<RiRefreshLine size="1em" />}
                  onPress={() => void startOrganize()}
                >
                  Try again
                </Button>
              </div>
            </div>
          )}

          {organizeMode === 'review' && preview && (
            <div className={cx('chat-memories-organize-review')}>
              <div className={cx('chat-memories-organize-topbar')}>
                <Button
                  variant="tertiary"
                  size="small"
                  iconStart={<RiArrowLeftLine size="1em" />}
                  isDisabled={applying}
                  onPress={cancelOrganize}
                >
                  Back
                </Button>
                <span className={cx('chat-memories-organize-summary')}>
                  {reviewItems.length > 0
                    ? `${reviewItems.length} suggested ${
                        reviewItems.length === 1 ? 'change' : 'changes'
                      }`
                    : 'Review suggestions'}
                </span>
              </div>

              {preview.considered < preview.total && (
                <p className={cx('chat-memories-organize-notice')}>
                  Looked at {preview.considered} of {preview.total} memories.
                </p>
              )}

              {applyError && (
                <div className={cx('chat-error')} role="alert">
                  {applyError}
                </div>
              )}

              {reviewItems.length === 0 ? (
                <div className={cx('chat-memories-empty')}>
                  Nothing to organize.
                </div>
              ) : (
                <ul
                  className={cx('chat-memories-organize-list')}
                  aria-label="Suggested memory changes"
                >
                  {reviewItems.map((entry, index) => {
                    const {
                      change,
                      checked,
                      draftContent: draft,
                      conflicted,
                    } = entry;
                    const draftOver = draft.length > MEMORY_CONTENT_MAX_LENGTH;
                    const draftEmpty =
                      change.type !== 'delete' && !draft.trim();
                    const typeLabel = changeTypeLabel(change.type);
                    const changeKey = `${change.type}-${change.sources
                      .map(source => source.id)
                      .join('-')}-${index}`;

                    return (
                      <li
                        key={changeKey}
                        className={cx(
                          'chat-memories-organize-card',
                          !checked && 'chat-memories-organize-card-unchecked',
                          conflicted && 'chat-memories-organize-card-conflict',
                        )}
                        data-conflicted={conflicted ? 'true' : undefined}
                      >
                        <div className={cx('chat-memories-organize-card-head')}>
                          <label className={cx('chat-memories-organize-check')}>
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={applying}
                              aria-label={`Select ${typeLabel.toLowerCase()} change ${
                                index + 1
                              }`}
                              onChange={() => toggleReviewItem(index)}
                            />
                            <span
                              className={cx(
                                'chat-memories-badge',
                                change.type === 'merge' &&
                                  'chat-memories-organize-type-merge',
                                change.type === 'rewrite' &&
                                  'chat-memories-organize-type-rewrite',
                                change.type === 'delete' &&
                                  'chat-memories-organize-type-delete',
                              )}
                            >
                              {typeLabel}
                            </span>
                          </label>
                          {conflicted && (
                            <span
                              className={cx(
                                'chat-memories-organize-conflict-tag',
                              )}
                            >
                              Changed since preview
                            </span>
                          )}
                        </div>

                        <div className={cx('chat-memories-organize-section')}>
                          <span className={cx('chat-memories-organize-label')}>
                            {change.sources.length > 1
                              ? 'Original memories'
                              : 'Original memory'}
                          </span>
                          <ul className={cx('chat-memories-organize-sources')}>
                            {change.sources.map(source => (
                              <li
                                key={source.id}
                                className={cx('chat-memories-organize-source')}
                              >
                                <p
                                  className={cx(
                                    'chat-memories-organize-source-text',
                                  )}
                                >
                                  {source.content}
                                </p>
                                <div className={cx('chat-memories-badges')}>
                                  <span
                                    className={cx(
                                      'chat-memories-badge',
                                      source.kind === 'long_term'
                                        ? 'chat-memories-badge-long'
                                        : 'chat-memories-badge-short',
                                    )}
                                  >
                                    {kindLabel(source.kind)}
                                  </span>
                                  <span
                                    className={cx(
                                      'chat-memories-badge',
                                      source.source === 'stated'
                                        ? 'chat-memories-badge-stated'
                                        : 'chat-memories-badge-inferred',
                                    )}
                                  >
                                    {sourceLabel(source.source)}
                                  </span>
                                </div>
                              </li>
                            ))}
                          </ul>
                        </div>

                        {change.type !== 'delete' && (
                          <div className={cx('chat-memories-organize-section')}>
                            <div
                              className={cx(
                                'chat-memories-organize-result-head',
                              )}
                            >
                              <span
                                className={cx('chat-memories-organize-label')}
                              >
                                {change.type === 'merge'
                                  ? 'Merged result'
                                  : 'Rewritten result'}
                              </span>
                              {change.type === 'merge' && (
                                <div className={cx('chat-memories-badges')}>
                                  <span
                                    className={cx(
                                      'chat-memories-badge',
                                      change.result.kind === 'long_term'
                                        ? 'chat-memories-badge-long'
                                        : 'chat-memories-badge-short',
                                    )}
                                  >
                                    {kindLabel(change.result.kind)}
                                  </span>
                                  <span
                                    className={cx(
                                      'chat-memories-badge',
                                      change.result.source === 'stated'
                                        ? 'chat-memories-badge-stated'
                                        : 'chat-memories-badge-inferred',
                                    )}
                                  >
                                    {sourceLabel(change.result.source)}
                                  </span>
                                </div>
                              )}
                            </div>
                            <textarea
                              className={cx('chat-memories-textarea')}
                              aria-label={`Result for ${typeLabel.toLowerCase()} change ${
                                index + 1
                              }`}
                              rows={2}
                              maxLength={MEMORY_CONTENT_MAX_LENGTH}
                              value={draft}
                              disabled={applying}
                              onChange={event =>
                                updateReviewDraft(index, event.target.value)
                              }
                            />
                            <span
                              className={cx(
                                'chat-memories-char-count',
                                (draftOver || (checked && draftEmpty)) &&
                                  'chat-memories-char-count-over',
                              )}
                            >
                              {draft.length} / {MEMORY_CONTENT_MAX_LENGTH}
                            </span>
                          </div>
                        )}

                        <p className={cx('chat-memories-organize-reason')}>
                          {change.reason}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {organizeMode === 'list' && (
            <>
              {isFull && (
                <div className={cx('chat-memories-full-banner')} role="status">
                  <RiAlertLine
                    size="1.1em"
                    className={cx('chat-memories-full-icon')}
                    aria-hidden="true"
                  />
                  <span>
                    Memory is full. New memories are not saved until you
                    organize or delete some.
                  </span>
                </div>
              )}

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

              {!(loading && items.length === 0) &&
                filteredItems.length === 0 && (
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
                              onChange={event =>
                                setEditContent(event.target.value)
                              }
                            />
                            <div className={cx('chat-memories-form-footer')}>
                              <div
                                className={cx('chat-memories-form-controls')}
                              >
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
                                    editTooLong &&
                                      'chat-memories-char-count-over',
                                  )}
                                >
                                  {editContent.length} /{' '}
                                  {MEMORY_CONTENT_MAX_LENGTH}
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
                                {item.kind === 'short_term' &&
                                  item.expiresAt && (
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
                                    iconStart={
                                      <RiArrowUpCircleLine size="1em" />
                                    }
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
            </>
          )}
        </div>

        {organizeMode === 'review' && reviewItems.length > 0 && (
          <div className={cx('chat-memories-footer')}>
            <span className={cx('chat-memories-footer-summary')}>
              {selectedCount} of {reviewItems.length} selected
            </span>
            <div className={cx('chat-memories-footer-actions')}>
              <Button
                variant="secondary"
                size="small"
                isDisabled={applying}
                onPress={cancelOrganize}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="small"
                iconStart={<RiCheckLine size="1em" />}
                isDisabled={!canApply}
                onPress={() => void handleApplyOrganize()}
              >
                {applying
                  ? 'Applying...'
                  : `Apply ${selectedCount} ${
                      selectedCount === 1 ? 'change' : 'changes'
                    }`}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
