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
  JsonObject,
  ModelClient,
  ModelInput,
  ReasoningEffort,
} from '@kwkevinchan/ai-chat-harness';
import type {
  ExecutionPlan,
  ExecutionPlanBrief,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import {
  sanitizeAndClampPlan,
  type ExecutionPlanDraftInput,
  type RawExecutionPlanDraft,
} from '../../domain/delegationPlan';
import { supportedReasoningEffort } from '../models';

/** Default timeout for a standalone plan-drafting model call (ms). */
export const DEFAULT_PLAN_DRAFT_TIMEOUT_MS = 20_000;

const DRAFT_SYSTEM_PROMPT = [
  'You draft a minimal JSON execution plan for a background delegated run.',
  'Use ONLY the single user request below, the administrator upper-bound template, and the listed available tools.',
  'Never assume tools that are not listed. Put write or approval-gated tools that must run unattended into directWriteTools.',
  'Each step may optionally specify kind ("agent" or "workflow"), entityRef, requiresApproval (boolean), instructions, role ("researcher" or "coder"), repo, baseBranch, verifyCommands, verifyCwd, or input.',
  'Reply with a single JSON object only (no prose) matching:',
  '{"goal":"string","workspaceId":"optional-id","steps":[{"id":"step-1","title":"string","dod":"string","kind":"agent","entityRef":"optional-ref","requiresApproval":false,"instructions":"optional"}],"allowedTools":["toolId"],"directWriteTools":["toolId"],"budget":{"maxTotalTokens":10000,"maxToolCalls":10,"maxSteps":3,"maxWallClockSeconds":1800},"ttlSeconds":3600}',
].join('\n');

/**
 * Builds the isolated `ModelInput` for drafting a delegated execution plan.
 *
 * Accepts ONLY the single-turn user text, administrator upper-bound template,
 * denyEntities, and sanitized available tool metadata (no history items, tool
 * outputs, context providers, attachments, or remote MCP descriptions).
 * `systemPrompt` replaces the built-in system prompt.
 */
export function buildDraftModelInput(
  input: ExecutionPlanDraftInput,
  systemPrompt: string = DRAFT_SYSTEM_PROMPT,
): ModelInput {
  const maxSteps = Math.min(
    10,
    input.maxStepsPerChain,
    input.upperBound.budget.maxSteps,
  );
  const toolsSummary = input.availableTools.map(tool => ({
    id: tool.id,
    readOnly: tool.readOnly,
    ...(tool.category ? { category: tool.category } : {}),
    ...(tool.adminSummary ? { summary: tool.adminSummary } : {}),
  }));
  const payload = {
    userRequest: input.userTurnText,
    ...(input.sessionEntityRef
      ? { sessionEntityRef: input.sessionEntityRef }
      : {}),
    ...(input.denyEntities && input.denyEntities.length > 0
      ? { denyEntities: [...input.denyEntities] }
      : {}),
    upperBound: {
      allowedTools: [...input.upperBound.allowedTools],
      directWriteTools: [...input.upperBound.directWriteTools],
      maxPlanTtlSeconds: input.upperBound.maxPlanTtlSeconds,
      budget: {
        ...input.upperBound.budget,
        maxSteps,
      },
    },
    availableTools: toolsSummary,
  };
  return {
    system: systemPrompt,
    messages: [{ role: 'user', content: JSON.stringify(payload) }],
    tools: [],
  };
}

/**
 * Parses a raw JSON draft response (with optional Markdown code fences) into a
 * `RawExecutionPlanDraft` before server-side sanitization and clamping.
 */
export function parseRawExecutionPlanDraft(
  text: string,
): RawExecutionPlanDraft {
  const trimmed = text.trim();
  const unwrapped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  const parsed: unknown = JSON.parse(unwrapped);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Draft model output must be a JSON object');
  }
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.goal !== 'string') {
    throw new Error('Draft model output is missing string field "goal"');
  }
  if (!Array.isArray(obj.steps)) {
    throw new Error('Draft model output is missing array field "steps"');
  }
  const steps = obj.steps
    .filter(
      (s): s is Record<string, unknown> =>
        Boolean(s) && typeof s === 'object' && !Array.isArray(s),
    )
    .map(s => ({
      ...(typeof s.id === 'string' ? { id: s.id } : {}),
      title: typeof s.title === 'string' ? s.title : '',
      dod: typeof s.dod === 'string' ? s.dod : '',
      ...(s.kind === 'agent' || s.kind === 'workflow'
        ? { kind: s.kind as 'agent' | 'workflow' }
        : {}),
      ...(typeof s.entityRef === 'string' ? { entityRef: s.entityRef } : {}),
      ...(typeof s.requiresApproval === 'boolean'
        ? { requiresApproval: s.requiresApproval }
        : {}),
      ...(typeof s.instructions === 'string'
        ? { instructions: s.instructions }
        : {}),
      ...(s.role === 'researcher' || s.role === 'coder'
        ? { role: s.role as 'researcher' | 'coder' }
        : {}),
      ...(typeof s.repo === 'string' ? { repo: s.repo } : {}),
      ...(typeof s.baseBranch === 'string' ? { baseBranch: s.baseBranch } : {}),
      ...(Array.isArray(s.verifyCommands)
        ? {
            verifyCommands: s.verifyCommands.filter(
              (c): c is string => typeof c === 'string',
            ),
          }
        : {}),
      ...(typeof s.verifyCwd === 'string' ? { verifyCwd: s.verifyCwd } : {}),
      ...(s.input && typeof s.input === 'object' && !Array.isArray(s.input)
        ? { input: s.input as JsonObject }
        : {}),
    }));
  const allowedTools = Array.isArray(obj.allowedTools)
    ? obj.allowedTools.filter((t): t is string => typeof t === 'string')
    : [];
  const directWriteTools = Array.isArray(obj.directWriteTools)
    ? obj.directWriteTools.filter((t): t is string => typeof t === 'string')
    : [];
  const rawBudget =
    obj.budget && typeof obj.budget === 'object' && !Array.isArray(obj.budget)
      ? (obj.budget as Record<string, unknown>)
      : undefined;
  const budget = rawBudget
    ? {
        ...(typeof rawBudget.maxTotalTokens === 'number'
          ? { maxTotalTokens: rawBudget.maxTotalTokens }
          : {}),
        ...(typeof rawBudget.maxToolCalls === 'number'
          ? { maxToolCalls: rawBudget.maxToolCalls }
          : {}),
        ...(typeof rawBudget.maxSteps === 'number'
          ? { maxSteps: rawBudget.maxSteps }
          : {}),
        ...(typeof rawBudget.maxWallClockSeconds === 'number'
          ? { maxWallClockSeconds: rawBudget.maxWallClockSeconds }
          : {}),
      }
    : undefined;
  const ttlSeconds =
    typeof obj.ttlSeconds === 'number' ? obj.ttlSeconds : undefined;
  const workspaceId =
    typeof obj.workspaceId === 'string' && obj.workspaceId.trim()
      ? obj.workspaceId.trim()
      : undefined;
  return {
    goal: obj.goal,
    ...(workspaceId ? { workspaceId } : {}),
    steps,
    allowedTools,
    directWriteTools,
    ...(budget ? { budget } : {}),
    ...(ttlSeconds !== undefined ? { ttlSeconds } : {}),
  };
}

