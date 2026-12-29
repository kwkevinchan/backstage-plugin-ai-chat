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

import { Button } from '@backstage/ui';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import { RiArrowLeftLine, RiCheckLine, RiRefreshLine } from '@remixicon/react';
import type { ChatMemoryOrganizePreviewChange } from '../api';
import type {
  MemoryOrganize,
  ReviewChangeEntry,
} from '../application/useMemoryOrganize';
import { MEMORY_CONTENT_MAX_LENGTH } from '../application/usePersonalMemories';
import { textOf } from '../domain/uiText';
import { aiChatTranslationRef } from '../translation';
import { MemoryBadges } from './MemoryBadges';
import { cx } from './styles';

function changeTypeLabel(
  type: ChatMemoryOrganizePreviewChange['type'],
): string {
  if (type === 'merge') return 'Merge';
  if (type === 'rewrite') return 'Rewrite';
  return 'Delete';
}

/** One suggested change: the memories it touches, and its result to edit. */
function SuggestedChange({
  entry,
  index,
  applying,
  onToggle,
  onDraftChange,
}: {
  entry: ReviewChangeEntry;
  index: number;
  applying: boolean;
  onToggle(): void;
  onDraftChange(value: string): void;
}) {
  const { change, checked, draftContent: draft, conflicted } = entry;
  const draftOver = draft.length > MEMORY_CONTENT_MAX_LENGTH;
  const draftEmpty = change.type !== 'delete' && !draft.trim();
  const typeLabel = changeTypeLabel(change.type);
  return (
    <li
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
            aria-label={`Select ${typeLabel.toLowerCase()} change ${index + 1}`}
            onChange={onToggle}
          />
          <span
            className={cx(
              'chat-memories-badge',
              change.type === 'merge' && 'chat-memories-organize-type-merge',
              change.type === 'rewrite' &&
                'chat-memories-organize-type-rewrite',
              change.type === 'delete' && 'chat-memories-organize-type-delete',
            )}
          >
            {typeLabel}
          </span>
        </label>
        {conflicted && (
          <span className={cx('chat-memories-organize-conflict-tag')}>
            Changed since preview
          </span>
        )}
      </div>

      <div className={cx('chat-memories-organize-section')}>
        <span className={cx('chat-memories-organize-label')}>
          {change.sources.length > 1 ? 'Original memories' : 'Original memory'}
        </span>
        <ul className={cx('chat-memories-organize-sources')}>
          {change.sources.map(source => (
            <li key={source.id} className={cx('chat-memories-organize-source')}>
              <p className={cx('chat-memories-organize-source-text')}>
                {source.content}
              </p>
              <MemoryBadges memory={source} />
            </li>
          ))}
        </ul>
      </div>

      {change.type !== 'delete' && (
        <div className={cx('chat-memories-organize-section')}>
          <div className={cx('chat-memories-organize-result-head')}>
            <span className={cx('chat-memories-organize-label')}>
              {change.type === 'merge' ? 'Merged result' : 'Rewritten result'}
            </span>
            <MemoryBadges memory={change.result} />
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
            onChange={event => onDraftChange(event.target.value)}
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

      <p className={cx('chat-memories-organize-reason')}>{change.reason}</p>
    </li>
  );
}

/** What the dialog shows while the memories are being organized. */
export function MemoryOrganizeReview({
  organize,
  onStart,
}: {
  organize: MemoryOrganize;
  onStart(): void;
}) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const { mode, preview, items, applying, applyError } = organize;
  if (mode === 'organizing') {
    return (
      <div className={cx('chat-memories-organize-state')} role="status">
        <p className={cx('chat-memories-organize-state-title')}>
          {t('memoryOrganize.running')}
        </p>
        <p className={cx('chat-memories-organize-state-desc')}>
          {t('memoryOrganize.runningDescription')}
        </p>
        <div className={cx('chat-memories-organize-state-actions')}>
          <Button variant="secondary" size="small" onPress={organize.cancel}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }
  if (mode === 'preview-error') {
    return (
      <div className={cx('chat-memories-organize-state')}>
        <div className={cx('chat-error')} role="alert">
          {t('memoryOrganize.failed')}
        </div>
        <div className={cx('chat-memories-organize-state-actions')}>
          <Button variant="secondary" size="small" onPress={organize.cancel}>
            Back
          </Button>
          <Button
            variant="primary"
            size="small"
            iconStart={<RiRefreshLine size="1em" />}
            onPress={onStart}
          >
            Try again
          </Button>
        </div>
      </div>
    );
  }
  if (mode !== 'review' || !preview) return null;
  return (
    <div className={cx('chat-memories-organize-review')}>
      <div className={cx('chat-memories-organize-topbar')}>
        <Button
          variant="tertiary"
          size="small"
          iconStart={<RiArrowLeftLine size="1em" />}
          isDisabled={applying}
          onPress={organize.cancel}
        >
          Back
        </Button>
        <span className={cx('chat-memories-organize-summary')}>
          {items.length > 0
            ? `${items.length} suggested ${
                items.length === 1 ? 'change' : 'changes'
              }`
            : 'Review suggestions'}
        </span>
      </div>

      {preview.considered < preview.total && (
        <p className={cx('chat-memories-organize-notice')}>
          {t('memoryOrganize.considered', {
            considered: String(preview.considered),
            total: String(preview.total),
          })}
        </p>
      )}

      {applyError && (
        <div className={cx('chat-error')} role="alert">
          {textOf(t, applyError)}
        </div>
      )}

      {items.length === 0 ? (
        <div className={cx('chat-memories-empty')}>
          {t('memoryOrganize.empty')}
        </div>
      ) : (
        <ul
          className={cx('chat-memories-organize-list')}
          aria-label="Suggested memory changes"
        >
          {items.map((entry, index) => (
            <SuggestedChange
              key={`${entry.change.type}-${entry.change.sources
                .map(source => source.id)
                .join('-')}-${index}`}
              entry={entry}
              index={index}
              applying={applying}
              onToggle={() => organize.toggleItem(index)}
              onDraftChange={value => organize.updateDraft(index, value)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/** The bar that applies the picked changes, below the review. */
export function MemoryOrganizeFooter({
  organize,
}: {
  organize: MemoryOrganize;
}) {
  const { mode, items, applying, selectedCount, canApply } = organize;
  if (mode !== 'review' || items.length === 0) return null;
  return (
    <div className={cx('chat-memories-footer')}>
      <span className={cx('chat-memories-footer-summary')}>
        {selectedCount} of {items.length} selected
      </span>
      <div className={cx('chat-memories-footer-actions')}>
        <Button
          variant="secondary"
          size="small"
          isDisabled={applying}
          onPress={organize.cancel}
        >
          Cancel
        </Button>
        <Button
          variant="primary"
          size="small"
          iconStart={<RiCheckLine size="1em" />}
          isDisabled={!canApply}
          onPress={() => void organize.apply()}
        >
          {applying
            ? 'Applying...'
            : `Apply ${selectedCount} ${
                selectedCount === 1 ? 'change' : 'changes'
              }`}
        </Button>
      </div>
    </div>
  );
}
