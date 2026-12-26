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

import { createHash } from 'node:crypto';
import type { KnowledgeChunk, KnowledgeSourceType } from './knowledge';

/**
 * Default target token budget for each indexed search chunk.
 *
 * @public
 */
export const DEFAULT_CHUNK_TOKEN_LIMIT = 256;

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g;

/**
 * Estimates token count using a CJK-aware heuristic: each CJK character
 * counts as 1 token and remaining characters count as ~1 token per 4 chars.
 *
 * @public
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const cjkMatches = text.match(CJK_CHAR_RE);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjkLength = Math.max(0, text.length - cjkCount);
  return cjkCount + Math.ceil(nonCjkLength / 4);
}

/**
 * Computes a deterministic SHA-256 hex digest for incremental sync.
 *
 * @public
 */
export function hashContent(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function slugifyHeading(text: string): string {
  const slug = text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return slug || 'section';
}

/**
 * Returns `baseId`, or `baseId-2`, `baseId-3`, ... when the document already
 * used it, and counts the use in `usedIds`.
 */
function nextSectionId(usedIds: Map<string, number>, baseId: string): string {
  const seen = usedIds.get(baseId) ?? 0;
  usedIds.set(baseId, seen + 1);
  return seen === 0 ? baseId : `${baseId}-${seen + 1}`;
}

interface ParsedSection {
  sectionId: string;
  sectionOrder: number;
  sectionLevel: number;
  headingPath: string;
  body: string;
}

function splitMarkdownSections(
  title: string,
  markdown: string,
): ParsedSection[] {
  const lines = markdown.split(/\r?\n/);
  const stack: Array<{ level: number; heading: string }> = [];
  const sections: ParsedSection[] = [];
  const usedIds = new Map<string, number>();

  let currentHeadingPath = title;
  let currentLevel = 1;
  let currentLines: string[] = [];
  let inFence = false;
  let fenceChar = '';

  const flush = () => {
    const body = currentLines.join('\n').trim();
    if (!body && sections.length > 0) return;
    if (!body && currentHeadingPath === title) return;

    sections.push({
      sectionId: nextSectionId(usedIds, slugifyHeading(currentHeadingPath)),
      sectionOrder: sections.length,
      sectionLevel: currentLevel,
      headingPath: currentHeadingPath,
      body,
    });
  };

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(```|~~~)/);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceChar = fenceMatch[1];
      } else if (fenceMatch[1] === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      currentLines.push(line);
      continue;
    }

    if (!inFence) {
      const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
      if (headingMatch) {
        flush();
        const level = headingMatch[1].length;
        const heading = headingMatch[2].trim();

        while (stack.length > 0 && stack[stack.length - 1].level >= level) {
          stack.pop();
        }
        stack.push({ level, heading });

        currentLevel = level;
        currentHeadingPath = stack.map(s => s.heading).join(' > ');
        currentLines = [line];
        continue;
      }
    }

    currentLines.push(line);
  }

  flush();

  if (sections.length === 0 && markdown.trim().length > 0) {
    sections.push({
      sectionId: 'root',
      sectionOrder: 0,
      sectionLevel: 1,
      headingPath: title,
      body: markdown.trim(),
    });
  }

  return sections;
}

function splitBodyIntoChunks(
  headingPath: string,
  body: string,
  chunkTokenLimit: number,
): string[] {
  const prefix = `${headingPath}\n\n`;
  const prefixTokens = estimateTokens(prefix);
  const availableTokens = Math.max(32, chunkTokenLimit - prefixTokens);

  const paragraphs = body
    .split(/\n{2,}/)
    .map(p => p.trim())
    .filter(Boolean);

  if (paragraphs.length === 0) {
    return [headingPath];
  }

  const chunks: string[] = [];
  let buffer: string[] = [];
  let bufferTokens = 0;

  const flushBuffer = () => {
    if (buffer.length === 0) return;
    chunks.push(`${prefix}${buffer.join('\n\n')}`);
    buffer = [];
    bufferTokens = 0;
  };

  for (const para of paragraphs) {
    const paraTokens = estimateTokens(para);
    if (paraTokens <= availableTokens) {
      if (bufferTokens + paraTokens > availableTokens && buffer.length > 0) {
        flushBuffer();
      }
      buffer.push(para);
      bufferTokens += paraTokens;
      continue;
    }

    // Paragraph exceeds availableTokens: flush existing buffer and split by
    // lines/sentences or character slices so every chunk respects the budget.
    flushBuffer();
    const maxChars = Math.max(80, availableTokens * 2);
    let cursor = 0;
    while (cursor < para.length) {
      let end = Math.min(para.length, cursor + maxChars);
      if (end < para.length) {
        const spaceIdx = para.lastIndexOf(' ', end);
        if (spaceIdx > cursor + Math.floor(maxChars / 2)) {
          end = spaceIdx;
        }
      }
      const slice = para.slice(cursor, end).trim();
      if (slice) {
        chunks.push(`${prefix}${slice}`);
      }
      cursor = end;
    }
  }

  flushBuffer();
  return chunks.length > 0 ? chunks : [headingPath];
}

/**
 * Input for {@link chunkMarkdownDocument}.
 *
 * @public
 */
export interface ChunkMarkdownInput {
  docRef: string;
  entityRef: string;
  sourceType: KnowledgeSourceType;
  title: string;
  markdown: string;
  contentHash?: string;
  chunkTokenLimit?: number;
}

/**
 * Splits a Markdown document along its heading tree, prepending the heading
 * path to each ~256-token small chunk while retaining the full parent section
 * text for retrieval.
 *
 * @public
 */
export function chunkMarkdownDocument(
  input: ChunkMarkdownInput,
): KnowledgeChunk[] {
  const chunkTokenLimit = input.chunkTokenLimit ?? DEFAULT_CHUNK_TOKEN_LIMIT;
  const contentHash = input.contentHash ?? hashContent(input.markdown);
  const sections = splitMarkdownSections(input.title, input.markdown);

  const chunks: KnowledgeChunk[] = [];
  for (const section of sections) {
    const smallChunks = splitBodyIntoChunks(
      section.headingPath,
      section.body,
      chunkTokenLimit,
    );
    for (let i = 0; i < smallChunks.length; i++) {
      chunks.push({
        id: `${input.docRef}#${section.sectionId}#${i}`,
        docRef: input.docRef,
        entityRef: input.entityRef,
        sourceType: input.sourceType,
        title: input.title,
        sectionId: section.sectionId,
        sectionOrder: section.sectionOrder,
        sectionLevel: section.sectionLevel,
        headingPath: section.headingPath,
        content: smallChunks[i],
        parentContent: section.body,
        contentHash,
      });
    }
  }
  return chunks;
}

