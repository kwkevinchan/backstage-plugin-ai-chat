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

import { randomUUID } from 'node:crypto';
import type { JSONSchema7 } from 'json-schema';
import type { LanguageModel, ModelMessage as SdkModelMessage } from 'ai';
import { stepCountIs } from 'ai';
import type {
  JsonObject,
  JsonValue,
  ModelChunk,
  ModelClient,
  ModelFailureReason,
  ModelFinishReason,
  ModelInput,
  ModelMessage,
  ModelStreamOptions,
  ReasoningEffort,
  ToolDescriptor,
} from '@kwkevinchan/ai-chat-harness';
import { DEFAULT_MODEL_PROVIDER } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { schemaForModel } from '../../domain/schemaForModel';
import { jsonSchema, streamText } from './aiSdk';
import {
  ModelRequestError,
  requestIdOf,
  retryAfterMsOf,
  toModelRequestError,
} from './errors';

/** The longest function name that OpenAI-compatible servers accept. */
const MAX_TOOL_NAME_LENGTH = 64;
const MAX_CALL_ID_LENGTH = 255;

const ANTHROPIC_THINKING_BUDGETS: Record<ReasoningEffort, number> = {
  low: 2048,
  medium: 8192,
  high: 16384,
};

/**
 * Maps a provider id and reasoning effort level to Vercel AI SDK
 * `providerOptions`. Returns `undefined` when `reasoningEffort` is omitted so
 * default requests are sent without extra provider options.
 */
export function reasoningProviderOptions(
  provider: string,
  reasoningEffort: ReasoningEffort | undefined,
): Record<string, Record<string, JsonValue>> | undefined {
  if (!reasoningEffort) return undefined;
  switch (provider) {
    case 'openai':
      return { openai: { reasoningEffort } };
    case 'azure':
      return {
        azure: { reasoningEffort },
        openai: { reasoningEffort },
      };
    case 'anthropic':
      return {
        anthropic: {
          thinking: {
            type: 'enabled',
            budgetTokens: ANTHROPIC_THINKING_BUDGETS[reasoningEffort],
          },
        },
      };
    case 'google':
      return {
        google: {
          thinkingConfig: {
            thinkingLevel: reasoningEffort,
          },
        },
      };
    case DEFAULT_MODEL_PROVIDER:
    default:
      return { openaiCompatible: { reasoningEffort } };
  }
}

/**
 * The `ModelClient` of the core on the Vercel AI SDK. Tool execution stays
 * in the harness: tools are declared with `jsonSchema` and no `execute`, and
 * `stopWhen` is one step, so `tool-call` chunks are handed back as
 * `ModelChunk` values.
 */
export class AiSdkModelClient implements ModelClient {
  readonly capabilities: ModelClient['capabilities'];

  constructor(
    private readonly model: LanguageModel,
    private readonly deps: {
      provider?: string;
      images: boolean;
      reasoning?: boolean;
      parallelToolCalls?: boolean;
      timeoutMs: number;
      reportUsage: boolean;
    },
  ) {
    this.capabilities = {
      parallelToolCalls: deps.parallelToolCalls ?? false,
      images: deps.images,
      reasoning: deps.reasoning ?? false,
    };
  }

