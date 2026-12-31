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
  ModelCallOutcome,
  ModelCallRecord,
  ModelFailureReason,
  ModelFinishReason,
  RunObserver,
  RunUsage,
  ToolCallRecord,
} from '@kwkevinchan/ai-chat-harness';
import type { DelegationOfflineDegradedReason } from '../domain';
import type {
  Logger,
  MetricAttributes,
  MetricCounter,
  MetricHistogram,
  Metrics,
  MetricUpDownCounter,
} from './ports';

/** A title of a session made by the model (SE-04), as `NameSession` measures it. */
export type TitleCallRecord = {
  sessionId: string;
  runId: string;
  agentId: string;
  modelId: string;
  durationMs: number;
  outcome: ModelCallOutcome;
  errorStatus?: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
};

/**
 * One request inside a model call. A retry is its own record. The duration
 * leaves out the wait for the per-minute limit and the wait before a retry.
 */
export type ModelRequestOutcome =
  | 'ok'
  | 'truncated'
  | 'empty'
  | 'failed'
  | 'cancelled';

export type ModelRequestRecord = {
  sessionId: string;
  /** The run, when the caller had one. */
  runId?: string;
  modelId: string;
  /** 1 for the first attempt. */
  attempt: number;
  durationMs: number;
  /** Time to the first non-whitespace text or reasoning. Absent without one. */
  firstTokenMs?: number;
  outcome: ModelRequestOutcome;
  /** HTTP status as text, such as `429`. Absent when no response arrived. */
  statusCode?: string;
  /** Set only when `outcome` is `failed` and the error carries a fixed reason. */
  errorType?: ModelFailureReason;
  finishReason?: ModelFinishReason;
  /** The server's own finish string. Logged only when it is a short token. */
  rawFinishReason?: string;
  /** The server's request id. Logged only when it is a short token. */
  requestId?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
  /** The wait before the next attempt, only when this request will be retried. */
  retryInMs?: number;
};

/** One turn taken from the rate limit of a model (P-06). */
export type RateLimitWaitRecord = {
  modelId: string;
  waitMs: number;
  outcome: 'acquired' | 'cancelled';
};

/** A run that the host wrote in an end state. */
export type RunEndRecord = {
  sessionId: string;
  runId: string;
  agentId: string;
  status: string;
  endReason?: string;
  usage: RunUsage;
};

/** Bucket boundaries in seconds: from 10 ms to the longest run. */
const SECONDS = [
  0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600,
];

/** Bucket boundaries in tokens. */
const TOKENS = [1, 4, 16, 64, 256, 1024, 4096, 16384, 65536, 262144, 1048576];

/** Bucket boundaries for the steps and the tool calls of a run. */
const COUNTS = [0, 1, 2, 4, 8, 16, 32, 64, 128];

/**
 * A finish string or a request id copied from the server. Anything else,
 * including a body or a URL, stays out of the log.
 */
const SERVER_TOKEN = /^[A-Za-z0-9_.:-]{1,64}$/;

function serverToken(value: string | undefined): string | undefined {
  return value !== undefined && SERVER_TOKEN.test(value) ? value : undefined;
}

const CONTEXT_PARTS = [
  'system',
  'context',
  'tools',
  'summary',
  'history',
  'images',
] as const;

/**
 * Turns the measurements of the loop and of the host into logs and metrics
 * (O-01). A record holds numbers, ids and fixed words only, and this class
 * copies the fields it knows one by one, so nothing else reaches a log line.
 * The metrics have no session, run, call or user among their attributes: those
 * are in the log lines, where a run can be followed.
 *
 * A failure of the logger or of the metrics is caught and logged once: a
 * measurement never changes a run.
 */
