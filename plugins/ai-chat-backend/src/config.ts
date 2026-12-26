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

import { Config } from '@backstage/config';
import {
  readOptionalFilterPredicateFromConfig,
  type FilterPredicate,
} from '@backstage/filter-predicates';
import { readAsyncTasks, type AsyncTasksConfig } from './asyncTasksConfig';
import {
  readDelegationConfig,
  type DelegationConfig,
} from './delegationConfig';
import {
  readTokenExchange,
  type TokenExchangeConfig,
} from './tokenExchangeConfig';
import {
  readPageContextSettings,
  type PageContextSettings,
} from './pageContextConfig';
import {
  readModelToolLoadingOverride,
  readToolLoadingSettings,
  type ToolLoadingOverride,
  type ToolLoadingSettings,
} from './toolLoadingConfig';
import { readReasoningEffort } from './reasoningEffortConfig';
import { InputError } from '@backstage/errors';
import {
  DEFAULT_PAGE_SNAPSHOT_MAX_CHARS,
  MAX_MESSAGE_LENGTH,
  MAX_PAGE_SNAPSHOT_LENGTH,
  MAX_REFERENCES_PER_MESSAGE,
  type ChatQuickPrompt,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  DESCRIBE_PORTAL_TOOL_ID,
  LOAD_SKILL_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
  UPDATE_PLAN_TOOL_ID,
  type PromptOverrides,
  type ReasoningEffort,
} from '@kwkevinchan/ai-chat-harness';
import {
  DEFAULT_MODEL_PROVIDER,
  readProviderAuthConfig,
  type ProviderAuthConfig,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { DEFAULT_EMBEDDING_PROVIDER } from './adapters/model/builtInEmbeddingProviders';
import {
  DEFAULT_MODEL_ID,
  DEFAULT_NOTIFICATION_LINK_PATH,
  TITLE_TIMEOUT_MS,
} from './application';
import {
  DEFAULT_IMAGE_LIMITS,
  DEFAULT_INSERT_MAX_PER_RUN,
  DEFAULT_LIVE_SHARE_LIMITS,
  DEFAULT_QUEUE_MAX_MESSAGES,
  DEFAULT_RETENTION_DAYS,
  type ImageLimits,
  type PageSnapshotSettings,
  type ToolOutputRule,
} from './domain';

/** One model server (X-09): `aiChat.llm`, or an entry of `aiChat.models`. */
export interface ModelSettings {
  /** Named factory; `openai-compatible` is built in. */
  provider: string;
  /** Required when `provider` is `openai-compatible`; optional for other providers. */
  baseUrl?: string;
  apiKey?: string;
  /** Optional OAuth 2.0 `client_credentials` auth (mutually exclusive with `apiKey`). */
  auth?: ProviderAuthConfig;
  model: string;
  timeoutMs: number;
  /**
   * Extra attempts after a failed request that produced no output yet.
   * `0` sends the request once.
   */
  maxRetries: number;
  /** The model reads images (IN-05). */
  images: boolean;
  /** The model may ask for more than one tool in one answer. */
  parallelToolCalls: boolean;
  /** Model calls per minute, over all backends (P-06). No limit when absent. */
  requestsPerMinute?: number;
  /** Ask the server for the tokens of each streamed answer (O-01). */
  reportUsage: boolean;
  /** Optional display name shown in the model selector. */
  title?: string;
  /** Whether the model supports configurable reasoning effort (`low`, `medium`, `high`). */
  reasoning: boolean;
  /** Optional context window size in tokens. */
  contextWindow?: number;
  /** Optional progressive tool loading overrides for this model. */
  toolLoading?: ToolLoadingOverride;
}

/** One embedding server: `aiChat.embedding`, or an entry of `aiChat.embeddings`. */
export interface EmbeddingSettings {
  /** Named factory; `openai-compatible`, `openai`, `azure`, `google` are built in. */
  provider: string;
  /** Required when `provider` is `openai-compatible` or `azure`. */
  baseUrl?: string;
  apiKey?: string;
  /** Optional OAuth 2.0 `client_credentials` auth (mutually exclusive with `apiKey`). */
  auth?: ProviderAuthConfig;
  model: string;
  dimensions: number;
  sendDimensions: boolean;
  timeoutMs: number;
  batchSize: number;
}

export interface AiChatConfig {
  /** The model `default`. */
  llm: ModelSettings;
  /** The models of `aiChat.models`, by id; `default` is not among them. */
  models: ReadonlyMap<string, ModelSettings>;
  /** Optional default embedding model (`aiChat.embedding`, id `default`). */
  embedding?: EmbeddingSettings;
  /** Optional named embedding models (`aiChat.embeddings.<id>`). */
  embeddings: ReadonlyMap<string, EmbeddingSettings>;
  maxSteps: number;
  /** Most tool calls the model requests in one run. */
  maxToolCallsPerRun: number;
  /** Most tool calls the model requests in one step (P-05). */
  maxToolCallsPerStep: number;
  /** Read-only calls of one step that run at the same time (P-01). */
  readConcurrency: number;
  /** Seconds one tool call may take (P-02). */
  toolTimeoutSeconds: number;
  /** Runs one user may have going on at the same time (P-05). */
  runsPerUser: number;
  /** Runs this backend runs at the same time; 0 runs none (only the API). */
  concurrentRunsLimit: number;
  /** Seconds of working time of one run, without the wait for approvals. */
  runTimeoutSeconds: number;
  /** Seconds a run may wait in `waiting_approval` before expiring. */
  approvalTimeoutSeconds: number;
  /** How much the model gets of a long session (H-09). */
  context: { tokenBudget: number; keepRecentSteps: number };
  /** What the user may add while a run goes on (IN-10, IN-13). */
  input: {
    /** Most messages inserted into one run. */
    insertMaxPerRun: number;
    /** Most messages in the queue of one session. */
    queueMaxMessages: number;
    /** The limits on the images of a message (IN-01, IN-04, IN-06). */
    images: ImageLimits;
    /** The limits on the references of a message (B-04). */
    references: { maxPerMessage: number };
    /** Visible current-page snapshot capture settings (`aiChat.input.pageSnapshot`). */
    pageSnapshot: PageSnapshotSettings;
  };
  systemPrompt?: string;
  maxToolOutputChars: number;
  /** Lower limits and fields to hide for the output of actions (T-09). */
  toolOutput: ToolOutputRule[];
  /** Changes one user may make per minute (T-10). No limit when absent. */
  writesPerMinute?: number;
  /**
   * Limits for a share that keeps updating. Always filled in: a missing block
   * uses the defaults.
   */
  sharing: {
    live: {
      /** Whether a share may keep updating. */
      enabled: boolean;
      /** Hours a live share lasts when nobody picks a life. */
      defaultHours: number;
      /** Longest life of a live share, in hours. */
      maxHours: number;
    };
    signedInUsers: {
      /** Whether a share may target every signed-in user. */
      enabled: boolean;
    };
    /**
     * Catalog kinds a new named share may target. Other kinds are entries
     * for finding an owner. Always filled in: a missing block is User and
     * Group.
     */
    recipients: ShareRecipientEntry[];
  };
  /**
   * Days a session is kept after its last change (SE-05). 0 deletes nothing.
   */
  retentionDays: number;
  /** Where a session goes before the retention deletes it (SE-07). */
  expiredSessions: ExpiredSessionStoreSettings;
  /** What the notices of the Notifications module link to (H-04a). */
  notifications: {
    /** The path of the chat page, without a trailing `/`. */
    linkPath: string;
  };
  /** Skill sources: local directories and optional dynamic Catalog loader (X-04, D-22). */
  skills: {
    directories: string[];
    catalog: CatalogSkillsConfig;
  };
  /** Where the bytes of the images are kept (D-27). */
  attachments: AttachmentStoreSettings;
  /**
   * Long-running tasks handed to actions. Empty when `aiChat.asyncTasks`
   * is not set.
   */
  asyncTasks: AsyncTasksConfig;
  /**
   * Exchanges the user's access token for an orchestrator token. Off unless
   * `aiChat.tokenExchange.enabled` is true. Secrets are required only then.
   */
  tokenExchange: TokenExchangeConfig;
  /**
   * External Temporal-backed delegation settings. Off by default.
   */
  delegation: DelegationConfig;
  /**
   * Starter prompt cards shown on the empty chat page. Empty when
   * `aiChat.quickPrompts` is not set.
   */
  quickPrompts: ChatQuickPrompt[];
  /**
   * Optional overrides for built-in harness prompts and untrusted-data notices
   * (`aiChat.prompts`). Undefined when omitted or empty.
   */
  prompts?: PromptOverrides;
  /**
   * Replaces the built-in system prompt that drafts a delegation plan
   * (`aiChat.prompts.delegationDraft`). Not part of `prompts`: the harness
   * does not know delegations.
   */
  delegationDraftPrompt?: string;
  /**
   * Replaces the built-in system prompt that generates a session title
   * (`aiChat.prompts.title`).
   */
  titlePrompt?: string;
  /** Progressive tool loading settings (`aiChat.toolLoading`). */
  toolLoading: ToolLoadingSettings;
  /** Lightweight current-page context route rules (`aiChat.pageContext`). */
  pageContext: PageContextSettings;
  /** The model call that names a session (`aiChat.title`). */
  title: {
    timeoutSeconds: number;
    /** The default of the model when unset. */
    reasoningEffort?: ReasoningEffort;
  };
}

/**
 * `database` keeps the bytes in the `attachments` table. `s3` puts the bytes
 * of new images in a bucket; the meta stays in the table.
 */
export type AttachmentStoreSettings =
  | { store: 'database' }
  | { store: 's3'; s3: ObjectStoreS3Settings };

/**
 * `none` deletes an expired session and keeps nothing. `s3` writes it to a
 * bucket first, and deletes it only once it is written.
 */
export type ExpiredSessionStoreSettings =
  | { store: 'none' }
  | { store: 's3'; s3: ObjectStoreS3Settings };

/** Settings for loading `AiResource` (`spec.type: skill`) entities from the Catalog. */
export interface CatalogSkillsConfig {
  enabled: boolean;
  agents?: string[];
  lifecycle?: string[];
  cacheTtlSeconds: number;
}

/** A bucket of S3 or of an S3-compatible store. */
export type ObjectStoreS3Settings = {
  bucket: string;
  prefix: string;
  endpoint?: string;
  region?: string;
  forcePathStyle: boolean;
};

/**
 * The most `input.insert.maxPerRun` may be. A run that is about to end reads
 * again for the messages inserted into it, and `RunSupervisor` allows 20 such
 * reads (`MAX_REREADS`), at least one for each inserted message.
 */
const MAX_INSERT_MAX_PER_RUN = 20;
const DEFAULT_MAX_STEPS = 10;
const DEFAULT_TIMEOUT_SECONDS = 120;
const DEFAULT_CONTEXT_TOKEN_BUDGET = 100_000;
const DEFAULT_KEEP_RECENT_STEPS = 6;
const DEFAULT_MAX_TOOL_CALLS_PER_RUN = 30;
const MAX_TITLE_TIMEOUT_SECONDS = 120;
const DEFAULT_RUN_TIMEOUT_SECONDS = 300;
const DEFAULT_MAX_TOOL_CALLS_PER_STEP = 8;
const DEFAULT_READ_CONCURRENCY = 4;
const DEFAULT_TOOL_TIMEOUT_SECONDS = 60;
const DEFAULT_RUNS_PER_USER = 3;
/** See `aiChat.concurrentRunsLimit` in `config.d.ts` for how it was found. */
const DEFAULT_CONCURRENT_RUNS_LIMIT = 10;
/** The rule of the other ids of the plugin: agents, toolsets, skills. */
const MODEL_ID = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/i;
/** The width of `model_call_windows.model_id`. */
const MAX_MODEL_ID_LENGTH = 64;
/**
 * The shortest life that `auth.backstageTokenExpiration` allows for the token
 * of a user. A run works with the token of the request that started it or
 * continued it after an approval, so it stays within this (V-06).
 */
const MAX_RUN_TIMEOUT_SECONDS = 600;
const DEFAULT_APPROVAL_TIMEOUT_SECONDS = 86400;
const MIN_APPROVAL_TIMEOUT_SECONDS = 60;
const MAX_APPROVAL_TIMEOUT_SECONDS = 2592000;
const DEFAULT_MAX_TOOL_OUTPUT_CHARS = 20000;
/** A cut output keeps a wrapper of about 30 characters, so a smaller limit keeps no text. */
const MIN_MAX_TOOL_OUTPUT_CHARS = 100;
const MAX_REDACT_FIELD_LENGTH = 200;
const MAX_WRITES_PER_MINUTE = 10000;
/**
 * The longest `s3.prefix`: the key, with the ids of the session and of the
 * image, fits in `attachments.object_key` and `expired_sessions.object_key`
 * (1024).
 */
const MAX_OBJECT_PREFIX_LENGTH = 512;
/** The tools of the core: `toolOutput` does not apply to them. */
const BUILT_IN_TOOL_IDS = [
  UPDATE_PLAN_TOOL_ID,
  LOAD_SKILL_TOOL_ID,
  LOAD_TOOLS_TOOL_ID,
  DESCRIBE_PORTAL_TOOL_ID,
  READ_CURRENT_PAGE_TOOL_ID,
];

function positiveInt(
  config: Config,
  key: string,
  fallback: number,
  min = 1,
  max = Number.MAX_SAFE_INTEGER,
): number {
  const value = config.getOptionalNumber(key) ?? fallback;
  const fullKey = `aiChat.${key}`;
  if (!Number.isInteger(value) || value < min) {
    throw new InputError(
      min === 1
        ? `${fullKey} must be a positive integer, got ${value}`
        : `${fullKey} must be an integer of at least ${min}, got ${value}`,
    );
  }
  if (value > max) {
    throw new InputError(`${fullKey} must be at most ${max}, got ${value}`);
  }
  return value;
}

/**
 * The limits on images. `maxBytesPerInput` must not be less than
 * `maxPerMessage` times `maxBytes`: the images of the first message of a run
 * are never left out of the input, so they must always fit.
 */
function readImageLimits(config: Config): ImageLimits {
  const defaults = DEFAULT_IMAGE_LIMITS;
  const limits: ImageLimits = {
    maxPerMessage: positiveInt(
      config,
      'input.images.maxPerMessage',
      defaults.maxPerMessage,
    ),
    maxBytes: positiveInt(config, 'input.images.maxBytes', defaults.maxBytes),
    maxBytesPerInput: positiveInt(
      config,
      'input.images.maxBytesPerInput',
      defaults.maxBytesPerInput,
    ),
    maxPendingPerSession: positiveInt(
      config,
      'input.images.maxPendingPerSession',
      defaults.maxPendingPerSession,
    ),
    tokensPerImage: positiveInt(
      config,
      'input.images.tokensPerImage',
      defaults.tokensPerImage,
    ),
  };
  if (limits.maxBytesPerInput < limits.maxPerMessage * limits.maxBytes) {
    throw new InputError(
      `aiChat.input.images.maxBytesPerInput (${
        limits.maxBytesPerInput
      }) must be at least maxPerMessage times maxBytes (${
        limits.maxPerMessage * limits.maxBytes
      })`,
    );
  }
  return limits;
}

/**
 * One kind `aiChat.sharing.recipients` searches. `filter` is a Backstage
 * filter predicate, passed to the catalog unchanged. A kind other than User
 * or Group is only a way to find the user or group in `ownedBy`.
 */
export type ShareRecipientEntry = {
  kind: string;
  filter?: FilterPredicate;
};

/** Used when `aiChat.sharing.recipients` is left out. */
export const DEFAULT_SHARE_RECIPIENTS: readonly ShareRecipientEntry[] = [
  { kind: 'User' },
  { kind: 'Group' },
];

/**
 * `sharing`, `live` and `signedInUsers` may be left out. `live.enabled: false`
 * refuses a new live share and a new expiry. `signedInUsers.enabled: false`
 * refuses a new signed-in share. The hours are positive integers and the
 * default is not longer than the maximum. `recipients` defaults to User and
 * Group; an empty list, a repeated kind, or a filter that is not a predicate
 * stops startup.
 */
function readSharing(config: Config): AiChatConfig['sharing'] {
  const enabled =
    config.getOptionalBoolean('sharing.live.enabled') ??
    DEFAULT_LIVE_SHARE_LIMITS.enabled;
  const defaultHours = positiveInt(
    config,
    'sharing.live.defaultHours',
    DEFAULT_LIVE_SHARE_LIMITS.defaultHours,
  );
  const maxHours = positiveInt(
    config,
    'sharing.live.maxHours',
    DEFAULT_LIVE_SHARE_LIMITS.maxHours,
  );
  if (defaultHours > maxHours) {
    throw new InputError(
      `aiChat.sharing.live.defaultHours (${defaultHours}) must not be greater than aiChat.sharing.live.maxHours (${maxHours})`,
    );
  }
  return {
    live: { enabled, defaultHours, maxHours },
    signedInUsers: {
      enabled:
        config.getOptionalBoolean('sharing.signedInUsers.enabled') ?? true,
    },
    recipients: readRecipients(config),
  };
}

/**
 * `sharing.recipients` may be left out. The same kind twice (ignoring case),
 * an empty list, a missing kind, or a `filter` that is not a filter predicate
 * is an `InputError`.
 */
function readRecipients(config: Config): ShareRecipientEntry[] {
  const entries = config.getOptionalConfigArray('sharing.recipients');
  if (entries === undefined) return [...DEFAULT_SHARE_RECIPIENTS];
  if (entries.length === 0) {
    throw new InputError('aiChat.sharing.recipients must not be empty');
  }
  const seen = new Set<string>();
  return entries.map((entry, index) => {
    const kind = entry.getOptionalString('kind')?.trim() ?? '';
    if (kind.length === 0) {
      throw new InputError(
        `aiChat.sharing.recipients[${index}].kind must be a non-empty string`,
      );
    }
    const key = kind.toLowerCase();
    if (seen.has(key)) {
      throw new InputError(
        `aiChat.sharing.recipients lists the kind ${kind} more than once`,
      );
    }
    seen.add(key);
    let filter: FilterPredicate | undefined;
    try {
      filter = readOptionalFilterPredicateFromConfig(entry, { key: 'filter' });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new InputError(
        `aiChat.sharing.recipients[${index}].filter is not a valid filter predicate: ${detail}`,
      );
    }
    return filter === undefined ? { kind } : { kind, filter };
  });
}

/**
 * `notifications.linkPath` is a path in the app that starts with `/`; a
 * trailing `/` is dropped, since the session id is added after one.
 */
function readNotifications(config: Config): AiChatConfig['notifications'] {
  const key = 'notifications.linkPath';
  const value = config.getOptionalString(key)?.trim();
  if (value === undefined) {
    return { linkPath: DEFAULT_NOTIFICATION_LINK_PATH };
  }
  if (!value.startsWith('/') || value.startsWith('//')) {
    throw new InputError(
      `aiChat.${key} must be a path in the app that starts with one /, got ${JSON.stringify(
        value,
      )}`,
    );
  }
  return { linkPath: value.replace(/\/+$/, '') };
}

/**
 * `attachments.store` is `database` (the default) or `s3`. With `s3`, the
 * settings of the bucket are read by `readS3Settings`.
 */
function readAttachmentStore(config: Config): AttachmentStoreSettings {
  const store = config.getOptionalString('attachments.store') ?? 'database';
  if (store === 'database') return { store };
  if (store !== 's3') {
    throw new InputError(
      `aiChat.attachments.store must be database or s3, got ${JSON.stringify(
        store,
      )}`,
    );
  }
  return { store, s3: readS3Settings(config, 'attachments') };
}

/**
 * `retention.expired.store` is `none` (the default) or `s3`, with the same
 * settings of the bucket as `attachments.s3`.
 */
function readExpiredSessionStore(config: Config): ExpiredSessionStoreSettings {
  const store = config.getOptionalString('retention.expired.store') ?? 'none';
  if (store === 'none') return { store };
  if (store !== 's3') {
    throw new InputError(
      `aiChat.retention.expired.store must be none or s3, got ${JSON.stringify(
        store,
      )}`,
    );
  }
  return { store, s3: readS3Settings(config, 'retention.expired') };
}

/**
 * `<key>.s3` when `<key>.store` is `s3`: the bucket is required; the prefix
 * does not start with `/`, and the endpoint is an http or https URL. The
 * credentials are not in the configuration: the SDK finds them.
 */
function readS3Settings(config: Config, key: string): ObjectStoreS3Settings {
  const bucket = config.getOptionalString(`${key}.s3.bucket`)?.trim();
  if (!bucket) {
    throw new InputError(
      `aiChat.${key}.s3.bucket is required when aiChat.${key}.store is s3`,
    );
  }
  const prefix = config.getOptionalString(`${key}.s3.prefix`) ?? '';
  if (prefix.startsWith('/') || prefix.length > MAX_OBJECT_PREFIX_LENGTH) {
    throw new InputError(
      `aiChat.${key}.s3.prefix must not start with / and may have at most ${MAX_OBJECT_PREFIX_LENGTH} characters`,
    );
  }
  const endpoint = config.getOptionalString(`${key}.s3.endpoint`);
  if (endpoint !== undefined && !isHttpUrl(endpoint)) {
    throw new InputError(
      `aiChat.${key}.s3.endpoint must be an http or https URL, got ${JSON.stringify(
        endpoint,
      )}`,
    );
  }
  const region = config.getOptionalString(`${key}.s3.region`);
  return {
    bucket,
    prefix,
    ...(endpoint !== undefined && { endpoint }),
    ...(region !== undefined && { region }),
    forcePathStyle:
      config.getOptionalBoolean(`${key}.s3.forcePathStyle`) ?? false,
  };
}

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

const DEFAULT_CATALOG_SKILLS_CACHE_TTL_SECONDS = 300;
const MAX_CATALOG_SKILLS_CACHE_TTL_SECONDS = 86400;

/**
 * Reads `aiChat.skills.directories` and `aiChat.skills.catalog`, applying
 * defaults. Rejects invalid types or blank entries so a typo stops the backend
 * at startup.
 */
function readSkillsConfig(config: Config): AiChatConfig['skills'] {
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
      cacheTtlSeconds,
    },
  };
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