  async *stream(
    input: ModelInput,
    opts: ModelStreamOptions,
  ): AsyncIterable<ModelChunk> {
    const timeout = AbortSignal.timeout(this.deps.timeoutMs);
    const signal = opts.signal
      ? AbortSignal.any([opts.signal, timeout])
      : timeout;
    const names = toolNames(input);
    const toolIdOf = new Map([...names].map(([id, name]) => [name, id]));
    const providerOptions = reasoningProviderOptions(
      this.deps.provider ?? DEFAULT_MODEL_PROVIDER,
      opts.reasoningEffort,
    );

    let emitted = false;
    let sawToolCall = false;
    let finishReason: string | undefined;
    let rawReason: string | undefined;
    let requestId: string | undefined;
    let retryAfterMs: number | undefined;
    const noteHeaders = (
      headers: Record<string, string | undefined> | undefined,
    ) => {
      if (!headers) return;
      requestId = requestId ?? requestIdOf(headers);
      if (retryAfterMs === undefined) retryAfterMs = retryAfterMsOf(headers);
    };
    const fail = (error: unknown): ModelRequestError =>
      toModelRequestError(error, timeout, opts.signal, { emitted });

    try {
      const result = streamText({
        model: this.model,
        system: input.system,
        messages: await toSdkMessages(input, names, opts),
        ...(input.tools.length > 0 && {
          tools: Object.fromEntries(
            input.tools.map(tool => {
              const name = names.get(tool.id) ?? tool.id;
              return [name, toSdkTool(tool)];
            }),
          ),
        }),
        ...(providerOptions && { providerOptions: providerOptions as never }),
        abortSignal: signal,
        maxRetries: 0,
        stopWhen: stepCountIs(1),
        // The SDK default logs the raw error, which can carry the response body.
        onError: () => {},
      });

      for await (const part of result.fullStream) {
        if (opts.signal.aborted || timeout.aborted)
          throw fail(new Error('aborted'));
        switch (part.type) {
          case 'text-delta':
            if (part.text) {
              if (part.text.trim().length > 0) emitted = true;
              yield { type: 'text', text: part.text };
            }
            break;
          case 'reasoning-start':
          case 'reasoning-end':
            if (part.providerMetadata) {
              yield {
                type: 'reasoning',
                text: '',
                providerMetadata: part.providerMetadata as JsonObject,
              };
            }
            break;
          case 'reasoning-delta':
            if (part.text || part.providerMetadata) {
              if ((part.text ?? '').trim().length > 0) emitted = true;
              yield {
                type: 'reasoning',
                text: part.text ?? '',
                ...(part.providerMetadata && {
                  providerMetadata: part.providerMetadata as JsonObject,
                }),
              };
            }
            break;
          case 'tool-call': {
            emitted = true;
            sawToolCall = true;
            const providerMetadata = signatureOf(part.providerMetadata);
            yield {
              type: 'tool_call',
              modelCallId: safeCallId(part.toolCallId),
              toolId: toolIdOf.get(part.toolName) ?? part.toolName,
              input: parseToolInput(part.input),
              ...(providerMetadata && { providerMetadata }),
            };
            break;
          }
          case 'finish-step':
          case 'finish': {
            if (part.type === 'finish-step') {
              noteHeaders(part.response?.headers);
            }
            // The final `finish` part wins over `finish-step`.
            if (part.type === 'finish' || finishReason === undefined) {
              finishReason = part.finishReason;
              rawReason =
                typeof part.rawFinishReason === 'string' &&
                part.rawFinishReason.length > 0
                  ? part.rawFinishReason
                  : undefined;
            }
            if (this.deps.reportUsage === false) break;
            const usage =
              part.type === 'finish-step' ? part.usage : part.totalUsage;
            const reported = usageOf(usage);
            if (reported) yield { type: 'usage', ...reported };
            break;
          }
          case 'error':
            // Thrown here, before a later `finish` reason of `error`, so a
            // stream that closed without a finish stays `interrupted`.
            throw fail(part.error);
          default:
            break;
        }
      }
      if (opts.signal.aborted || timeout.aborted)
        throw fail(new Error('aborted'));
      const failure = finishFailure(finishReason, sawToolCall);
      if (failure) {
        throw new ModelRequestError(finishFailureMessage(failure), {
          reason: failure,
          ...(requestId !== undefined && { requestId }),
          ...(retryAfterMs !== undefined && { retryAfterMs }),
        });
      }
      yield {
        type: 'finish',
        reason: mapFinishReason(finishReason),
        ...(rawReason !== undefined && { rawReason }),
        ...(requestId !== undefined && { requestId }),
      };
    } catch (error) {
      throw fail(error);
    }
  }
}

/**
 * A finish the loop must not treat as a normal stop. `interrupted` and a
 * missing reason mean the stream ended early. `error`, and `tool-calls`
 * with no call, mean the answer could not be read.
 */
function finishFailure(
  reason: string | undefined,
  sawToolCall: boolean,
): ModelFailureReason | undefined {
  if (reason === undefined || reason === 'interrupted') return 'interrupted';
  if (reason === 'error') return 'invalid_response';
  if (reason === 'tool-calls' && !sawToolCall) return 'invalid_response';
  return undefined;
}

function mapFinishReason(reason: string | undefined): ModelFinishReason {
  switch (reason) {
    case 'stop':
      return 'stop';
    case 'length':
      return 'length';
    case 'content-filter':
      return 'content_filter';
    case 'tool-calls':
      return 'tool_calls';
    default:
      return 'other';
  }
}

