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

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from '@backstage/ui';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import type { ChatShareRecipient } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { AiChatApi } from '../api';
import { describeError } from '../application/describeError';
import { textOf, type UiText } from '../domain/uiText';
import { aiChatTranslationRef } from '../translation';
import { cx } from './styles';

/** How long the recipient search waits after the last key before it searches. */
const SHARE_RECIPIENT_SEARCH_DEBOUNCE_MS = 250;

/** The longest search text that `GET /share-recipients` accepts. */
const MAX_SEARCH_LENGTH = 200;

/** The key of one candidate: the subject, and the entity it was found through. */
function recipientKey(item: ChatShareRecipient): string {
  return `${item.subjectRef}|${item.via?.entityRef ?? ''}`;
}

/** The name of a candidate: "Payments → Payments Team" when found through another entity. */
function recipientName(item: ChatShareRecipient): string {
  return item.via ? `${item.via.title} → ${item.title}` : item.title;
}

type Search =
  | { state: 'loading' }
  | { state: 'done'; items: ChatShareRecipient[]; truncated: boolean }
  | { state: 'error'; message: UiText };

/**
 * The search menu of "Specific people or groups": a combobox whose listbox
 * shows the candidates of `GET /share-recipients`. It searches 250 ms after
 * typing stops, and a response of an earlier search that arrives late is
 * dropped. Arrow keys move the active option, Enter selects it, Escape
 * closes the list.
 */
export function RecipientSearch(props: {
  api: AiChatApi;
  disabled: boolean;
  selected: ChatShareRecipient | undefined;
  onSelect(item: ChatShareRecipient | undefined): void;
}) {
  const { api, disabled, selected, onSelect } = props;
  const { t } = useTranslationRef(aiChatTranslationRef);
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
        placeholder={t('recipientSearch.hint')}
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
              {t('recipientSearch.error', {
                error: textOf(t, search.message),
              })}
            </div>
          )}
          {search.state === 'done' && items.length === 0 && (
            <div className={cx('share-recipient-note')} role="status">
              {t('recipientSearch.empty')}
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
              {t('recipientSearch.truncated')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
