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

/**
 * Built-in runtime name used when `aiChat.agents.<id>.runtime` is omitted:
 * runs the local `@kwkevinchan/ai-chat-harness` loop.
 *
 * @public
 */
export const DEFAULT_AGENT_RUNTIME = 'harness';

/**
 * Optional capabilities declared by an external {@link AgentRuntime}.
 * Unset fields default to `false`.
 *
 * @public
 */
export type AgentRuntimeCapabilities = {
  /** Whether this runtime accepts image attachments on user messages. */
  images?: boolean;
  /** Whether this runtime supports mid-run inserted messages. */
  insertMessage?: boolean;
  /** Whether this runtime supports remote cancellation via `cancel()`. */
  cancel?: boolean;
};

/**
 * Status of an asynchronous task handed off by an external runtime.
 * Matches the status vocabulary of `@kwkevinchan/backstage-plugin-ai-chat-common`.
 *
 * @public
 */
export type ExternalRuntimeAsyncTaskStatus =
  | 'submitted'
  | 'working'
  | 'input-required'
  | 'completed'
  | 'failed'
  | 'canceled'
  | 'unknown';

/**
 * Events yielded by {@link AgentRuntime.runTurn}.
 *
 * Streaming runtimes may yield multiple `text.delta` / `reasoning.delta` events;
 * non-streaming runtimes may yield a single `text.delta` with the complete reply
 * or an `async.task` handoff event.
 *
 * @public
 */
export type ExternalRuntimeEvent =
  | { type: 'text.delta'; text: string }
  | { type: 'reasoning.delta'; text: string }
  | {
      type: 'tool.progress';
      callId: string;
      toolName: string;
      status: 'started' | 'completed' | 'failed';
      input?: Record<string, unknown>;
      output?: unknown;
    }
  | {
      type: 'artifact';
      name?: string;
      mimeType?: string;
      data: unknown;
      /** Optional binary payload persisted in the host attachment store instead of inline in items. */
      bytes?: Uint8Array;
    }
  | {
      type: 'thread.state';
      externalConversationId?: string;
      externalTaskId?: string;
      awaitingInput?: boolean;
      state?: Record<string, unknown>;
    }
  | {
      type: 'async.task';
      source: string;
      taskId: string;
      status: ExternalRuntimeAsyncTaskStatus;
      detailUrl?: string;
      summary?: string;
      ids?: {
        workflowId?: string;
        runId?: string;
        namespace?: string;
      };
    }
  | {
      /**
       * Safe, user-facing failure reason emitted by the remote agent (for
       * example A2A `FAILED`/`REJECTED` `status.message`). Sanitized and
       * length-capped by the host before surfacing to the browser.
       */
      type: 'error';
      message: string;
    }
  | {
      /**
       * Signals that the remote agent requires per-user authorization (for
       * example A2A `TASK_STATE_AUTH_REQUIRED`). When a local OAuth flow or
       * `authUrl` is available, the host records a structured authorization
       * prompt while preserving `externalTaskId` for resumption.
       */
      type: 'auth.required';
      targetId: string;
      authUrl?: string;
      message?: string;
      /**
       * `false` when this backend cannot run an OAuth flow for `targetId`, so
       * the chat offers no button to authorize. Unset is read as `true`.
       */
      canAuthorize?: boolean;
    };

/**
 * Input passed to {@link AgentRuntime.runTurn} for one user turn.
 *
 * @public
 */
export type AgentRuntimeTurnInput = {
  sessionId: string;
  runId: string;
  agentId: string;
  /** Latest user message for this turn. */
  message: {
    text: string;
    attachments?: readonly {
      id: string;
      mediaType: string;
      bytes: () => Promise<Buffer>;
    }[];
  };
  /** True when no prior assistant response or stored external thread exists. */
  isFirstTurn: boolean;
  /** Permission-checked user and Backstage entity/page context. */
  context: {
    userEntityRef: string;
    sessionEntityRef?: string;
    page?: { path: string; entityRef?: string };
    entitySummary?: string;
    references?: readonly { ref: string; summary: string }[];
    /**
     * Current user's identity-provider access token, supplied ONLY when the
     * agent explicitly enables RFC 8693 token exchange
     * (`auth.type: 'oauth2-token-exchange'`). Omitted for all other agents so
     * raw user tokens are never exposed by default.
     */
    idpToken?: string;
  };
  /** Stored remote thread pointer from earlier turns, if any. */
  thread?: {
    externalConversationId?: string;
    externalTaskId?: string;
    awaitingInput?: boolean;
    state?: Record<string, unknown>;
  };
  /** Agent-level `runtimeOptions` from `app-config`. */
  options?: Readonly<Record<string, unknown>>;
  signal: AbortSignal;
};

/**
 * Pluggable external agent or workflow runtime registered through
 * `aiChatHarnessExtensionPoint.addAgentRuntime`.
 *
 * @public
 */
export interface AgentRuntime {
  /** Runtime identifier referenced by `aiChat.agents.<id>.runtime`. */
  readonly id: string;
  readonly capabilities?: AgentRuntimeCapabilities;
  /**
   * Executes one turn and yields {@link ExternalRuntimeEvent} items.
   * Errors thrown here are logged safely and surfaced to the browser as a
   * fixed generic error message.
   */
  runTurn(input: AgentRuntimeTurnInput): AsyncIterable<ExternalRuntimeEvent>;
  /**
   * Optional best-effort remote cancellation hook invoked when the run's
   * abort signal fires.
   */
  cancel?(input: {
    externalConversationId?: string;
    externalTaskId?: string;
    options?: Readonly<Record<string, unknown>>;
  }): Promise<void>;
}

/**
 * Registration surface for external agent runtimes on
 * {@link AiChatBackendExtensionPoint}.
 *
 * @public
 */
export interface AiChatAgentRuntimes {
  /**
   * Registers an external runtime by `runtime.id`. Cannot override the
   * built-in `harness` runtime or register a duplicate id.
   */
  addAgentRuntime(runtime: AgentRuntime): void;
}
