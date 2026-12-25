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
  BackstageCredentials,
  LoggerService,
  UrlReaderService,
} from '@backstage/backend-plugin-api';
import type { CatalogService } from '@backstage/plugin-catalog-node';
import type {
  Skill,
  SkillProvider,
  StepContext,
} from '@kwkevinchan/ai-chat-harness';
import type { Principal } from '../../domain';
import { assertExtensionId } from '../backstage/agentShape';
import {
  MAX_SKILL_DESCRIPTION_CHARS,
  MAX_SKILL_TOOL_PATTERN_CHARS,
  MAX_SKILL_TOOL_PATTERNS,
} from '../backstage/skillShape';
import { MAX_SKILL_FILE_BYTES, parseSkillMarkdown } from './skillMarkdown';

/** Provider id for the built-in Backstage Catalog `AiResource` skill loader. */
export const CATALOG_SKILL_PROVIDER_ID = 'catalog';

/**
 * Optional entity annotation overriding the relative file path (or absolute
 * HTTP/HTTPS URL) of the skill instructions file. Defaults to `SKILL.md`.
 */
export const SKILL_PATH_ANNOTATION = 'ai-chat.backstage.io/skill-path';

const DEFAULT_SKILL_FILENAME = 'SKILL.md';
const SOURCE_LOCATION_ANNOTATION = 'backstage.io/source-location';
const ORIGIN_LOCATION_ANNOTATION = 'backstage.io/managed-by-origin-location';
const MANAGED_BY_LOCATION_ANNOTATION = 'backstage.io/managed-by-location';
const MAX_CACHE_ENTRIES = 256;

type CatalogEntity = Awaited<
  ReturnType<CatalogService['getEntities']>
>['items'][number];

type CacheEntry = {
  content: string;
  expiresAt: number;
};

export interface CatalogSkillProviderOptions {
  catalog: Pick<CatalogService, 'getEntities'>;
  urlReader: Pick<UrlReaderService, 'readUrl'>;
  logger: LoggerService;
  agents?: readonly string[];
  lifecycle?: readonly string[];
  cacheTtlSeconds: number;
  now?: () => number;
}

/**
 * Creates a dynamic {@link SkillProvider} that queries the Backstage Catalog
 * for `kind: AiResource` (`spec.type: skill`) entities using the signed-in
 * user's credentials and lazily fetches `SKILL.md` through `UrlReader`.
 */