export class RunTelemetry implements RunObserver {
  private readonly modelDuration: MetricHistogram;
  private readonly modelTokens: MetricHistogram;
  private readonly contextTokens: MetricHistogram;
  private readonly providerResults: MetricCounter;
  private readonly toolCalls: MetricCounter;
  private readonly toolDuration: MetricHistogram;
  private readonly rateLimitWait: MetricHistogram;
  private readonly requestDuration: MetricHistogram;
  private readonly requestFirstToken: MetricHistogram;
  private readonly runDuration: MetricHistogram;
  private readonly runSteps: MetricHistogram;
  private readonly runToolCalls: MetricHistogram;
  private readonly activeRuns: MetricUpDownCounter;
  private readonly refusedRuns: MetricCounter;
  private readonly notificationsSent: MetricCounter;
  private readonly storageOperations: MetricCounter;
  private readonly sessionsExpired: MetricCounter;
  private readonly offlineAuthDegradations: MetricCounter;
  private readonly loggedToolLoadingModels = new Set<string>();
  private failed = false;

  constructor(metrics: Metrics, private readonly logger: Logger) {
    this.modelDuration = metrics.histogram('ai_chat.model.duration', {
      description:
        'Duration of the model calls of the AI chat, including rate-limit waits, retries, and the waits between retries',
      unit: 's',
      buckets: SECONDS,
    });
    this.modelTokens = metrics.histogram('ai_chat.model.tokens', {
      description: 'Tokens the model server reported for one model call',
      unit: '{token}',
      buckets: TOKENS,
    });
    this.contextTokens = metrics.histogram('ai_chat.context.tokens', {
      description: 'Estimated size of the input of one step, by part',
      unit: '{token}',
      buckets: TOKENS,
    });
    this.providerResults = metrics.counter('ai_chat.context_provider.results', {
      description: 'Results of the context providers, one per step',
      unit: '{result}',
    });
    this.toolCalls = metrics.counter('ai_chat.tool.calls', {
      description: 'Tool calls of the AI chat, by result',
      unit: '{call}',
    });
    this.toolDuration = metrics.histogram('ai_chat.tool.duration', {
      description: 'Duration of the tool calls that ran',
      unit: 's',
      buckets: SECONDS,
    });
    this.rateLimitWait = metrics.histogram('ai_chat.model.rate_limit.wait', {
      description: 'Wait for the rate limit of a model before a call',
      unit: 's',
      buckets: SECONDS,
    });
    this.requestDuration = metrics.histogram('ai_chat.model.request.duration', {
      description:
        'Duration of one model request, excluding the rate-limit wait and the wait between retries',
      unit: 's',
      buckets: SECONDS,
    });
    this.requestFirstToken = metrics.histogram(
      'ai_chat.model.request.first_token',
      {
        description:
          'Time from sending one model request to the first non-whitespace text or reasoning',
        unit: 's',
        buckets: SECONDS,
      },
    );
    this.runDuration = metrics.histogram('ai_chat.run.duration', {
      description: 'Working time of a run, without the wait for approvals',
      unit: 's',
      buckets: SECONDS,
    });
    this.runSteps = metrics.histogram('ai_chat.run.steps', {
      description: 'Steps of a run',
      unit: '{step}',
      buckets: COUNTS,
    });
    this.runToolCalls = metrics.histogram('ai_chat.run.tool_calls', {
      description: 'Tool calls of a run',
      unit: '{call}',
      buckets: COUNTS,
    });
    this.activeRuns = metrics.upDownCounter('ai_chat.run.active', {
      description:
        'Runs that hold a place on this backend (concurrentRunsLimit): starting or running',
      unit: '{run}',
    });
    this.refusedRuns = metrics.counter('ai_chat.run.refused', {
      description:
        'Runs this backend refused because every place of concurrentRunsLimit was taken',
      unit: '{run}',
    });
    this.notificationsSent = metrics.counter('ai_chat.notification.sent', {
      description: 'Expired-run notifications sent, by result and reason',
      unit: '{notification}',
    });
    this.storageOperations = metrics.counter('ai_chat.storage.operations', {
      description:
        'Object storage operations of the AI chat, by store, operation and result',
      unit: '{operation}',
    });
    this.sessionsExpired = metrics.counter('ai_chat.session.expired', {
      description:
        'Expired sessions processed by retention, by whether they were kept and result',
      unit: '{session}',
    });
    this.offlineAuthDegradations = metrics.counter(
      'ai_chat.delegation.offline_auth_degraded',
      {
        description:
          'Delegation sign-ins whose refresh token was not confirmed as an offline token',
        unit: '{sign_in}',
      },
    );
  }

