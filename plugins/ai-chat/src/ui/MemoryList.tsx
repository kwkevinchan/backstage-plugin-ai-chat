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

import { useId } from 'react';
import { Button, ButtonIcon, SearchField } from '@backstage/ui';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import {
  RiAddLine,
  RiArrowUpCircleLine,
  RiCheckLine,
  RiDeleteBinLine,
  RiPencilLine,
  RiPushpinLine,
  RiUnpinLine,
} from '@remixicon/react';
import type { ChatMemory, ChatMemoryKind } from '../api';
import type { MemoryList } from '../application/useMemoryList';
import { MEMORY_CONTENT_MAX_LENGTH } from '../application/usePersonalMemories';
import { aiChatTranslationRef } from '../translation';
import { formatTime } from './formatTime';
import { MemoryBadges } from './MemoryBadges';
import { cx } from './styles';

/** The form that adds a memory. */
export function MemoryForm({
  list,
  onTyping,
}: {
  list: MemoryList;
  onTyping(): void;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const {
    draftContent,
    setDraftContent,
    draftKind,
    setDraftKind,
    draftPinned,
    setDraftPinned,
    draftTooLong,
    creating,
    canCreate,
    submitDraft,
  } = list;
  const contentInputId = useId();
  const kindSelectId = useId();
  const pinCheckboxId = useId();
  return (
    <form
      className={cx('chat-memories-form')}
      onSubmit={submitDraft}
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
        placeholder={t('memories.newHint')}
        value={draftContent}
        disabled={creating}
        onChange={event => {
          onTyping();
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
          {draftKind === 'long_term' && (
            <label
              htmlFor={pinCheckboxId}
              className={cx('chat-memories-pin-toggle')}
            >
              <input
                id={pinCheckboxId}
                type="checkbox"
                checked={draftPinned}
                disabled={creating}
                onChange={event => setDraftPinned(event.target.checked)}
              />
              <span>Pin as core memory</span>
            </label>
          )}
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
  );
}

function MemoryEditForm({
  item,
  list,
}: {
  item: ChatMemory;
  list: MemoryList;
}) {
  const {
    editContent,
    setEditContent,
    editKind,
    setEditKind,
    editPinned,
    setEditPinned,
    busyId,
  } = list;
  const editPinCheckboxId = useId();
  const isBusy = busyId === item.id;
  const editTooLong = editContent.length > MEMORY_CONTENT_MAX_LENGTH;
  const canSaveEdit = Boolean(editContent.trim()) && !editTooLong && !isBusy;

  return (
    <form
      className={cx('chat-memories-edit-form')}
      onSubmit={event => list.saveEdit(event, item)}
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
              setEditKind(event.target.value as ChatMemoryKind)
            }
          >
            <option value="long_term">Long-term</option>
            <option value="short_term">Short-term</option>
          </select>
          {editKind === 'long_term' && (
            <label
              htmlFor={editPinCheckboxId}
              className={cx('chat-memories-pin-toggle')}
            >
              <input
                id={editPinCheckboxId}
                type="checkbox"
                checked={editPinned}
                disabled={isBusy}
                onChange={event => setEditPinned(event.target.checked)}
              />
              <span>Pin as core memory</span>
            </label>
          )}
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
            onPress={list.cancelEdit}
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
  );
}

function MemoryView({ item, list }: { item: ChatMemory; list: MemoryList }) {
  const isBusy = list.busyId === item.id;
  return (
    <>
      <div className={cx('chat-memories-item-top')}>
        <p className={cx('chat-memories-item-content')}>{item.content}</p>
        <MemoryBadges memory={item} />
      </div>
      <div className={cx('chat-memories-item-bottom')}>
        <div className={cx('chat-memories-meta')}>
          <span>
            Used {item.useCount} {item.useCount === 1 ? 'time' : 'times'}
          </span>
          {item.lastUsedAt && (
            <span>Last used {formatTime(item.lastUsedAt)}</span>
          )}
          {item.kind === 'short_term' && item.expiresAt && (
            <span>Expires {formatTime(item.expiresAt)}</span>
          )}
        </div>
        <div className={cx('chat-memories-item-actions')}>
          {item.kind === 'long_term' && (
            <Button
              variant="secondary"
              size="small"
              iconStart={
                item.pinned ? (
                  <RiUnpinLine size="1em" />
                ) : (
                  <RiPushpinLine size="1em" />
                )
              }
              aria-label={
                item.pinned ? 'Unpin core memory' : 'Pin as core memory'
              }
              isDisabled={isBusy}
              onPress={() => void list.togglePin(item)}
            >
              {item.pinned ? 'Unpin' : 'Pin'}
            </Button>
          )}
          {item.kind === 'short_term' && (
            <Button
              variant="secondary"
              size="small"
              iconStart={<RiArrowUpCircleLine size="1em" />}
              isDisabled={isBusy}
              onPress={() => void list.promote(item)}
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
            onPress={() => list.startEdit(item)}
          />
          <ButtonIcon
            variant="tertiary"
            size="small"
            icon={<RiDeleteBinLine size="1em" />}
            aria-label="Delete memory"
            isDisabled={isBusy}
            onPress={() => void list.remove(item)}
          />
        </div>
      </div>
    </>
  );
}

/** The memories with their filter and search. */
export function MemoryListView({
  items,
  loading,
  list,
}: {
  items: readonly ChatMemory[];
  loading: boolean;
  list: MemoryList;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const {
    filterKind,
    setFilterKind,
    search,
    setSearch,
    counts,
    filteredItems,
  } = list;
  return (
    <>
      <div className={cx('chat-memories-toolbar')}>
        <div
          className={cx('chat-memories-tabs')}
          role="tablist"
          aria-label="Filter memories by kind"
        >
          {(
            [
              ['all', `All (${counts.all})`],
              ['pinned', `Pinned (${counts.pinned})`],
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
        <div className={cx('chat-memories-empty')}>{t('memories.loading')}</div>
      )}

      {!(loading && items.length === 0) && filteredItems.length === 0 && (
        <div className={cx('chat-memories-empty')}>
          {items.length === 0 ? t('memories.empty') : t('memories.emptyFilter')}
        </div>
      )}

      {filteredItems.length > 0 && (
        <ul
          className={cx('chat-memories-list')}
          aria-label="Personal memories list"
        >
          {filteredItems.map(item => (
            <li key={item.id} className={cx('chat-memories-item')}>
              {list.editingId === item.id ? (
                <MemoryEditForm item={item} list={list} />
              ) : (
                <MemoryView item={item} list={list} />
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
