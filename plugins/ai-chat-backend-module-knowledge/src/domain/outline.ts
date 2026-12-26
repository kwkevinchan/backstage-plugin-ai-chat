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
  KnowledgeOutline,
  KnowledgeOutlineSection,
} from './knowledge';

/**
 * Builds the outline of a document from its chunks, in section order.
 * `chunks` must not be empty.
 */
export function buildOutline(
  docRef: string,
  chunks: readonly Omit<
    KnowledgeChunk,
    'id' | 'content' | 'parentContent' | 'contentHash'
  >[],
): KnowledgeOutline {
  const bySection = new Map<
    string,
    KnowledgeOutlineSection & { order: number }
  >();
  for (const chunk of chunks) {
    if (bySection.has(chunk.sectionId)) continue;
    const parts = chunk.headingPath.split(' > ');
    bySection.set(chunk.sectionId, {
      sectionId: chunk.sectionId,
      headingPath: chunk.headingPath,
      heading: parts[parts.length - 1] || chunk.title,
      level: chunk.sectionLevel,
      order: chunk.sectionOrder,
    });
  }

  const sections = Array.from(bySection.values())
    .sort((a, b) => a.order - b.order)
    .map(({ order: _order, ...rest }) => rest);

  return {
    docRef,
    entityRef: chunks[0].entityRef,
    sourceType: chunks[0].sourceType,
    title: chunks[0].title,
    sections,
  };
}
