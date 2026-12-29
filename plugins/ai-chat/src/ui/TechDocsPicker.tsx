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

import { useEffect, useState } from 'react';
import { useApi } from '@backstage/core-plugin-api';
import { searchApiRef } from '@backstage/plugin-search-react';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import type { AiChatReferenceSourceProps } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { describeError } from '../application/describeError';
import { aiChatTranslationRef } from '../translation';
import { textOf, type UiText } from '../domain/uiText';
import { cx } from './styles';

/** How long the picker waits after the last key before searching TechDocs. */
export const TECHDOCS_SEARCH_DEBOUNCE_MS = 250;

/** Most TechDocs pages one search shows. */
export const TECHDOCS_SEARCH_LIMIT = 20;

interface TechDocsHit {
  readonly title: string;
  readonly location: string;
  readonly text: string;
}

type Found =
  | { state: 'loading' }
  | { state: 'done'; docs: TechDocsHit[] }
  | { state: 'error'; message: UiText };

function buildReferenceText(doc: TechDocsHit): string {
  const parts: string[] = [];
  if (doc.title) parts.push(`Title: ${doc.title}`);
  if (doc.location) parts.push(`Path: ${doc.location}`);
  const excerpt = doc.text.trim();
  if (excerpt) parts.push(excerpt);
  return parts.join('\n') || doc.location || doc.title || 'TechDocs page';
}

/**
 * Built-in "Add reference" picker for TechDocs pages, backed by Backstage's
 * `searchApiRef` (`types: ['techdocs']`). Selecting a result attaches its
 * title, `/docs/...` path, and excerpt as a text reference.
 */
export function TechDocsPicker(props: AiChatReferenceSourceProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const { onAdd, onClose } = props;
  const searchApi = useApi(searchApiRef);
  const [term, setTerm] = useState('');
  const [found, setFound] = useState<Found>({ state: 'loading' });

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setFound({ state: 'loading' });
    const trimmed = term.trim();
    const timer = setTimeout(
      () => {
        searchApi
          .query(
            {
              term: trimmed,
              types: ['techdocs'],
              pageLimit: TECHDOCS_SEARCH_LIMIT,
            },
            { signal: controller.signal },
          )
          .then(
            resultSet => {
              if (cancelled) return;
              const docs: TechDocsHit[] = resultSet.results.map(item => ({
                title: item.document.title || item.document.location,
                location: item.document.location,
                text: item.document.text ?? '',
              }));
              setFound({ state: 'done', docs });
            },
            error => {
              if (!cancelled) {
                setFound({ state: 'error', message: describeError(error) });
              }
            },
          );
      },
      trimmed ? TECHDOCS_SEARCH_DEBOUNCE_MS : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchApi, term]);

  return (
    <div className={cx('chat-entity-picker')}>
      <input
        type="search"
        className={cx('chat-sidebar-search')}
        aria-label="Search TechDocs"
        placeholder={t('techDocsPicker.searchHint')}
        value={term}
        // The picker opens on a click of the user, for them to type.
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        onChange={event => setTerm(event.target.value)}
      />
      {found.state === 'loading' && (
        <div className={cx('chat-entity-picker-note')} role="status">
          Searching...
        </div>
      )}
      {found.state === 'error' && (
        <div className={cx('chat-error')} role="alert">
          {textOf(t, found.message)}
        </div>
      )}
      {found.state === 'done' && found.docs.length === 0 && (
        <div className={cx('chat-entity-picker-note')} role="status">
          {t('techDocsPicker.empty')}
        </div>
      )}
      {found.state === 'done' && found.docs.length > 0 && (
        <ul className={cx('chat-entity-picker-list')} aria-label="TechDocs">
          {found.docs.map((doc, index) => (
            <li key={`${doc.location}:${index}`}>
              <button
                type="button"
                className={cx('chat-entity-picker-item')}
                title={doc.location}
                onClick={() => {
                  onAdd([
                    {
                      kind: 'text',
                      title: doc.title,
                      ...(doc.location ? { url: doc.location } : {}),
                      text: buildReferenceText(doc),
                    },
                  ]);
                  onClose();
                }}
              >
                <span className={cx('chat-entity-picker-name')}>
                  {doc.title}
                </span>
                {doc.location && (
                  <span className={cx('chat-entity-picker-meta')}>
                    {doc.location}
                  </span>
                )}
                {doc.text.trim() && (
                  <span className={cx('chat-entity-picker-description')}>
                    {doc.text.trim()}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