export function createCatalogSkillProvider(
  options: CatalogSkillProviderOptions,
): SkillProvider {
  const {
    catalog,
    urlReader,
    logger,
    agents,
    lifecycle,
    cacheTtlSeconds,
    now = () => Date.now(),
  } = options;
  const allowedAgents =
    agents && agents.length > 0 ? new Set(agents) : undefined;
  const allowedLifecycles =
    lifecycle && lifecycle.length > 0 ? new Set(lifecycle) : undefined;
  const cache = new Map<string, CacheEntry>();

  const readCached = (url: string): string | undefined => {
    if (cacheTtlSeconds <= 0) return undefined;
    const entry = cache.get(url);
    if (!entry) return undefined;
    if (entry.expiresAt <= now()) {
      cache.delete(url);
      return undefined;
    }
    return entry.content;
  };

  const writeCache = (url: string, content: string): void => {
    if (cacheTtlSeconds <= 0) return;
    if (cache.has(url)) {
      cache.delete(url);
    } else if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(url, {
      content,
      expiresAt: now() + cacheTtlSeconds * 1000,
    });
  };

  return {
    id: CATALOG_SKILL_PROVIDER_ID,
    async provide(ctx: StepContext): Promise<Skill[]> {
      const credentials = credentialsOf(ctx.principal);
      if (!credentials) return [];

      let items: CatalogEntity[];
      try {
        const response = await catalog.getEntities(
          {
            filter: {
              kind: 'AiResource',
              'spec.type': 'skill',
            },
          },
          { credentials },
        );
        items = response.items;
      } catch (error) {
        if (ctx.signal.aborted) throw error;
        logger.warn('Failed to query catalog for AiResource skills', {
          runId: ctx.runId,
          errorName: errorNameOf(error),
        });
        return [];
      }

      const sorted = [...items].sort((a, b) =>
        entityRefOf(a).localeCompare(entityRefOf(b)),
      );
      const seenIds = new Set<string>();
      const skills: Skill[] = [];

      for (const entity of sorted) {
        if (!matchesFilters(entity, allowedAgents, allowedLifecycles)) {
          continue;
        }
        const entityRef = entityRefOf(entity);
        const id = entity.metadata.name;
        if (!isValidSkillId(id)) {
          logger.warn('Skipping catalog AiResource skill with invalid id', {
            entityRef,
          });
          continue;
        }
        if (seenIds.has(id)) {
          logger.warn('Skipping duplicate catalog AiResource skill id', {
            skillId: id,
            entityRef,
          });
          continue;
        }
        const skillUrl = resolveSkillUrl(entity);
        if (!skillUrl) {
          logger.warn(
            'Skipping catalog AiResource skill without a valid skill URL',
            {
              skillId: id,
              entityRef,
            },
          );
          continue;
        }
        const description = descriptionOf(entity);
        const tools = toolsOf(entity, entityRef, logger);
        seenIds.add(id);
        skills.push({
          id,
          description,
          ...(tools ? { tools } : {}),
          async load(loadCtx: StepContext): Promise<string> {
            const cached = readCached(skillUrl);
            if (cached !== undefined) return cached;
            try {
              const response = await urlReader.readUrl(skillUrl, {
                signal: loadCtx.signal,
              });
              const buffer = await response.buffer();
              if (buffer.byteLength > MAX_SKILL_FILE_BYTES) {
                throw new Error(
                  `Catalog skill ${id} exceeds maximum size of ${MAX_SKILL_FILE_BYTES} bytes`,
                );
              }
              const body = extractCatalogSkillBody(
                buffer.toString('utf8'),
                entityRef,
              );
              writeCache(skillUrl, body);
              return body;
            } catch (error) {
              if (loadCtx.signal.aborted) throw error;
              logger.warn('Failed to load catalog skill', {
                skillId: id,
                entityRef,
                errorName: errorNameOf(error),
              });
              throw new Error(`Could not load skill ${id}.`);
            }
          },
        });
      }

      return skills;
    },
  };
}

function credentialsOf(principal: unknown): BackstageCredentials | undefined {
  if (typeof principal !== 'object' || principal === null) return undefined;
  const candidate = (principal as Partial<Principal>).credentials;
  return candidate !== undefined
    ? (candidate as BackstageCredentials)
    : undefined;
}

function entityRefOf(entity: CatalogEntity): string {
  const kind = entity.kind.toLowerCase();
  const namespace = (entity.metadata.namespace ?? 'default').toLowerCase();
  const name = entity.metadata.name.toLowerCase();
  return `${kind}:${namespace}/${name}`;
}

function isValidSkillId(id: string): boolean {
  try {
    assertExtensionId(id, `skill ${id}`);
    return true;
  } catch {
    return false;
  }
}

function descriptionOf(entity: CatalogEntity): string {
  const raw =
    nonEmptyString(entity.metadata.description) ??
    nonEmptyString(entity.metadata.title) ??
    entity.metadata.name;
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (normalized.length <= MAX_SKILL_DESCRIPTION_CHARS) return normalized;
  return normalized.slice(0, MAX_SKILL_DESCRIPTION_CHARS).trimEnd();
}