/**
 * One model server, at `key` of the `aiChat` section: `llm`, or
 * `models.<id>`.
 */
function readModel(config: Config, key: string): ModelSettings {
  const rateKey = `${key}.requestsPerMinute`;
  const provider =
    config.getOptionalString(`${key}.provider`) ?? DEFAULT_MODEL_PROVIDER;
  if (!MODEL_ID.test(provider) || provider.length > MAX_MODEL_ID_LENGTH) {
    throw new InputError(
      `aiChat.${key}.provider must start with a letter, may only have letters, digits, - and _ between them, and has at most ${MAX_MODEL_ID_LENGTH} characters`,
    );
  }
  const rawBaseUrl =
    provider === DEFAULT_MODEL_PROVIDER
      ? config.getString(`${key}.baseUrl`)
      : config.getOptionalString(`${key}.baseUrl`);
  const baseUrl = rawBaseUrl?.replace(/\/+$/, '');
  if (baseUrl !== undefined && !/^https?:\/\//.test(baseUrl)) {
    throw new InputError(
      `aiChat.${key}.baseUrl must start with http:// or https://`,
    );
  }
  const rawTitle = config.getOptionalString(`${key}.title`);
  let title: string | undefined;
  if (rawTitle !== undefined) {
    if (rawTitle.includes('\u0000')) {
      throw new InputError(
        `aiChat.${key}.title must not contain NUL characters`,
      );
    }
    const trimmed = rawTitle.trim();
    if (!trimmed) {
      throw new InputError(`aiChat.${key}.title must be a non-empty string`);
    }
    if (trimmed.length > 120) {
      throw new InputError(
        `aiChat.${key}.title must be at most 120 characters, got ${trimmed.length}`,
      );
    }
    title = trimmed;
  }
  const apiKey = config.getOptionalString(`${key}.apiKey`);
  const block = config.getOptionalConfig(key);
  let auth: ProviderAuthConfig | undefined;
  if (block) {
    try {
      auth = readProviderAuthConfig(block, `aiChat.${key}`, apiKey);
    } catch (error) {
      throw new InputError(
        error instanceof Error ? error.message : String(error),
      );
    }
  }
  const contextWindowKey = `${key}.contextWindow`;
  const toolLoading = readModelToolLoadingOverride(config, key);
  return {
    provider,
    ...(baseUrl !== undefined && { baseUrl }),
    apiKey,
    ...(auth !== undefined && { auth }),
    model: config.getString(`${key}.model`),
    timeoutMs:
      positiveInt(config, `${key}.timeoutSeconds`, DEFAULT_TIMEOUT_SECONDS) *
      1000,
    maxRetries: positiveInt(config, `${key}.maxRetries`, 2, 0, 5),
    images: config.getOptionalBoolean(`${key}.images`) ?? false,
    parallelToolCalls:
      config.getOptionalBoolean(`${key}.parallelToolCalls`) ?? false,
    reportUsage: config.getOptionalBoolean(`${key}.reportUsage`) ?? true,
    ...(title !== undefined && { title }),
    reasoning: config.getOptionalBoolean(`${key}.reasoning`) ?? false,
    ...(config.getOptional(contextWindowKey) !== undefined && {
      contextWindow: positiveInt(config, contextWindowKey, 1),
    }),
    ...(config.getOptional(rateKey) !== undefined && {
      requestsPerMinute: positiveInt(config, rateKey, 1),
    }),
    ...(toolLoading !== undefined && { toolLoading }),
  };
}