  /** A delegation sign-in returned no confirmed offline token. */
  offlineAuthDegraded(reason: DelegationOfflineDegradedReason): void {
    this.safely(() => this.offlineAuthDegradations.add(1, { reason }));
  }

  /** A place for a run on this backend was taken (1) or given back (-1). */
  runPlace(change: 1 | -1): void {
    this.safely(() => this.activeRuns.add(change, {}));
  }

  /** A run was refused: every place of this backend was taken. */
  runRefused(): void {
    this.safely(() => this.refusedRuns.add(1, {}));
  }

  /** An expired-run notification finished, failed, or timed out at shutdown. */
  notificationSent(
    reason: 'lease_expired' | 'approval_timeout' | 'shutdown',
    result: 'ok' | 'failed' | 'timeout',
  ): void {
    this.safely(() => this.notificationsSent.add(1, { result, reason }));
  }

  /** One operation against an object store (images or expired sessions). */
  storageOperation(
    store: 's3',
    op: 'put' | 'get' | 'delete' | 'copy',
    result: 'ok' | 'failed',
  ): void {
    this.safely(() => this.storageOperations.add(1, { store, op, result }));
  }

  /** One expired session processed by retention, kept in object storage or not. */
  sessionExpired(kept: boolean, result: 'ok' | 'failed'): void {
    this.safely(() => this.sessionsExpired.add(1, { kept, result }));
  }

  modelCall(record: ModelCallRecord): void {
    this.safely(() => {
      const { context, toolLoading } = record;
      const toolLoadingFields = toolLoading
        ? {
            directoryCount: toolLoading.directoryCount,
            nativeCount: toolLoading.nativeCount,
            revealedCount: toolLoading.revealedCount,
            evictedCount: toolLoading.evictedCount,
            estimatedSavedTokens: toolLoading.estimatedSavedTokens,
          }
        : undefined;
      this.logger.info('Model call', {
        sessionId: record.sessionId,
        runId: record.runId,
        agentId: record.agentId,
        ...(record.modelId !== undefined && { modelId: record.modelId }),
        purpose: record.purpose,
        step: record.step,
        durationMs: record.durationMs,
        outcome: record.outcome,
        ...(record.finishReason !== undefined && {
          finishReason: record.finishReason,
        }),
        ...(record.errorStatus !== undefined && {
          errorStatus: record.errorStatus,
        }),
        ...tokensOf(record),
        toolCallsRequested: record.toolCallsRequested,
        context: {
          estimatedTokens: context.estimatedTokens,
          budgetTokens: context.budgetTokens,
          parts: Object.fromEntries(
            CONTEXT_PARTS.map(part => [part, context.parts[part]]),
          ),
          messages: context.messages,
          images: context.images,
          tools: context.tools,
          summarized: context.summarized,
          trimmed: [...context.trimmed],
        },
        ...(toolLoadingFields && { toolLoading: toolLoadingFields }),
        ...(record.providers && {
          providers: record.providers.map(p => ({
            id: p.id,
            status: p.status,
            chars: p.chars,
          })),
        }),
      });
      if (toolLoadingFields) {
        const modelKey = record.modelId ?? 'default';
        if (!this.loggedToolLoadingModels.has(modelKey)) {
          this.loggedToolLoadingModels.add(modelKey);
          this.logger.info('Tool loading directory active', {
            agentId: record.agentId,
            ...(record.modelId !== undefined && { modelId: record.modelId }),
            ...toolLoadingFields,
          });
        }
        if (toolLoadingFields.evictedCount > 0) {
          this.logger.info('Revealed tools evicted', {
            sessionId: record.sessionId,
            runId: record.runId,
            agentId: record.agentId,
            ...(record.modelId !== undefined && { modelId: record.modelId }),
            step: record.step,
            revealedCount: toolLoadingFields.revealedCount,
            evictedCount: toolLoadingFields.evictedCount,
          });
        }
      }
      const model = {
        agent: record.agentId,
        ...(record.modelId !== undefined && { model: record.modelId }),
        purpose: record.purpose,
      };
      this.modelDuration.record(record.durationMs / 1000, {
        ...model,
        outcome: record.outcome,
      });
      this.recordTokens(record, model);
      if (record.purpose === 'step') {
        this.contextTokens.record(context.estimatedTokens, {
          agent: record.agentId,
          part: 'total',
        });
        for (const part of CONTEXT_PARTS) {
          this.contextTokens.record(context.parts[part], {
            agent: record.agentId,
            part,
          });
        }
      }
      for (const provider of record.providers ?? []) {
        this.providerResults.add(1, {
          agent: record.agentId,
          provider: provider.id,
          status: provider.status,
        });
      }
    });
  }

