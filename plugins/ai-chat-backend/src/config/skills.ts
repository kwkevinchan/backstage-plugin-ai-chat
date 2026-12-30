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

import type { Config } from '@backstage/config';
import { InputError } from '@backstage/errors';
import { positiveInt } from './readers';

const DEFAULT_CATALOG_SKILLS_CACHE_TTL_SECONDS = 300;
const MAX_CATALOG_SKILLS_CACHE_TTL_SECONDS = 86400;

/** Settings for loading `AiResource` (`spec.type: skill`) entities from the Catalog. */
interface CatalogSkillsConfig {
  enabled: boolean;
  agents?: string[];
  lifecycle?: string[];
  allowedUrls?: string[];
  cacheTtlSeconds: number;
}

/** Skill sources: local directories and optional dynamic Catalog loader (X-04, D-22). */
export type SkillsSettings = {
  directories: string[];
  catalog: CatalogSkillsConfig;
};

/**
 * Reads `aiChat.skills.directories` and `aiChat.skills.catalog`, applying
 * defaults. Rejects invalid types or blank entries so a typo stops the backend
 * at startup.
 */
export function readSkillsConfig(config: Config): SkillsSettings {
  const directories = config.getOptionalStringArray('skills.directories') ?? [];
  for (const dir of directories) {
    if (dir.trim().length === 0) {
      throw new InputError(
        'aiChat.skills.directories must contain non-empty paths',
      );
    }
  }
  const enabled = config.getOptionalBoolean('skills.catalog.enabled') ?? false;
  const agents = readNonEmptyFilterList(config, 'skills.catalog.agents');
  const lifecycle = readNonEmptyFilterList(config, 'skills.catalog.lifecycle');
  const allowedUrls = readNonEmptyFilterList(
    config,
    'skills.catalog.allowedUrls',
  );
  for (const entry of allowedUrls ?? []) {
    if (!isUrlPrefix(entry)) {
      throw new InputError(
        'aiChat.skills.catalog.allowedUrls must contain http or https URLs without a query, a fragment or user information',
      );
    }
  }
  const cacheTtlSeconds = positiveInt(
    config,
    'skills.catalog.cacheTtlSeconds',
    DEFAULT_CATALOG_SKILLS_CACHE_TTL_SECONDS,
    0,
    MAX_CATALOG_SKILLS_CACHE_TTL_SECONDS,
  );
  return {
    directories,
    catalog: {
      enabled,
      ...(agents !== undefined && { agents }),
      ...(lifecycle !== undefined && { lifecycle }),
      ...(allowedUrls !== undefined && { allowedUrls }),
      cacheTtlSeconds,
    },
  };
}

function isUrlPrefix(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function readNonEmptyFilterList(
  config: Config,
  key: string,
): string[] | undefined {
  const values = config.getOptionalStringArray(key);
  if (values === undefined) return undefined;
  const normalized: string[] = [];
  for (const entry of values) {
    const trimmed = entry.trim();
    if (trimmed.length === 0) {
      throw new InputError(`aiChat.${key} must contain non-empty strings`);
    }
    normalized.push(trimmed);
  }
  return normalized;
}
