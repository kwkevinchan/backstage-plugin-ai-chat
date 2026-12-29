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

import type { ChatPageContextRoute } from './items';
import type { ChatDirectStart } from './run';

/**
 * A starter prompt card shown on the empty chat screen (`aiChat.quickPrompts`).
 *
 * @public
 */
export interface ChatQuickPrompt {
  /** Short title shown on the card. */
  title: string;
  /** Brief description shown under the title. */
  description: string;
  /** Prompt text sent when the user selects the card. */
  prompt: string;
  /** Optional category used to group cards on the empty chat screen. */
  category?: string;
  /**
   * The texts of the card in other languages, by the language of the app, such
   * as `zh-TW`. A language that is not here shows the texts above.
   */
  translations?: Record<string, ChatQuickPromptTranslation>;
}

/**
 * The texts of a starter prompt card in one language.
 *
 * @public
 */
export interface ChatQuickPromptTranslation {
  title: string;
  description: string;
  /** Prompt text sent when the user selects the card in this language. */
  prompt: string;
  /** Defaults to the category of the card. */
  category?: string;
}

/**
 * Sanitized metadata for a configured or module-registered model exposed by
 * `GET /input-config`. Never includes provider credentials or endpoints.
 *
 * @public
 */
export interface ChatModelInfo {
  /** Model id (`default` for `aiChat.llm`, or a key of `aiChat.models`). */
  id: string;
  /** Optional display title shown in the model selector. */
  title?: string;
  /** Whether this model reads image attachments. */
  images: boolean;
  /** Whether this model supports configurable reasoning effort levels. */
  reasoning: boolean;
  /** Optional model context window in tokens (for display and context gauge). */
  contextWindow?: number;
}

/**
 * Per-agent model availability exposed by `GET /input-config`.
 *
 * @public
 */
export interface ChatAgentModels {
  /** Default model id used by the agent when the user has not switched. */
  defaultModelId: string;
  /** Whitelisted model ids users may switch to in this agent's conversations. */
  allowedModelIds: string[];
  /** True when the agent runs on an external AgentRuntime (local model selector hidden). */
  externalRuntime?: boolean;
}

/**
 * The answer of `GET /input-config`: what a message may carry, so the screen
 * checks an image before it uploads it, plus optional starter quick prompts
 * and sanitized model availability.
 *
 * @public
 */
export interface ChatInputConfig {
  images: {
    /** Whether the model reads images. The screen shows no attach button when it does not. */
    enabled: boolean;
    /** The media types the upload takes. */
    mediaTypes: string[];
    /** Most images in one message. */
    maxPerMessage: number;
    /** Largest image, in bytes. */
    maxBytes: number;
    /** Most image bytes in the messages of one run. */
    maxBytesPerInput: number;
    /** Most images of a session that are in no message yet. */
    maxPendingPerSession: number;
  };
  /** Most messages inserted into one run. */
  insertMaxPerRun: number;
  /** Most messages in the queue of one session. */
  queueMaxMessages: number;
  /** The limits on the references of a message (B-04). */
  references: {
    /** Most references in one message; images do not count. */
    maxPerMessage: number;
    /** Most characters of the text of one text snippet. */
    maxTextLength: number;
  };
  /** Starter prompt cards configured via `aiChat.quickPrompts`. */
  quickPrompts?: ChatQuickPrompt[];
  /** Context window budget configured via `aiChat.context.tokenBudget`. */
  context?: {
    /** Estimated model context token budget (`aiChat.context.tokenBudget`). */
    tokenBudget: number;
  };
  /** Sanitized model list available across configured agents. */
  models?: ChatModelInfo[];
  /** Per-agent default and whitelisted models, keyed by agent id. */
  agentModels?: Record<string, ChatAgentModels>;
  /** Default agent id used for new sessions (`default`). */
  defaultAgentId?: string;
  /** Current page snapshot capture settings (`aiChat.input.pageSnapshot`). */
  pageSnapshot?: {
    /** Whether the frontend captures and sends visible page snapshots (default `true`). */
    enabled: boolean;
    /** Maximum characters captured per page snapshot (default `6000`, max `8000`). */
    maxChars: number;
  };
  /** Configured and built-in page context route rules (`aiChat.pageContext.routes`). */
  pageContext?: {
    routes: ChatPageContextRoute[];
  };
  /** Present when a source of async tasks is configured (`aiChat.asyncTasks`). */
  asyncTasks?: {
    enabled: boolean;
  };
  /** Whether delegated runs (Temporal delegation workflows) are active on this backend. */
  delegation?: {
    enabled: boolean;
    /** Whether offline OAuth redirect is enabled before starting a delegation. */
    offlineAuthEnabled?: boolean;
    /**
     * Optional base URL or URL template for linking to workflow executions:
     * an http(s) URL or a path on the app's origin.
     */
    workflowUiBaseUrl?: string;
  };
  /** Whether the backend exchanges an identity-provider token. Off when absent. */
  tokenExchange?: { enabled: boolean };
  /** True when at least one async task source allows auto approval. */
  allowAutoApproveTasks?: boolean;
  /** Sources that offer a direct-start button. Absent when none do. */
  directStarts?: ChatDirectStart[];
  /** Whether the optional personal memories module (`/memories`) is installed. */
  memories?: { enabled: boolean };
  /**
   * Sharing options the screen may offer. Absent while loading or when talking
   * to a backend that does not send this field: treat as every option off.
   */
  sharing?: {
    /** Whether a share may target every signed-in user. */
    signedInUsers: boolean;
  };
}
