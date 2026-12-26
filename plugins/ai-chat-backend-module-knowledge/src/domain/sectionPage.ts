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

import type {
  KnowledgeChunk,
  KnowledgeSection,
  ReadSectionOptions,
} from './knowledge';

/** Returns the part of a section that `options` asks for. */
export function paginateSection(
  chunk: Pick<
    KnowledgeChunk,
    | 'docRef'
    | 'entityRef'
    | 'title'
    | 'sectionId'
    | 'headingPath'
    | 'parentContent'
  >,
  options?: ReadSectionOptions,
): KnowledgeSection {
  const full = chunk.parentContent;
  const totalChars = full.length;
  const offset = Math.max(0, Math.floor(options?.offset ?? 0));
  const limit =
    options?.limit !== undefined && options.limit > 0
      ? Math.floor(options.limit)
      : totalChars;
  const slice = full.slice(offset, offset + limit);
  const nextOffset = offset + slice.length;
  const hasMore = nextOffset < totalChars;

  return {
    docRef: chunk.docRef,
    entityRef: chunk.entityRef,
    title: chunk.title,
    sectionId: chunk.sectionId,
    headingPath: chunk.headingPath,
    content: slice,
    totalChars,
    offset,
    hasMore,
    ...(hasMore ? { nextOffset } : {}),
  };
}