const DEFAULT_EMBEDDING_TIMEOUT_SECONDS = 30;
const DEFAULT_EMBEDDING_BATCH_SIZE = 64;

/**
 * One embedding server, at `key` of the `aiChat` section: `embedding`, or
 * `embeddings.<id>`.
 */
function readEmbedding(config: Config, key: string): EmbeddingSettings {
  const provider =
    config.getOptionalString(`${key}.provider`) ?? DEFAULT_EMBEDDING_PROVIDER;
  if (!MODEL_ID.test(provider) || provider.length > MAX_MODEL_ID_LENGTH) {
    throw new InputError(
      `aiChat.${key}.provider must start with a letter, may only have letters, digits, - and _ between them, and has at most ${MAX_MODEL_ID_LENGTH} characters`,
    );
  }
  const requiresBaseUrl =
    provider === DEFAULT_EMBEDDING_PROVIDER || provider === 'azure';
  const rawBaseUrl = requiresBaseUrl
    ? config.getString(`${key}.baseUrl`)
    : config.getOptionalString(`${key}.baseUrl`);
  const baseUrl = rawBaseUrl?.trim().replace(/\/+$/, '');
  if (baseUrl !== undefined && !/^https?:\/\//i.test(baseUrl)) {
    throw new InputError(
      `aiChat.${key}.baseUrl must start with http:// or https://`,
    );
  }
  const model = config.getString(`${key}.model`).trim();
  if (!model) {
    throw new InputError(`aiChat.${key}.model must be a non-empty string`);
  }
  const dimensions = config.getNumber(`${key}.dimensions`);
  if (!Number.isInteger(dimensions) || dimensions <= 0) {
    throw new InputError(
      `aiChat.${key}.dimensions must be a positive integer, got ${dimensions}`,
    );
  }
  const apiKey = config.getOptionalString(`${key}.apiKey`);
  const block = config.getOptionalConfig(key);
  let auth: ProviderAuthConfig | undefined;
  if (block) {
    try {
      auth = readProviderAuthConfig(block, `aiChat.${key}`, apiKey);
    } catch (error) {
      throw new InputError(
        error instanceof Error ? error.message : String(error),
      );
    }
  }
  return {
    provider,
    ...(baseUrl !== undefined && { baseUrl }),
    ...(apiKey !== undefined && { apiKey }),
    ...(auth !== undefined && { auth }),
    model,
    dimensions,
    sendDimensions: config.getOptionalBoolean(`${key}.sendDimensions`) ?? false,
    timeoutMs:
      positiveInt(
        config,
        `${key}.timeoutSeconds`,
        DEFAULT_EMBEDDING_TIMEOUT_SECONDS,
      ) * 1000,
    batchSize: positiveInt(
      config,
      `${key}.batchSize`,
      DEFAULT_EMBEDDING_BATCH_SIZE,
    ),
  };
}

