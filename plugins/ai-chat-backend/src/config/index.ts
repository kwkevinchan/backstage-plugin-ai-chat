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
import type {
  PromptOverrides,
  ReasoningEffort,
} from '@kwkevinchan/ai-chat-harness';
import type { ChatQuickPrompt } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  DEFAULT_NOTIFICATION_LINK_PATH,
  TITLE_TIMEOUT_MS,
} from '../application';
import type { PageContextSettings } from '../application/page/pageContext';
import type { ToolLoadingSettings } from '../application/toolLoading';
import { DEFAULT_RETENTION_DAYS, type ToolOutputRule } from '../domain';
import { readAsyncTasks } from './asyncTasks';
import type { AsyncTasksConfig } from './asyncTaskSource';
import { readConversations, type ConversationsConfig } from './conversations';
import { readDelegationConfig, type DelegationConfig } from './delegation';
import {
  readEmbedding,
  readEmbeddings,
  type EmbeddingSettings,
} from './embeddings';
import { readInput, type InputSettings } from './input';
import { readModel, readModels, type ModelSettings } from './models';
import { readPageContextSettings } from './pageContext';
import { readPrompt, readPrompts } from './prompts';
import { readQuickPrompts } from './quickPrompts';
import { positiveInt } from './readers';
import { readReasoningEffort } from './reasoningEffort';
import {
  readRunLimits,
  readRunTimeoutSeconds,
  type RunLimitSettings,
} from './runLimits';
import { readSharing, type SharingSettings } from './sharing';
import { readSkillsConfig, type SkillsSettings } from './skills';
import {
  readAttachmentStore,
  readExpiredSessionStore,
  type AttachmentStoreSettings,
  type ExpiredSessionStoreSettings,
} from './storage';
import { readTokenExchange, type TokenExchangeConfig } from './tokenExchange';
import { readToolLoadingSettings } from './toolLoading';
import {
  readMaxToolOutputChars,
  readToolOutput,
  readWritesPerMinute,
} from './toolOutput';

const MAX_TITLE_TIMEOUT_SECONDS = 120;

/** The checked `aiChat` section. */
export type AiChatConfig = RunLimitSettings & {
  /** `aiChat.conversations`. */
  conversations: ConversationsConfig;
  /** The model `default`. */
  llm: ModelSettings;
  /** The models of `aiChat.models`, by id; `default` is not among them. */
  models: ReadonlyMap<string, ModelSettings>;
  /** Optional default embedding model (`aiChat.embedding`, id `default`). */
  embedding?: EmbeddingSettings;
  /** Optional named embedding models (`aiChat.embeddings.<id>`). */
  embeddings: ReadonlyMap<string, EmbeddingSettings>;
  /** Seconds of working time of one run, without the wait for approvals. */
  runTimeoutSeconds: number;
  /** What the user may add while a run goes on (IN-10, IN-13). */
  input: InputSettings;
  systemPrompt?: string;
  maxToolOutputChars: number;
  /** Lower limits and fields to hide for the output of actions (T-09). */
  toolOutput: ToolOutputRule[];
  /** Changes one user may make per minute (T-10). No limit when absent. */
  writesPerMinute?: number;
  sharing: SharingSettings;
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
  skills: SkillsSettings;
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
  /** The call that names a session (`aiChat.title`). */
  title: {
    timeoutSeconds: number;
    /** The default of the model when unset. */
    reasoningEffort?: ReasoningEffort;
    /** Dedicated model id for session naming, if configured. */
    model?: string;
    /** Naming strategy for external runtime agents. Defaults to `'truncate'`. */
    externalRuntime: 'truncate' | 'llm';
  };
};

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

function readTitle(
  config: Config,
  models: ReadonlyMap<string, unknown>,
): AiChatConfig['title'] {
  const block = config.getOptionalConfig('title');
  const reasoningEffort =
    block && readReasoningEffort(block, 'reasoningEffort', 'aiChat.title');
  const rawModel = block?.getOptionalString('model');
  let model: string | undefined;
  if (rawModel !== undefined) {
    const trimmed = rawModel.trim();
    if (trimmed.length === 0) {
      throw new InputError('aiChat.title.model must be a non-empty string');
    }
    if (trimmed !== 'default' && !models.has(trimmed)) {
      throw new InputError(`aiChat.title.model: unknown model ${trimmed}`);
    }
    model = trimmed;
  }
  const rawExternal = block?.getOptionalString('externalRuntime');
  let externalRuntime: 'truncate' | 'llm' = 'truncate';
  if (rawExternal !== undefined) {
    if (rawExternal !== 'truncate' && rawExternal !== 'llm') {
      throw new InputError(
        `aiChat.title.externalRuntime must be one of truncate, llm, got ${JSON.stringify(
          rawExternal,
        )}`,
      );
    }
    externalRuntime = rawExternal;
  }
  return {
    timeoutSeconds: positiveInt(
      config,
      'title.timeoutSeconds',
      TITLE_TIMEOUT_MS / 1000,
      1,
      MAX_TITLE_TIMEOUT_SECONDS,
    ),
    ...(reasoningEffort && { reasoningEffort }),
    ...(model !== undefined && { model }),
    externalRuntime,
  };
}

/** Reads and checks the `aiChat` section of the configuration. */
export function readAiChatConfig(root: Config): AiChatConfig {
  const config = root.getConfig('aiChat');
  const models = readModels(config);
  const runTimeoutSeconds = readRunTimeoutSeconds(config);
  const maxToolOutputChars = readMaxToolOutputChars(config);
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
    models,
    ...(embedding !== undefined && { embedding }),
    embeddings: readEmbeddings(config),
    runTimeoutSeconds,
    ...readRunLimits(config),
    input: readInput(config),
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
    conversations: readConversations(config),
    title: readTitle(config, models),
  };
}