function finishFailureMessage(reason: ModelFailureReason): string {
  if (reason === 'interrupted') {
    return 'The connection to the model server ended before the answer was complete.';
  }
  return 'The model server sent an answer that could not be read.';
}

/**
 * The part of the metadata of a tool call that the server wants back: the
 * providers with a thought signature. Other providers put data there too (the
 * OpenAI adapter gives item ids and groups of parallel calls), which would
 * change the next request, so it is dropped.
 */
function signatureOf(
  metadata: Record<string, unknown> | undefined,
): JsonObject | undefined {
  const signed = Object.entries(metadata ?? {}).filter(
    ([, value]) =>
      typeof value === 'object' &&
      value !== null &&
      'thoughtSignature' in value,
  );
  return signed.length > 0
    ? (Object.fromEntries(signed) as JsonObject)
    : undefined;
}

function toSdkTool(tool: ToolDescriptor) {
  const { $schema: _ignored, ...parameters } = tool.inputSchema as JSONSchema7;
  return {
    description: tool.description,
    inputSchema: jsonSchema(schemaForModel(parameters) as JSONSchema7),
  };
}

async function toSdkMessages(
  input: ModelInput,
  names: Map<string, string>,
  opts: ModelStreamOptions,
): Promise<SdkModelMessage[]> {
  const messages: SdkModelMessage[] = [];
  // Tool results name the tool of their call: native providers (Gemini, for
  // one) match a result by the function name, not only by the call id.
  const toolOfCall = new Map<string, string>();
  for (const message of input.messages) {
    if (message.role === 'assistant') {
      for (const call of message.toolCalls) {
        toolOfCall.set(call.callId, names.get(call.toolId) ?? call.toolId);
      }
    }
    messages.push(await toSdkMessage(message, names, toolOfCall, opts));
  }
  return messages;
}

async function toSdkMessage(
  message: ModelMessage,
  names: Map<string, string>,
  toolOfCall: Map<string, string>,
  opts: ModelStreamOptions,
): Promise<SdkModelMessage> {
  switch (message.role) {
    case 'user':
      return toUserMessage(message, opts);
    case 'tool':
      return {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: message.callId,
            toolName: toolOfCall.get(message.callId) ?? 'tool',
            output: { type: 'text', value: message.content },
          },
        ],
      };
    case 'assistant': {
      const content: NonNullable<
        Extract<SdkModelMessage, { role: 'assistant' }>['content']
      > = [];
      if (message.reasoning) {
        content.push({
          type: 'reasoning',
          text: message.reasoning.text,
          ...(message.reasoning.providerMetadata && {
            providerOptions: message.reasoning.providerMetadata as never,
          }),
        });
      }
      if (message.content.length > 0) {
        content.push({ type: 'text', text: message.content });
      }
      for (const call of message.toolCalls) {
        content.push({
          type: 'tool-call',
          toolCallId: call.callId,
          toolName: names.get(call.toolId) ?? call.toolId,
          input: call.input,
          ...(call.providerMetadata && {
            providerOptions: call.providerMetadata as never,
          }),
        });
      }
      return { role: 'assistant', content };
    }
    default:
      return message satisfies never;
  }
}

async function toUserMessage(
  message: Extract<ModelMessage, { role: 'user' }>,
  opts: ModelStreamOptions,
): Promise<SdkModelMessage> {
  if (!message.images || message.images.length === 0) {
    return { role: 'user', content: message.content };
  }
  const parts: Array<
    | { type: 'text'; text: string }
    | { type: 'file'; mediaType: string; data: Uint8Array }
  > = [];
  const missing: string[] = [];
  for (const image of message.images) {
    const data = await opts.readImage?.(image);
    if (!data) {
      missing.push(`[image: ${image.name}, not available]`);
      continue;
    }
    parts.push({
      type: 'file',
      mediaType: data.mediaType,
      data: data.bytes,
    });
  }
  const text = [message.content, ...missing]
    .filter(part => part.length > 0)
    .join('\n');
  if (parts.length === 0) {
    return { role: 'user', content: text };
  }
  return {
    role: 'user',
    content: [...(text ? [{ type: 'text' as const, text }] : []), ...parts],
  };
}