/**
 * `aiChat.embeddings`: named embedding models besides `aiChat.embedding`
 * (`default`).
 */
function readEmbeddings(config: Config): Map<string, EmbeddingSettings> {
  const embeddings = new Map<string, EmbeddingSettings>();
  const block = config.getOptionalConfig('embeddings');
  for (const id of block?.keys() ?? []) {
    const path = `aiChat.embeddings.${id}`;
    if (!MODEL_ID.test(id) || id.length > MAX_MODEL_ID_LENGTH) {
      throw new InputError(
        `${path}: the id must start with a letter, may only have letters, digits, - and _ between them, and has at most ${MAX_MODEL_ID_LENGTH} characters`,
      );
    }
    if (id === DEFAULT_MODEL_ID) {
      throw new InputError(
        `${path}: the embedding default is aiChat.embedding; use another id`,
      );
    }
    embeddings.set(id, readEmbedding(config, `embeddings.${id}`));
  }
  return embeddings;
}

/**
 * `aiChat.models`: the models besides `aiChat.llm`, which is `default`. An id
 * follows the rule of the other ids; `default` is a duplicate.
 */
function readModels(config: Config): Map<string, ModelSettings> {
  const models = new Map<string, ModelSettings>();
  const block = config.getOptionalConfig('models');
  for (const id of block?.keys() ?? []) {
    const path = `aiChat.models.${id}`;
    if (!MODEL_ID.test(id) || id.length > MAX_MODEL_ID_LENGTH) {
      throw new InputError(
        `${path}: the id must start with a letter, may only have letters, digits, - and _ between them, and has at most ${MAX_MODEL_ID_LENGTH} characters`,
      );
    }
    if (id === DEFAULT_MODEL_ID) {
      throw new InputError(
        `${path}: the model default is aiChat.llm; use another id`,
      );
    }
    models.set(id, readModel(config, `models.${id}`));
  }
  return models;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * `aiChat.toolOutput`: action ID patterns to `{ maxOutputChars, redact }`
 * (T-09). A limit may only be lower than `maxToolOutputChars`.
 */
function readToolOutput(
  value: unknown,
  maxToolOutputChars: number,
): ToolOutputRule[] {
  if (value === undefined) return [];
  if (!isObject(value)) {
    throw new InputError(
      'aiChat.toolOutput must map action ID patterns to an object',
    );
  }
  return Object.entries(value).map(([pattern, entry]) => {
    const path = `aiChat.toolOutput.${pattern}`;
    if (pattern.trim() === '') {
      throw new InputError(
        'aiChat.toolOutput: an action ID pattern must not be empty',
      );
    }
    if (BUILT_IN_TOOL_IDS.includes(pattern)) {
      throw new InputError(
        `${path}: toolOutput applies to actions, not to the built-in tool ${pattern}`,
      );
    }
    if (!isObject(entry)) {
      throw new InputError(`${path} must be an object`);
    }
    for (const key of Object.keys(entry)) {
      if (key !== 'maxOutputChars' && key !== 'redact') {
        throw new InputError(
          `${path}.${key} is not a setting; use maxOutputChars or redact`,
        );
      }
    }
    const max = entry.maxOutputChars;
    if (
      max !== undefined &&
      (typeof max !== 'number' ||
        !Number.isInteger(max) ||
        max < MIN_MAX_TOOL_OUTPUT_CHARS ||
        max > maxToolOutputChars)
    ) {
      throw new InputError(
        `${path}.maxOutputChars must be an integer from ${MIN_MAX_TOOL_OUTPUT_CHARS} to aiChat.maxToolOutputChars (${maxToolOutputChars}), got ${String(
          max,
        )}`,
      );
    }
    const redact = entry.redact ?? [];
    if (
      !Array.isArray(redact) ||
      redact.some(
        field =>
          typeof field !== 'string' ||
          field === '' ||
          field.length > MAX_REDACT_FIELD_LENGTH,
      )
    ) {
      throw new InputError(
        `${path}.redact must be a list of field names of 1 to ${MAX_REDACT_FIELD_LENGTH} characters`,
      );
    }
    return {
      pattern,
      ...(max !== undefined && { maxOutputChars: max }),
      redact: [...new Set(redact as string[])],
    };
  });
}

/** `aiChat.writesPerMinute` (T-10); `undefined` when it is not set. */
function readWritesPerMinute(config: Config): number | undefined {
  if (!config.has('writesPerMinute')) return undefined;
  const value = config.get('writesPerMinute');
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_WRITES_PER_MINUTE
  ) {
    throw new InputError(
      `aiChat.writesPerMinute must be an integer from 1 to ${MAX_WRITES_PER_MINUTE}, got ${String(
        value,
      )}`,
    );
  }
  return value;
}

