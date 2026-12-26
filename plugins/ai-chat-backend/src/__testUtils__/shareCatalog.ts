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

import { catalogServiceMock } from '@backstage/plugin-catalog-node/testUtils';
import { CatalogShareRecipients } from '../adapters/backstage/CatalogShareRecipients';
import {
  DEFAULT_SHARE_RECIPIENTS,
  type ShareRecipientEntry,
} from '../config/sharing';

type CatalogEntities = NonNullable<
  Parameters<typeof catalogServiceMock>[0]
>['entities'];

/** A user the existing share tests name as a recipient. */
export function shareUser(name: string): NonNullable<CatalogEntities>[number] {
  return {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'User',
    metadata: { name, namespace: 'default' },
    spec: { profile: { displayName: name } },
  };
}

/** A group the existing share tests name as a recipient. */
export function shareGroup(name: string): NonNullable<CatalogEntities>[number] {
  return {
    apiVersion: 'backstage.io/v1alpha1',
    kind: 'Group',
    metadata: { name, namespace: 'default' },
    spec: { type: 'team', profile: { displayName: name }, children: [] },
  };
}

/**
 * Every user and group an existing test creates a share for. Named shares
 * are refused when the subject is not in the catalog.
 */
export const SHARE_TEST_ENTITIES: NonNullable<CatalogEntities> = [
  shareUser('bob'),
  shareUser('cara'),
  shareUser('carol'),
  shareUser('guest'),
  shareUser('mallory'),
  shareGroup('team'),
  shareGroup('sre'),
];

/** Catalog check used by tests that are not about recipient configuration. */
export function shareRecipientsForTest(
  entities: NonNullable<CatalogEntities> = SHARE_TEST_ENTITIES,
  entries: readonly ShareRecipientEntry[] = DEFAULT_SHARE_RECIPIENTS,
): CatalogShareRecipients {
  return new CatalogShareRecipients(catalogServiceMock({ entities }), entries);
}