/**
 * Shape of an entry in MkDocs TechDocs `search/search_index.json`.
 *
 * @public
 */
export interface TechDocsSearchIndexEntry {
  location: string;
  title: string;
  text: string;
}

/**
 * Input for {@link chunkTechDocsSearchIndex}.
 *
 * @public
 */
export interface ChunkTechDocsInput {
  entityRef: string;
  title: string;
  entries: readonly TechDocsSearchIndexEntry[];
  chunkTokenLimit?: number;
}

/**
 * Groups MkDocs `search/search_index.json` entries by page (`location` before
 * `#`) and produces {@link KnowledgeChunk}s with heading paths and full parent
 * section bodies.
 *
 * @public
 */
export function chunkTechDocsSearchIndex(
  input: ChunkTechDocsInput,
): KnowledgeChunk[] {
  const chunkTokenLimit = input.chunkTokenLimit ?? DEFAULT_CHUNK_TOKEN_LIMIT;
  const byPage = new Map<string, TechDocsSearchIndexEntry[]>();

  for (const entry of input.entries) {
    const [pagePath] = entry.location.split('#');
    const normalizedPage = pagePath.replace(/^\/+|\/+$/g, '') || 'index';
    const list = byPage.get(normalizedPage);
    if (list) {
      list.push(entry);
    } else {
      byPage.set(normalizedPage, [entry]);
    }
  }

  const allChunks: KnowledgeChunk[] = [];

  for (const [pagePath, pageEntries] of byPage.entries()) {
    const docRef = `techdocs:${input.entityRef}/${pagePath}`;
    const pageTitle = pageEntries[0]?.title || input.title;
    const rawPageText = pageEntries
      .map(e => `${e.location}\n${e.title}\n${e.text}`)
      .join('\n\n');
    const contentHash = hashContent(rawPageText);
    const usedIds = new Map<string, number>();

    for (let idx = 0; idx < pageEntries.length; idx++) {
      const entry = pageEntries[idx];
      const text = entry.text.trim();
      if (!text && pageEntries.length > 1) continue;

      const isRoot = !entry.location.includes('#');
      const headingPath = isRoot ? pageTitle : `${pageTitle} > ${entry.title}`;
      const sectionId = nextSectionId(
        usedIds,
        slugifyHeading(entry.title || pagePath),
      );
      const parentContent = text || entry.title;
      const smallChunks = splitBodyIntoChunks(
        headingPath,
        parentContent,
        chunkTokenLimit,
      );

      for (let i = 0; i < smallChunks.length; i++) {
        allChunks.push({
          id: `${docRef}#${sectionId}#${i}`,
          docRef,
          entityRef: input.entityRef,
          sourceType: 'techdocs',
          title: pageTitle,
          sectionId,
          sectionOrder: idx,
          sectionLevel: isRoot ? 1 : 2,
          headingPath,
          content: smallChunks[i],
          parentContent,
          contentHash,
        });
      }
    }
  }

  return allChunks;
}
