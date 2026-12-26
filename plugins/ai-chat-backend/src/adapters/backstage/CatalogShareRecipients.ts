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

import type { BackstageCredentials } from '@backstage/backend-plugin-api';
import type { CatalogService } from '@backstage/plugin-catalog-node';
import type { FilterPredicate } from '@backstage/filter-predicates';
import type {
  ShareRecipientCandidate,
  ShareRecipientPage,
  ShareRecipients,
} from '../../application/ports';
import type { ShareRecipientEntry } from '../../config/sharing';
import {
  normalizeEntityRef,
  normalizeSubjectRef,
  type Principal,
} from '../../domain';

type Catalog = Pick<CatalogService, 'queryEntities' | 'getEntitiesByRefs'>;

type CatalogEntity = Awaited<
  ReturnType<CatalogService['queryEntities']>
>['items'][number];

/** How many catalog entities one search reads. Expansion may yield more rows. */
const SEARCH_LIMIT = 20;

const FULL_TEXT_FIELDS = [
  'metadata.name',
  'metadata.title',
  'spec.profile.displayName',
  'spec.profile.email',
];

const ENTITY_FIELDS = [
  'kind',
  'metadata.name',
  'metadata.namespace',
  'metadata.title',
  'spec.profile.displayName',
  'relations',
];

const SUBJECT_FIELDS = [
  'kind',
  'metadata.name',
  'metadata.namespace',
  'metadata.title',
  'spec.profile.displayName',
];

const text = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

/** Display name, then title, then name. Email is never a title. */
function titleOf(entity: CatalogEntity): string {
  const spec = entity.spec as
    | { profile?: { displayName?: unknown } }
    | undefined;
  return (
    text(spec?.profile?.displayName) ??
    text(entity.metadata.title) ??
    entity.metadata.name
  );
}

function entityRefOf(entity: CatalogEntity): string {
  const namespace = entity.metadata.namespace ?? 'default';
  return `${entity.kind}:${namespace}/${entity.metadata.name}`.toLowerCase();
}

function isUserOrGroup(kind: string): boolean {
  const lower = kind.toLowerCase();
  return lower === 'user' || lower === 'group';
}

function refParts(
  ref: string,
): { kind: string; namespace: string; name: string } | undefined {
  const normalized = normalizeEntityRef(ref);
  if (normalized === undefined) return undefined;
  const match = /^([^:]+):([^/]+)\/(.+)$/.exec(normalized);
  if (!match) return undefined;
  return { kind: match[1], namespace: match[2], name: match[3] };
}

/**
 * Searches and checks share recipients through the catalog, with the
 * caller's credentials. The predicate from configuration is passed through.
 */
export class CatalogShareRecipients implements ShareRecipients {
  constructor(
    private readonly catalog: Catalog,
    private readonly entries: readonly ShareRecipientEntry[],
  ) {}

  async search(input: {
    principal: Principal;
    query: string;
  }): Promise<ShareRecipientPage> {
    const term = input.query.trim();
    const response = await this.catalog.queryEntities(
      {
        query: this.searchQuery(),
        ...(term.length > 0 && {
          fullTextFilter: { term, fields: [...FULL_TEXT_FIELDS] },
        }),
        orderFields: { field: 'metadata.name', order: 'asc' },
        limit: SEARCH_LIMIT,
        totalItems: 'exclude',
        fields: [...ENTITY_FIELDS],
      },
      this.options(input.principal),
    );
    const caller =
      normalizeSubjectRef(input.principal.userRef) ??
      input.principal.userRef.toLowerCase();
    const indirect = response.items.filter(
      entity => !isUserOrGroup(entity.kind),
    );
    const owners = await this.ownersOf(indirect, input.principal);
    const items: ShareRecipientCandidate[] = [];
    const seen = new Set<string>();
    const push = (row: ShareRecipientCandidate) => {
      if (row.subjectRef === caller) return;
      const key = `${row.subjectRef}\0${row.via?.entityRef ?? ''}`;
      if (seen.has(key)) return;
      seen.add(key);
      items.push(row);
    };
    for (const entity of response.items) {
      if (isUserOrGroup(entity.kind)) {
        const subjectRef = normalizeSubjectRef(entityRefOf(entity));
        if (subjectRef === undefined) continue;
        push({ subjectRef, title: titleOf(entity), kind: entity.kind });
        continue;
      }
      const via = {
        entityRef: entityRefOf(entity),
        title: titleOf(entity),
        kind: entity.kind,
      };
      const targets = ownedByTargets(entity);
      for (const subjectRef of targets) {
        const owner = owners.get(subjectRef);
        if (owner === undefined) continue;
        push({
          subjectRef,
          title: titleOf(owner),
          kind: owner.kind,
          via,
        });
      }
    }
    return {
      items,
      truncated: Boolean(response.pageInfo?.nextCursor),
    };
  }

