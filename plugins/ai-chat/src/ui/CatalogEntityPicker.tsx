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

import { useEffect, useMemo, useState } from 'react';
import { stringifyEntityRef, type Entity } from '@backstage/catalog-model';
import { configApiRef, useApi, useApiHolder } from '@backstage/core-plugin-api';
import { catalogApiRef } from '@backstage/plugin-catalog-react';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import type { AiChatReferenceSourceProps } from '@kwkevinchan/backstage-plugin-ai-chat-react';
import { describeError } from '../application/describeError';
import { aiChatTranslationRef } from '../translation';
import { textOf, type UiText } from '../domain/uiText';
import { cx } from './styles';

/** How long the picker waits after the last key before it searches. */
export const CATALOG_SEARCH_DEBOUNCE_MS = 250;

/** Most entities one search shows. */
export const CATALOG_SEARCH_LIMIT = 20;

/** Default entity kinds shown when opening the picker (excludes User, Group, Location). */
export const DEFAULT_ENTITY_KINDS: readonly string[] = [
  'System',
  'Component',
  'Resource',
  'API',
  'Template',
  'TemporalWorkflow',
];

const CONFIG_DEFAULT_KINDS_KEY = 'aiChat.input.references.defaultKinds';

type KindPresetId = 'core' | 'system' | 'component' | 'org' | 'all';

interface KindPreset {
  readonly id: KindPresetId;
  readonly label: string;
  readonly kinds: (coreKinds: readonly string[]) => string[] | undefined;
}

const KIND_PRESETS: readonly KindPreset[] = [
  { id: 'core', label: 'Core', kinds: core => [...core] },
  { id: 'system', label: 'System', kinds: () => ['System'] },
  { id: 'component', label: 'Component', kinds: () => ['Component'] },
  { id: 'org', label: 'Group & User', kinds: () => ['Group', 'User'] },
  { id: 'all', label: 'All', kinds: () => undefined },
];

const FIELDS = [
  'kind',
  'metadata.name',
  'metadata.namespace',
  'metadata.title',
  'metadata.description',
];

type Found =
  | { state: 'loading' }
  | { state: 'done'; entities: Entity[] }
  | { state: 'error'; message: UiText };

function readConfiguredDefaultKinds(
  apis: ReturnType<typeof useApiHolder>,
): readonly string[] {
  const configured = apis
    .get(configApiRef)
    ?.getOptionalStringArray(CONFIG_DEFAULT_KINDS_KEY)
    ?.map(kind => kind.trim())
    .filter(kind => kind.length > 0);
  return configured && configured.length > 0
    ? configured
    : DEFAULT_ENTITY_KINDS;
}

/**
 * The entity picker of "Add reference", like `EntityPicker` of the
 * Scaffolder: the user types, the catalog searches the name and the title,
 * and a click adds the entity. Defaults to core kinds so User, Group, and
 * Location records do not crowd the list; quick-filter buttons let the user
 * switch kinds or show all.
 */
export function CatalogEntityPicker(props: AiChatReferenceSourceProps) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const { onAdd, onClose } = props;
  const catalogApi = useApi(catalogApiRef);
  const apis = useApiHolder();
  const coreKinds = useMemo(() => readConfiguredDefaultKinds(apis), [apis]);
  const [preset, setPreset] = useState<KindPresetId>('core');
  const [term, setTerm] = useState('');
  const [found, setFound] = useState<Found>({ state: 'loading' });

  const activeKinds = useMemo(() => {
    const selected =
      KIND_PRESETS.find(item => item.id === preset) ?? KIND_PRESETS[0];
    return selected.kinds(coreKinds);
  }, [preset, coreKinds]);

  useEffect(() => {
    let cancelled = false;
    setFound({ state: 'loading' });
    const trimmed = term.trim();
    const timer = setTimeout(
      () => {
        catalogApi
          .queryEntities({
            ...(activeKinds && { filter: { kind: activeKinds } }),
            ...(trimmed && {
              fullTextFilter: {
                term: trimmed,
                fields: ['metadata.name', 'metadata.title'],
              },
            }),
            orderFields: { field: 'metadata.name', order: 'asc' },
            limit: CATALOG_SEARCH_LIMIT,
            fields: FIELDS,
          })
          .then(
            response => {
              if (!cancelled) {
                setFound({ state: 'done', entities: response.items });
              }
            },
            error => {
              if (!cancelled) {
                setFound({ state: 'error', message: describeError(error) });
              }
            },
          );
      },
      trimmed ? CATALOG_SEARCH_DEBOUNCE_MS : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [catalogApi, term, activeKinds]);

  return (
    <div className={cx('chat-entity-picker')}>
      <input
        type="search"
        className={cx('chat-sidebar-search')}
        aria-label="Search the catalog"
        placeholder={t('catalogPicker.searchHint')}
        value={term}
        // The picker opens on a click of the user, for them to type.
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        onChange={event => setTerm(event.target.value)}
      />
      <div
        className={cx('chat-entity-picker-kinds')}
        role="group"
        aria-label="Filter by kind"
      >
        {KIND_PRESETS.map(item => {
          const active = item.id === preset;
          return (
            <button
              key={item.id}
              type="button"
              className={cx(
                'chat-entity-picker-kind',
                active && 'chat-entity-picker-kind-active',
              )}
              aria-pressed={active}
              onClick={() => setPreset(item.id)}
            >
              {item.label}
            </button>
          );
        })}
      </div>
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
      {found.state === 'done' && found.entities.length === 0 && (
        <div className={cx('chat-entity-picker-note')} role="status">
          {t('catalogPicker.empty')}
        </div>
      )}
      {found.state === 'done' && found.entities.length > 0 && (
        <ul className={cx('chat-entity-picker-list')} aria-label="Entities">
          {found.entities.map(entity => {
            const ref = stringifyEntityRef(entity);
            const name = entity.metadata.title ?? entity.metadata.name;
            return (
              <li key={ref}>
                <button
                  type="button"
                  className={cx('chat-entity-picker-item')}
                  title={ref}
                  onClick={() => {
                    onAdd([{ kind: 'entity', entityRef: ref }]);
                    onClose();
                  }}
                >
                  <span className={cx('chat-entity-picker-name')}>{name}</span>
                  <span className={cx('chat-entity-picker-meta')}>
                    {entity.kind}
                    {entity.metadata.namespace &&
                    entity.metadata.namespace !== 'default'
                      ? ` · ${entity.metadata.namespace}`
                      : ''}
                  </span>
                  {entity.metadata.description && (
                    <span className={cx('chat-entity-picker-description')}>
                      {entity.metadata.description}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