function toolNames(input: ModelInput): Map<string, string> {
  const ids = new Set(input.tools.map(tool => tool.id));
  for (const id of input.allToolIds ?? []) ids.add(id);
  for (const message of input.messages) {
    if (message.role === 'assistant') {
      for (const call of message.toolCalls) ids.add(call.toolId);
    }
  }
  const byName = new Set<string>();
  const byId = new Map<string, string>();
  for (const id of [...ids].sort()) {
    const base = id.replace(/[^a-zA-Z0-9_-]/g, '_');
    let name = base.slice(0, MAX_TOOL_NAME_LENGTH);
    for (let n = 2; byName.has(name); n++) {
      const suffix = `_${n}`;
      name = base.slice(0, MAX_TOOL_NAME_LENGTH - suffix.length) + suffix;
    }
    byName.add(name);
    byId.set(id, name);
  }
  return byId;
}

function parseToolInput(value: unknown): JsonValue {
  if (value === undefined || value === null) return {};
  if (typeof value === 'string') {
    if (!value.trim()) return {};
    try {
      return JSON.parse(value) as JsonValue;
    } catch {
      return value;
    }
  }
  return value as JsonValue;
}

function usageOf(usage: {
  inputTokens: number | undefined;
  outputTokens: number | undefined;
  inputTokenDetails?: {
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
  };
  cachedInputTokens?: number;
  raw?: unknown;
}):
  | {
      inputTokens: number;
      outputTokens: number;
      cachedInputTokens?: number;
      cacheWriteTokens?: number;
    }
  | undefined {
  const count = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0;
  if (!count(usage.inputTokens) || !count(usage.outputTokens)) return undefined;
  const read =
    usage.inputTokenDetails?.cacheReadTokens ?? usage.cachedInputTokens;
  const write = usage.inputTokenDetails?.cacheWriteTokens;
  // The AI SDK can fill in a 0 the server never sent, never a positive count.
  const cacheRead = read === 0 && omitsCacheRead(usage.raw) ? undefined : read;
  const cacheWrite =
    write === 0 && omitsCacheWrite(usage.raw) ? undefined : write;
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    ...(count(cacheRead) && { cachedInputTokens: cacheRead }),
    ...(count(cacheWrite) && { cacheWriteTokens: cacheWrite }),
  };
}

/** The usage of a server, in any of the shapes of the built-in providers. */
type RawUsage = {
  prompt_tokens?: unknown;
  prompt_tokens_details?: {
    cached_tokens?: unknown;
    cache_write_tokens?: unknown;
  } | null;
  prompt_cache_hit_tokens?: unknown;
  input_tokens?: unknown;
  input_tokens_details?: {
    cached_tokens?: unknown;
    cache_write_tokens?: unknown;
  } | null;
  cache_read_input_tokens?: unknown;
  cache_creation_input_tokens?: unknown;
  promptTokenCount?: unknown;
  cachedContentTokenCount?: unknown;
};

/**
 * Whether the server said nothing about the tokens it read from its cache. An
 * unknown shape, or none, is not said to leave them out.
 */
function omitsCacheRead(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const raw = value as RawUsage;
  // OpenAI Chat Completions, and DeepSeek. A positive DeepSeek count the SDK
  // did not read is not a 0 either.
  if ('prompt_tokens' in raw) {
    return (
      typeof raw.prompt_tokens_details?.cached_tokens !== 'number' &&
      raw.prompt_cache_hit_tokens !== 0
    );
  }
  // OpenAI Responses (also Azure) and Anthropic.
  if ('input_tokens' in raw) {
    return (
      typeof raw.input_tokens_details?.cached_tokens !== 'number' &&
      typeof raw.cache_read_input_tokens !== 'number'
    );
  }
  // Google.
  if ('promptTokenCount' in raw) {
    return typeof raw.cachedContentTokenCount !== 'number';
  }
  return false;
}

/** As `omitsCacheRead`, for the tokens written to the cache. */
function omitsCacheWrite(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const raw = value as RawUsage;
  if ('input_tokens' in raw) {
    return (
      typeof raw.cache_creation_input_tokens !== 'number' &&
      typeof raw.input_tokens_details?.cache_write_tokens !== 'number'
    );
  }
  if ('prompt_tokens' in raw) {
    return typeof raw.prompt_tokens_details?.cache_write_tokens !== 'number';
  }
  return false;
}

function safeCallId(id: unknown): string {
  return typeof id === 'string' && id && id.length <= MAX_CALL_ID_LENGTH
    ? id
    : `call_${randomUUID()}`;
}