const MAX_QUICK_PROMPTS = 50;
const MAX_QUICK_PROMPT_TITLE_LENGTH = 200;
const MAX_QUICK_PROMPT_DESCRIPTION_LENGTH = 500;
const MAX_QUICK_PROMPT_CATEGORY_LENGTH = 100;

function readQuickPromptText(
  entry: Config,
  field: 'title' | 'description' | 'prompt',
  index: number,
  maxLength: number,
): string {
  const path = `aiChat.quickPrompts[${index}].${field}`;
  const raw = entry.getOptionalString(field);
  if (raw === undefined) {
    throw new InputError(`${path} must be a non-empty string`);
  }
  if (raw.includes('\u0000')) {
    throw new InputError(`${path} must not contain NUL characters`);
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new InputError(`${path} must be a non-empty string`);
  }
  if (trimmed.length > maxLength) {
    throw new InputError(
      `${path} must be at most ${maxLength} characters, got ${trimmed.length}`,
    );
  }
  return trimmed;
}

/** `aiChat.quickPrompts`: starter prompt cards shown on the empty chat screen. */
function readQuickPrompts(config: Config): ChatQuickPrompt[] {
  if (!config.has('quickPrompts')) return [];
  const entries = config.getConfigArray('quickPrompts');
  if (entries.length > MAX_QUICK_PROMPTS) {
    throw new InputError(
      `aiChat.quickPrompts must have at most ${MAX_QUICK_PROMPTS} entries, got ${entries.length}`,
    );
  }
  return entries.map((entry, index) => {
    const title = readQuickPromptText(
      entry,
      'title',
      index,
      MAX_QUICK_PROMPT_TITLE_LENGTH,
    );
    const description = readQuickPromptText(
      entry,
      'description',
      index,
      MAX_QUICK_PROMPT_DESCRIPTION_LENGTH,
    );
    const prompt = readQuickPromptText(
      entry,
      'prompt',
      index,
      MAX_MESSAGE_LENGTH,
    );
    const rawCategory = entry.getOptionalString('category');
    let category: string | undefined;
    if (rawCategory !== undefined) {
      if (rawCategory.includes('\u0000')) {
        throw new InputError(
          `aiChat.quickPrompts[${index}].category must not contain NUL characters`,
        );
      }
      const trimmed = rawCategory.trim();
      if (trimmed.length > MAX_QUICK_PROMPT_CATEGORY_LENGTH) {
        throw new InputError(
          `aiChat.quickPrompts[${index}].category must be at most ${MAX_QUICK_PROMPT_CATEGORY_LENGTH} characters, got ${trimmed.length}`,
        );
      }
      if (trimmed) category = trimmed;
    }
    return {
      title,
      description,
      prompt,
      ...(category !== undefined ? { category } : {}),
    };
  });
}

