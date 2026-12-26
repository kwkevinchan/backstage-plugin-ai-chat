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

import type { MessageReference, ReferencedEntity } from '../item';
import { noticeOf, REFERENCES_NOTICE } from './notices';
import type { PromptOverrides } from './types';

/** The facts in a fixed order, the ones that are not set left out. */
function entityJson(entity: ReferencedEntity): string {
  const ordered: Partial<ReferencedEntity> = {
    kind: entity.kind,
    namespace: entity.namespace,
    name: entity.name,
    title: entity.title,
    description: entity.description,
    type: entity.type,
    lifecycle: entity.lifecycle,
    owner: entity.owner,
    system: entity.system,
    tags: entity.tags && entity.tags.length > 0 ? entity.tags : undefined,
  };
  return JSON.stringify(ordered, null, 2);
}

/** The references of a message (B-04), with the notice before them. */
export function referencesBlock(
  references: MessageReference[],
  prompts?: PromptOverrides,
): string {
  const parts = references.map((reference, index) => {
    const label = `Reference ${index + 1}:`;
    if (reference.kind === 'text') {
      const title =
        reference.title !== undefined
          ? ` titled ${JSON.stringify(reference.title)}`
          : '';
      const from =
        reference.url !== undefined
          ? ` from ${JSON.stringify(reference.url)}`
          : '';
      return `${label} a text${title}${from}:\n${JSON.stringify(
        reference.text,
      )}`;
    }
    const ref = JSON.stringify(reference.entityRef);
    return reference.readable
      ? `${label} the entity ${ref}:\n${entityJson(reference.entity)}`
      : `${label} the entity ${ref}, whose details are not available to this user.`;
  });
  const notice = noticeOf(prompts?.referencesNotice, REFERENCES_NOTICE);
  return [...(notice !== undefined ? [notice] : []), ...parts].join('\n');
}