  toolCall(record: ToolCallRecord): void {
    this.safely(() => {
      this.logger.info('Tool call', {
        sessionId: record.sessionId,
        runId: record.runId,
        agentId: record.agentId,
        step: record.step,
        position: record.position,
        callId: record.callId,
        toolId: record.toolId,
        readOnly: record.readOnly,
        status: record.status,
        ...(record.reason !== undefined && { reason: record.reason }),
        ...(record.durationMs !== undefined && {
          durationMs: record.durationMs,
        }),
        ...(record.truncated !== undefined && { truncated: record.truncated }),
      });
      this.toolCalls.add(1, {
        agent: record.agentId,
        tool: record.toolId,
        status: record.status,
        ...(record.reason !== undefined && { reason: record.reason }),
      });
      if (record.durationMs !== undefined) {
        this.toolDuration.record(record.durationMs / 1000, {
          agent: record.agentId,
          tool: record.toolId,
          status: record.status,
        });
      }
    });
  }

  titleCall(record: TitleCallRecord): void {
    this.safely(() => {
      this.logger.info('Model call', {
        sessionId: record.sessionId,
        runId: record.runId,
        agentId: record.agentId,
        modelId: record.modelId,
        purpose: 'title',
        durationMs: record.durationMs,
        outcome: record.outcome,
        ...(record.errorStatus !== undefined && {
          errorStatus: record.errorStatus,
        }),
        ...tokensOf(record),
      });
      const model = {
        agent: record.agentId,
        model: record.modelId,
        purpose: 'title',
      };
      this.modelDuration.record(record.durationMs / 1000, {
        ...model,
        outcome: record.outcome,
      });
      this.recordTokens(record, model);
    });
  }