const MAX_PROMPT_OVERRIDE_LENGTH = 4000;
const PROMPT_NOTICE_KEYS = [
  'summaryNotice',
  'referencesNotice',
  'pageNotice',
  'toolResultNotice',
  'contextProvidersNotice',
  'skillToolNotice',
  'toolDirectoryNotice',
] as const satisfies readonly (keyof PromptOverrides)[];

/** Lists the `prompts.<key>` names explicitly disabled with `false`. */
export function disabledPromptNotices(
  prompts: PromptOverrides | undefined,
): string[] {
  if (!prompts) return [];
  const disabled: string[] = [];
  for (const key of PROMPT_NOTICE_KEYS) {
    if (prompts[key] === false) {
      disabled.push(`prompts.${key}`);
    }
  }
  return disabled;
}

function readPrompts(config: Config): PromptOverrides | undefined {
  const section = config.getOptionalConfig('prompts');
  if (!section) return undefined;
  const out: PromptOverrides = {};
  let hasAny = false;
  const summary = readPrompt(section, 'summary');
  if (summary !== undefined) {
    out.summary = summary;
    hasAny = true;
  }
  const toolDirectoryUsage = readPrompt(section, 'toolDirectoryUsage');
  if (toolDirectoryUsage !== undefined) {
    out.toolDirectoryUsage = toolDirectoryUsage;
    hasAny = true;
  }
  for (const key of PROMPT_NOTICE_KEYS) {
    const notice = readPromptNotice(section, key);
    if (notice === undefined) continue;
    out[key] = notice;
    hasAny = true;
  }
  return hasAny ? out : undefined;
}