/** What an administrator may change about the drafting call. */
export type DraftExecutionPlanOptions = {
  timeoutMs?: number;
  /** Replaces the built-in system prompt. */
  systemPrompt?: string;
  /** Sent only to a model that supports reasoning effort. */
  reasoningEffort?: ReasoningEffort;
};

/**
 * Isolated single-turn execution plan drafter. Calls the model with strictly
 * isolated input (no history, tool outputs, or context providers) and always
 * applies administrator `deny`, `denyEntities`, D-06 `policy: deny`, and
 * `upperBound` clamping before returning the plan.
 */
export class DraftExecutionPlan {
  private readonly timeoutMs: number;

  constructor(private readonly options: DraftExecutionPlanOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_PLAN_DRAFT_TIMEOUT_MS;
  }

  async execute(args: {
    input: ExecutionPlanDraftInput;
    model: ModelClient;
    sessionId: string;
    delegationDeny: readonly string[];
    denyEntities?: readonly string[];
    policyDeniedToolIds: ReadonlySet<string>;
    brief?: ExecutionPlanBrief;
    signal?: AbortSignal;
  }): Promise<ExecutionPlan> {
    const modelInput = buildDraftModelInput(
      args.input,
      this.options.systemPrompt,
    );
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const signal = args.signal
      ? AbortSignal.any([args.signal, timeout])
      : timeout;

    let text = '';
    for await (const chunk of args.model.stream(modelInput, {
      signal,
      sessionId: args.sessionId,
      ...supportedReasoningEffort(args.model, this.options.reasoningEffort),
    })) {
      if (signal.aborted) break;
      if (chunk.type === 'text') {
        text += chunk.text;
      }
    }

    if (timeout.aborted) {
      throw new Error('Execution plan drafting timed out');
    }
    if (signal.aborted) {
      throw new Error('Execution plan drafting was aborted');
    }

    const rawDraft = parseRawExecutionPlanDraft(text);
    return sanitizeAndClampPlan(rawDraft, {
      upperBound: args.input.upperBound,
      availableTools: args.input.availableTools,
      delegationDeny: args.delegationDeny,
      denyEntities: args.denyEntities ?? args.input.denyEntities,
      policyDeniedToolIds: args.policyDeniedToolIds,
      maxStepsPerChain: args.input.maxStepsPerChain,
      defaultPlanTtlSeconds: args.input.defaultPlanTtlSeconds,
      brief: args.brief,
    });
  }
}