  /**
   * One request. Info when it succeeded or was cancelled, warn when it failed.
   * A cancelled request is not a failure of the model.
   */
  modelRequest(record: ModelRequestRecord): void {
    this.safely(() => {
      const rawFinishReason = serverToken(record.rawFinishReason);
      const requestId = serverToken(record.requestId);
      const fields = {
        sessionId: record.sessionId,
        ...(record.runId ? { runId: record.runId } : {}),
        modelId: record.modelId,
        attempt: record.attempt,
        durationMs: record.durationMs,
        ...(record.firstTokenMs !== undefined && {
          firstTokenMs: record.firstTokenMs,
        }),
        outcome: record.outcome,
        ...(record.statusCode !== undefined && {
          statusCode: record.statusCode,
        }),
        ...(record.outcome === 'failed' &&
          record.errorType !== undefined && { errorType: record.errorType }),
        ...(record.finishReason !== undefined && {
          finishReason: record.finishReason,
        }),
        ...(rawFinishReason !== undefined && { rawFinishReason }),
        ...(requestId !== undefined && { requestId }),
        ...(record.inputTokens !== undefined && {
          inputTokens: record.inputTokens,
        }),
        ...(record.outputTokens !== undefined && {
          outputTokens: record.outputTokens,
        }),
        ...(record.cachedInputTokens !== undefined && {
          cachedInputTokens: record.cachedInputTokens,
        }),
        ...(record.cacheWriteTokens !== undefined && {
          cacheWriteTokens: record.cacheWriteTokens,
        }),
        ...(record.retryInMs !== undefined && { retryInMs: record.retryInMs }),
      };
      if (record.outcome === 'failed')
        this.logger.warn('Model request', fields);
      else this.logger.info('Model request', fields);
      this.requestDuration.record(record.durationMs / 1000, {
        model: record.modelId,
        outcome: record.outcome,
        ...(record.statusCode !== undefined && {
          status_code: record.statusCode,
        }),
        ...(record.outcome === 'failed' &&
          record.errorType !== undefined && { error_type: record.errorType }),
        ...(record.finishReason !== undefined && {
          finish_reason: record.finishReason,
        }),
        retry: record.attempt > 1 ? 'true' : 'false',
      });
      if (record.firstTokenMs !== undefined) {
        this.requestFirstToken.record(record.firstTokenMs / 1000, {
          model: record.modelId,
        });
      }
    });
  }

  rateLimitWaited(record: RateLimitWaitRecord): void {
    this.safely(() => {
      this.rateLimitWait.record(record.waitMs / 1000, {
        model: record.modelId,
        outcome: record.outcome,
      });
    });
  }

  runEnded(record: RunEndRecord): void {
    this.safely(() => {
      const { usage } = record;
      this.logger.info('Run ended', {
        sessionId: record.sessionId,
        runId: record.runId,
        agentId: record.agentId,
        status: record.status,
        ...(record.endReason !== undefined && { endReason: record.endReason }),
        stepsUsed: usage.stepsUsed,
        toolCallsUsed: usage.toolCallsUsed,
        elapsedSeconds: usage.elapsedSeconds,
      });
      const run = { agent: record.agentId, status: record.status };
      this.runDuration.record(usage.elapsedSeconds, {
        ...run,
        ...(record.endReason !== undefined && {
          end_reason: record.endReason,
        }),
      });
      this.runSteps.record(usage.stepsUsed, run);
      this.runToolCalls.record(usage.toolCallsUsed, run);
    });
  }

  private recordTokens(record: TokenCounts, model: MetricAttributes): void {
    if (record.inputTokens !== undefined) {
      this.modelTokens.record(record.inputTokens, { ...model, type: 'input' });
    }
    if (record.outputTokens !== undefined) {
      this.modelTokens.record(record.outputTokens, {
        ...model,
        type: 'output',
      });
    }
    // Both are parts of `input`, not tokens beside it.
    if (record.cachedInputTokens !== undefined) {
      this.modelTokens.record(record.cachedInputTokens, {
        ...model,
        type: 'cache_read',
      });
    }
    if (record.cacheWriteTokens !== undefined) {
      this.modelTokens.record(record.cacheWriteTokens, {
        ...model,
        type: 'cache_write',
      });
    }
  }

  private safely(measure: () => void): void {
    try {
      measure();
    } catch (error) {
      if (this.failed) return;
      this.failed = true;
      try {
        this.logger.warn('Could not record a measurement of the AI chat', {
          errorName: error instanceof Error ? error.name : typeof error,
        });
      } catch {
        // The logger is what failed: there is nowhere to say so.
      }
    }
  }
}

type TokenCounts = {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
};

function tokensOf(record: TokenCounts) {
  return {
    ...(record.inputTokens !== undefined && {
      inputTokens: record.inputTokens,
    }),
    ...(record.outputTokens !== undefined && {
      outputTokens: record.outputTokens,
    }),
    ...(record.cachedInputTokens !== undefined && {
      cachedInputTokens: record.cachedInputTokens,
    }),
    ...(record.cacheWriteTokens !== undefined && {
      cacheWriteTokens: record.cacheWriteTokens,
    }),
  };
}