function readPrompt(section: Config, key: string): string | undefined {
  const raw = section.getOptionalString(key);
  if (raw === undefined) return undefined;
  return validatePromptText(raw, `aiChat.prompts.${key}`);
}

function readPromptNotice(
  section: Config,
  key: string,
): string | false | undefined {
  const raw = section.getOptional(key);
  if (raw === undefined || raw === true) return undefined;
  if (raw === false) return false;
  if (typeof raw !== 'string') {
    throw new InputError(`aiChat.prompts.${key} must be a string or boolean`);
  }
  const trimmed = raw.trim();
  if (/^(?:true|false)$/i.test(trimmed)) {
    throw new InputError(
      `aiChat.prompts.${key} must be a boolean (${trimmed.toLowerCase()}), not the string "${trimmed}"`,
    );
  }
  return validatePromptText(raw, `aiChat.prompts.${key}`);
}

function validatePromptText(raw: string, path: string): string {
  if (raw.includes('\u0000')) {
    throw new InputError(`${path} must not contain NUL characters`);
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new InputError(`${path} must be a non-empty string`);
  }
  if (trimmed.length > MAX_PROMPT_OVERRIDE_LENGTH) {
    throw new InputError(
      `${path} must be at most ${MAX_PROMPT_OVERRIDE_LENGTH} characters, got ${trimmed.length}`,
    );
  }
  return trimmed;
}