  async allows(input: {
    principal: Principal;
    subjectRef: string;
    viaRef?: string;
  }): Promise<boolean> {
    const subject = refParts(input.subjectRef);
    if (subject === undefined || !isUserOrGroup(subject.kind)) return false;
    if (input.viaRef === undefined) {
      const entry = this.entryFor(subject.kind);
      if (entry === undefined || !isUserOrGroup(entry.kind)) return false;
      const found = await this.catalog.queryEntities(
        {
          query: this.entityQuery(entry, subject),
          limit: 1,
          totalItems: 'exclude',
          fields: ['kind', 'metadata.name', 'metadata.namespace'],
        },
        this.options(input.principal),
      );
      return found.items.length > 0;
    }
    const via = refParts(input.viaRef);
    if (via === undefined) return false;
    const entry = this.entryFor(via.kind);
    if (entry === undefined) return false;
    const matched = await this.catalog.queryEntities(
      {
        query: this.entityQuery(entry, via, input.subjectRef),
        limit: 1,
        totalItems: 'exclude',
        fields: ['kind', 'metadata.name', 'metadata.namespace'],
      },
      this.options(input.principal),
    );
    if (matched.items.length === 0) return false;
    const loaded = await this.catalog.getEntitiesByRefs(
      { entityRefs: [input.subjectRef], fields: [...SUBJECT_FIELDS] },
      this.options(input.principal),
    );
    const owner = loaded.items[0];
    return owner !== undefined && owner !== null && isUserOrGroup(owner.kind);
  }

  private searchQuery(): FilterPredicate {
    return {
      $any: this.entries.map(entry => ({
        $all: [
          { kind: entry.kind },
          ...(entry.filter === undefined ? [] : [entry.filter]),
        ],
      })),
    };
  }

  /**
   * Kind, namespace, name, the entry's filter, and, when `ownedBySubject`
   * is set, an `ownedBy` relation to that subject. The catalog matches it.
   * A via-check passes the via entry's filter, not the subject's.
   */
  private entityQuery(
    entry: ShareRecipientEntry,
    ref: { kind: string; namespace: string; name: string },
    ownedBySubject?: string,
  ): FilterPredicate {
    const clauses: FilterPredicate[] = [
      { kind: entry.kind },
      { 'metadata.namespace': ref.namespace },
      { 'metadata.name': ref.name },
    ];
    if (entry.filter !== undefined) clauses.push(entry.filter);
    if (ownedBySubject !== undefined) {
      clauses.push({
        relations: {
          $contains: { type: 'ownedBy', targetRef: ownedBySubject },
        },
      });
    }
    return { $all: clauses };
  }

  private entryFor(kind: string): ShareRecipientEntry | undefined {
    const key = kind.toLowerCase();
    return this.entries.find(entry => entry.kind.toLowerCase() === key);
  }

  private options(principal: Principal): { credentials: BackstageCredentials } {
    return { credentials: principal.credentials as BackstageCredentials };
  }

  /** Existing user and group targets of `ownedBy`. One catalog call. */
  private async ownersOf(
    entities: readonly CatalogEntity[],
    principal: Principal,
  ): Promise<Map<string, CatalogEntity>> {
    const refs = [
      ...new Set(entities.flatMap(entity => ownedByTargets(entity))),
    ];
    const found = new Map<string, CatalogEntity>();
    if (refs.length === 0) return found;
    const loaded = await this.catalog.getEntitiesByRefs(
      { entityRefs: refs, fields: [...SUBJECT_FIELDS] },
      this.options(principal),
    );
    loaded.items.forEach((entity, index) => {
      if (
        entity === undefined ||
        entity === null ||
        !isUserOrGroup(entity.kind)
      ) {
        return;
      }
      const ref = refs[index];
      if (ref !== undefined) found.set(ref, entity);
    });
    return found;
  }
}

/** Normalized user or group refs in `ownedBy`, one each, in ref order. */
function ownedByTargets(entity: CatalogEntity): string[] {
  const relations = entity.relations ?? [];
  const refs = relations
    .filter(relation => relation.type.toLowerCase() === 'ownedby')
    .map(relation => normalizeSubjectRef(relation.targetRef))
    .filter((ref): ref is string => ref !== undefined);
  return [...new Set(refs)].sort();
}
