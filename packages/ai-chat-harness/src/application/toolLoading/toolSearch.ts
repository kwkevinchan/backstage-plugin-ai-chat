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

import type { ToolDescriptor } from '../../domain';
import { isRecord } from '../../domain/item';
import { compareStrings } from '../../domain/modelInput/tools';
import { shortNameOfToolId, sourceOfToolId } from './toolText';

const BM25_K1 = 1.2;
const BM25_B = 0.5;
const MAX_DESC_CHARS = 600;
const MAX_SCHEMA_PROPS = 24;
const MAX_PROP_DESC_CHARS = 120;

const FIELD_WEIGHTS = {
  id: 4.0,
  title: 3.0,
  description: 2.0,
  paramNames: 1.4,
  paramDescriptions: 0.8,
} as const;

type FieldName = keyof typeof FIELD_WEIGHTS;
const FIELD_NAMES: readonly FieldName[] = [
  'id',
  'title',
  'description',
  'paramNames',
  'paramDescriptions',
];

const CJK_RUN_RE = /[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]+/g;
const ASCII_WORD_RE = /[A-Za-z0-9]+/g;

/**
 * Splits a string into normalized search tokens supporting:
 * - English identifier splitting (`camelCase`, `PascalCase`, `snake_case`,
 *   `kebab-case`, `:`, `.`, `/`)
 * - CJK unigrams and bigrams so Chinese/Japanese queries match both single
 *   characters and multi-character phrases
 */
export function tokenizeForToolSearch(text: string): string[] {
  if (!text) return [];
  const tokens: string[] = [];

  // Split camelCase / PascalCase boundaries before extracting ASCII words.
  const expanded = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');

  const asciiMatches = expanded.match(ASCII_WORD_RE);
  if (asciiMatches) {
    for (const word of asciiMatches) {
      tokens.push(word.toLowerCase());
    }
  }

  const cjkRuns = text.match(CJK_RUN_RE);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      for (let i = 0; i < run.length; i += 1) {
        tokens.push(run[i]);
        if (i + 1 < run.length) {
          tokens.push(run.slice(i, i + 2));
        }
      }
    }
  }

  return tokens;
}

type IndexedTool = {
  tool: ToolDescriptor;
  idLower: string;
  shortLower: string;
  fields: Record<FieldName, Map<string, number>>;
  lengths: Record<FieldName, number>;
};

function countTokens(tokens: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const token of tokens) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return counts;
}

function extractSchemaParams(tool: ToolDescriptor): {
  names: string;
  descriptions: string;
} {
  const schema = tool.inputSchema;
  if (!isRecord(schema) || !isRecord(schema.properties)) {
    return { names: '', descriptions: '' };
  }
  const names: string[] = [];
  const descriptions: string[] = [];
  const entries = Object.entries(schema.properties).slice(0, MAX_SCHEMA_PROPS);
  for (const [propName, propDef] of entries) {
    names.push(propName);
    if (isRecord(propDef) && typeof propDef.description === 'string') {
      descriptions.push(propDef.description.slice(0, MAX_PROP_DESC_CHARS));
    }
  }
  return {
    names: names.join(' '),
    descriptions: descriptions.join(' '),
  };
}

function indexTool(tool: ToolDescriptor): IndexedTool {
  const source = sourceOfToolId(tool.id);
  const shortName = shortNameOfToolId(tool.id);
  const idTokens = tokenizeForToolSearch(
    source !== tool.id ? `${tool.id} ${source} ${shortName}` : tool.id,
  );
  const titleTokens = tokenizeForToolSearch(tool.title ?? '');
  const descParts = [tool.summary, tool.description].filter(
    (part): part is string =>
      typeof part === 'string' && part.trim().length > 0,
  );
  const uniqueDesc =
    descParts.length === 2 && descParts[0] === descParts[1]
      ? descParts[0]
      : descParts.join(' ');
  const descTokens = tokenizeForToolSearch(uniqueDesc.slice(0, MAX_DESC_CHARS));
  const { names, descriptions } = extractSchemaParams(tool);
  const paramNameTokens = tokenizeForToolSearch(names);
  const paramDescTokens = tokenizeForToolSearch(descriptions);

  return {
    tool,
    idLower: tool.id.toLowerCase(),
    shortLower: shortName.toLowerCase(),
    fields: {
      id: countTokens(idTokens),
      title: countTokens(titleTokens),
      description: countTokens(descTokens),
      paramNames: countTokens(paramNameTokens),
      paramDescriptions: countTokens(paramDescTokens),
    },
    lengths: {
      id: idTokens.length,
      title: titleTokens.length,
      description: descTokens.length,
      paramNames: paramNameTokens.length,
      paramDescriptions: paramDescTokens.length,
    },
  };
}

/**
 * Searches `tools` using in-memory fielded BM25 over `id`, `title`,
 * `summary`/`description`, and top-level `inputSchema.properties` parameter
 * names and descriptions.
 *
 * Returns up to `limit` matching tools ranked by descending score, with
 * deterministic `compareStrings(a.id, b.id)` tie-breaking.
 */
export function searchTools(
  query: string,
  tools: readonly ToolDescriptor[],
  limit: number,
): ToolDescriptor[] {
  const trimmed = query.trim();
  if (!trimmed || tools.length === 0 || limit <= 0) {
    return [];
  }
  const queryTerms = [...new Set(tokenizeForToolSearch(trimmed))];
  if (queryTerms.length === 0) {
    return [];
  }

  const docs = tools.map(indexTool);
  const docCount = docs.length;

  // Average length per field across all candidate tools.
  const avgLength: Record<FieldName, number> = {
    id: 0,
    title: 0,
    description: 0,
    paramNames: 0,
    paramDescriptions: 0,
  };
  for (const field of FIELD_NAMES) {
    let total = 0;
    for (const doc of docs) {
      total += doc.lengths[field];
    }
    avgLength[field] = Math.max(1, total / docCount);
  }

  // Document frequency across any field for each unique query term.
  const idfByTerm = new Map<string, number>();
  for (const term of queryTerms) {
    let df = 0;
    for (const doc of docs) {
      if (FIELD_NAMES.some(field => (doc.fields[field].get(term) ?? 0) > 0)) {
        df += 1;
      }
    }
    if (df > 0) {
      idfByTerm.set(term, Math.log(1 + (docCount - df + 0.5) / (df + 0.5)));
    }
  }

  const queryLower = trimmed.toLowerCase();
  const scored: Array<{ tool: ToolDescriptor; score: number }> = [];

  for (const doc of docs) {
    let score = 0;
    for (const [term, idf] of idfByTerm.entries()) {
      for (const field of FIELD_NAMES) {
        const tf = doc.fields[field].get(term) ?? 0;
        if (tf === 0) continue;
        const dl = doc.lengths[field];
        const normTf =
          (tf * (BM25_K1 + 1)) /
          (tf + BM25_K1 * (1 - BM25_B + BM25_B * (dl / avgLength[field])));
        score += idf * FIELD_WEIGHTS[field] * normTf;
      }
    }

    if (doc.idLower === queryLower || doc.shortLower === queryLower) {
      score += 10;
    }

    if (score > 0) {
      scored.push({ tool: doc.tool, score });
    }
  }

  scored.sort((a, b) => {
    if (a.score !== b.score) return b.score - a.score;
    return compareStrings(a.tool.id, b.tool.id);
  });

  return scored.slice(0, limit).map(entry => entry.tool);
}