function toolsOf(
  entity: CatalogEntity,
  entityRef: string,
  logger: LoggerService,
): readonly string[] | undefined {
  const spec = (entity.spec ?? {}) as Record<string, unknown>;
  const rawTools = spec.tools;
  if (rawTools === undefined) return undefined;
  if (!Array.isArray(rawTools)) {
    logger.warn('Ignoring invalid spec.tools on catalog AiResource skill', {
      entityRef,
    });
    return undefined;
  }
  const out: string[] = [];
  let skippedInvalid = 0;
  let truncated = false;
  for (const entry of rawTools) {
    if (typeof entry !== 'string') {
      skippedInvalid += 1;
      continue;
    }
    const trimmed = entry.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_SKILL_TOOL_PATTERN_CHARS) {
      skippedInvalid += 1;
      continue;
    }
    if (out.length >= MAX_SKILL_TOOL_PATTERNS) {
      truncated = true;
      break;
    }
    out.push(trimmed);
  }
  if (skippedInvalid > 0 || truncated) {
    logger.warn(
      'Skipped invalid or excess spec.tools entries on catalog AiResource skill',
      {
        entityRef,
        skippedInvalid,
        truncated,
      },
    );
  }
  return out.length > 0 ? out : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function matchesFilters(
  entity: CatalogEntity,
  allowedAgents: ReadonlySet<string> | undefined,
  allowedLifecycles: ReadonlySet<string> | undefined,
): boolean {
  const spec = (entity.spec ?? {}) as Record<string, unknown>;
  if (allowedAgents) {
    const rawAgents = spec.agents;
    if (!Array.isArray(rawAgents)) return false;
    const matched = rawAgents.some(
      entry => typeof entry === 'string' && allowedAgents.has(entry.trim()),
    );
    if (!matched) return false;
  }
  if (allowedLifecycles) {
    if (
      typeof spec.lifecycle !== 'string' ||
      !allowedLifecycles.has(spec.lifecycle.trim())
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Resolves the HTTP/HTTPS URL of a catalog `AiResource` skill's `SKILL.md`
 * (or custom `ai-chat.backstage.io/skill-path`) from its Backstage location
 * annotations. Non-HTTP(S) schemes and path traversal segments are rejected.
 */
export function resolveSkillUrl(entity: CatalogEntity): string | undefined {
  const annotations = entity.metadata.annotations ?? {};
  const customPath = nonEmptyString(annotations[SKILL_PATH_ANNOTATION]);
  if (customPath !== undefined && /^https?:\/\//i.test(customPath)) {
    return parseHttpUrl(customPath);
  }
  const relativePath = customPath ?? DEFAULT_SKILL_FILENAME;
  if (!isSafeRelativePath(relativePath)) {
    return undefined;
  }

  const sourceLocation = extractUrlLocation(
    annotations[SOURCE_LOCATION_ANNOTATION],
  );
  if (sourceLocation) {
    const base = ensureTrailingSlash(sourceLocation);
    return joinHttpUrl(relativePath, base);
  }

  for (const key of [
    ORIGIN_LOCATION_ANNOTATION,
    MANAGED_BY_LOCATION_ANNOTATION,
  ]) {
    const locationUrl = extractUrlLocation(annotations[key]);
    if (locationUrl) {
      return joinHttpUrl(relativePath, locationUrl);
    }
  }

  return undefined;
}

function extractUrlLocation(annotation: unknown): string | undefined {
  if (typeof annotation !== 'string') return undefined;
  const trimmed = annotation.trim();
  if (!trimmed.startsWith('url:')) return undefined;
  return parseHttpUrl(trimmed.slice('url:'.length).trim());
}

function parseHttpUrl(raw: string): string | undefined {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function ensureTrailingSlash(url: string): string {
  const parsed = new URL(url);
  if (!parsed.pathname.endsWith('/')) {
    parsed.pathname = `${parsed.pathname}/`;
  }
  return parsed.toString();
}

function joinHttpUrl(
  relativePath: string,
  baseUrl: string,
): string | undefined {
  try {
    const resolved = new URL(relativePath, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return undefined;
    }
    return resolved.toString();
  } catch {
    return undefined;
  }
}

function isSafeRelativePath(path: string): boolean {
  if (
    path.length === 0 ||
    path.startsWith('/') ||
    path.includes('\\') ||
    /\p{Cc}/u.test(path)
  ) {
    return false;
  }
  const segments = path.split('/');
  return !segments.some(segment => segment === '..' || segment.length === 0);
}

/**
 * Extracts the Markdown instruction body from a `SKILL.md` file fetched from
 * a catalog entity's repository. Supports both standard frontmatter `SKILL.md`
 * files and plain Markdown files whose metadata lives in the catalog entity.
 */
function extractCatalogSkillBody(raw: string, sourceLabel: string): string {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  if (lines[0] === '---') {
    try {
      return parseSkillMarkdown(raw, sourceLabel).body;
    } catch {
      const closingIndex = lines.indexOf('---', 1);
      if (closingIndex > 0) {
        const body = lines
          .slice(closingIndex + 1)
          .join('\n')
          .trim();
        if (body.length > 0) return body;
      }
      throw new Error(`${sourceLabel}: SKILL.md body must not be empty`);
    }
  }
  const body = normalized.trim();
  if (body.length === 0) {
    throw new Error(`${sourceLabel}: SKILL.md body must not be empty`);
  }
  return body;
}

function errorNameOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}