function readTitle(config: Config): AiChatConfig['title'] {
  const block = config.getOptionalConfig('title');
  const reasoningEffort =
    block && readReasoningEffort(block, 'reasoningEffort', 'aiChat.title');
  return {
    timeoutSeconds: positiveInt(
      config,
      'title.timeoutSeconds',
      TITLE_TIMEOUT_MS / 1000,
      1,
      MAX_TITLE_TIMEOUT_SECONDS,
    ),
    ...(reasoningEffort && { reasoningEffort }),
  };
}

/** Reads and checks the `aiChat` section of the configuration. */
export function readAiChatConfig(root: Config): AiChatConfig {
  const config = root.getConfig('aiChat');
  const runTimeoutSeconds = positiveInt(
    config,
    'runTimeoutSeconds',
    DEFAULT_RUN_TIMEOUT_SECONDS,
    1,
    MAX_RUN_TIMEOUT_SECONDS,
  );
  const maxToolOutputChars = positiveInt(
    config,
    'maxToolOutputChars',
    DEFAULT_MAX_TOOL_OUTPUT_CHARS,
    MIN_MAX_TOOL_OUTPUT_CHARS,
  );
  const embedding = config.getOptionalConfig('embedding')
    ? readEmbedding(config, 'embedding')
    : undefined;
  const prompts = readPrompts(config);
  const promptSection = config.getOptionalConfig('prompts');
  const delegationDraftPrompt =
    promptSection && readPrompt(promptSection, 'delegationDraft');
  const titlePrompt = promptSection && readPrompt(promptSection, 'title');
  const tokenExchange = readTokenExchange(root);
  return {
    llm: readModel(config, 'llm'),
    models: readModels(config),
    ...(embedding !== undefined && { embedding }),
    embeddings: readEmbeddings(config),
    maxSteps: positiveInt(config, 'maxSteps', DEFAULT_MAX_STEPS),
    maxToolCallsPerRun: positiveInt(
      config,
      'maxToolCallsPerRun',
      DEFAULT_MAX_TOOL_CALLS_PER_RUN,
    ),
    maxToolCallsPerStep: positiveInt(
      config,
      'maxToolCallsPerStep',
      DEFAULT_MAX_TOOL_CALLS_PER_STEP,
    ),
    readConcurrency: positiveInt(
      config,
      'readConcurrency',
      DEFAULT_READ_CONCURRENCY,
    ),
    toolTimeoutSeconds: positiveInt(
      config,
      'toolTimeoutSeconds',
      DEFAULT_TOOL_TIMEOUT_SECONDS,
      1,
      MAX_RUN_TIMEOUT_SECONDS,
    ),
    runsPerUser: positiveInt(config, 'runsPerUser', DEFAULT_RUNS_PER_USER),
    concurrentRunsLimit: positiveInt(
      config,
      'concurrentRunsLimit',
      DEFAULT_CONCURRENT_RUNS_LIMIT,
      0,
    ),
    context: {
      tokenBudget: positiveInt(
        config,
        'context.tokenBudget',
        DEFAULT_CONTEXT_TOKEN_BUDGET,
      ),
      keepRecentSteps: positiveInt(
        config,
        'context.keepRecentSteps',
        DEFAULT_KEEP_RECENT_STEPS,
      ),
    },
    runTimeoutSeconds,
    approvalTimeoutSeconds: positiveInt(
      config,
      'approvalTimeoutSeconds',
      DEFAULT_APPROVAL_TIMEOUT_SECONDS,
      MIN_APPROVAL_TIMEOUT_SECONDS,
      MAX_APPROVAL_TIMEOUT_SECONDS,
    ),
    input: {
      insertMaxPerRun: positiveInt(
        config,
        'input.insert.maxPerRun',
        DEFAULT_INSERT_MAX_PER_RUN,
        1,
        MAX_INSERT_MAX_PER_RUN,
      ),
      queueMaxMessages: positiveInt(
        config,
        'input.queue.maxMessages',
        DEFAULT_QUEUE_MAX_MESSAGES,
      ),
      images: readImageLimits(config),
      references: {
        // Only lower: the request schema refuses more than the maximum.
        maxPerMessage: positiveInt(
          config,
          'input.references.maxPerMessage',
          MAX_REFERENCES_PER_MESSAGE,
          1,
          MAX_REFERENCES_PER_MESSAGE,
        ),
      },
      pageSnapshot: {
        enabled:
          config.getOptionalBoolean('input.pageSnapshot.enabled') ?? true,
        maxChars: positiveInt(
          config,
          'input.pageSnapshot.maxChars',
          DEFAULT_PAGE_SNAPSHOT_MAX_CHARS,
          1,
          MAX_PAGE_SNAPSHOT_LENGTH,
        ),
      },
    },
    systemPrompt: config.getOptionalString('systemPrompt'),
    maxToolOutputChars,
    toolOutput: readToolOutput(
      config.getOptional('toolOutput'),
      maxToolOutputChars,
    ),
    writesPerMinute: readWritesPerMinute(config),
    sharing: readSharing(config),
    // 0 keeps every session. Any other integer is a number of days.
    retentionDays: positiveInt(
      config,
      'retention.days',
      DEFAULT_RETENTION_DAYS,
      0,
    ),
    expiredSessions: readExpiredSessionStore(config),
    notifications: readNotifications(config),
    skills: readSkillsConfig(config),
    attachments: readAttachmentStore(config),
    asyncTasks: readAsyncTasks(root),
    tokenExchange,
    delegation: readDelegationConfig(root),
    quickPrompts: readQuickPrompts(config),
    ...(prompts !== undefined && { prompts }),
    ...(delegationDraftPrompt !== undefined && { delegationDraftPrompt }),
    ...(titlePrompt !== undefined && { titlePrompt }),
    toolLoading: readToolLoadingSettings(config),
    pageContext: readPageContextSettings(config),
    title: readTitle(config),
  };
}
