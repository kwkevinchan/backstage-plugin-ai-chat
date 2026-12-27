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
  Clock,
  HarnessEvent,
  IdGenerator,
  ItemLog,
  JsonValue,
  RunFence,
} from '@kwkevinchan/ai-chat-harness';
import {
  ASYNC_TASK_CONTRACT_VERSION,
  ASYNC_TASK_KIND,
  type AsyncTaskSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { ExternalRuntimeEvent } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import { cleanAttachmentName, DEFAULT_IMAGE_LIMITS } from '../../domain';
import type { AttachmentStore } from '../ports';
import {
  REDACTION_FAILED_MESSAGE,
  sanitizeOutput,
  toJsonObject,
  type ExternalOutputSettings,
} from './sanitizeOutput';
import type { ThreadPointer } from './threadPointer';

const MAX_EXTERNAL_ERROR_CHARS = 500;
const MAX_BINARY_ARTIFACT_BYTES = DEFAULT_IMAGE_LIMITS.maxBytes;
const UNSAFE_INLINE_MEDIA_TYPES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
]);

function safeBinaryMediaType(raw: string | undefined): string {
  const base = (raw ?? '').split(';')[0].trim().toLowerCase();
  if (
    !base ||
    !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(base) ||
    UNSAFE_INLINE_MEDIA_TYPES.has(base)
  ) {
    return 'application/octet-stream';
  }
  return base;
}

/**
 * Scrubs inline credential patterns (`Bearer ...`, `Basic ...`,
 * `api_key=...`, `token=...`, `secret=...`, `password=...`) from a remote
 * error message before surfacing it to the browser.
 */
function scrubInlineSecrets(text: string): string {
  return text
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [REDACTED]')
    .replace(
      /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password)\s*([:=])\s*([^\s,;'"`]{4,})/gi,
      '$1$2[REDACTED]',
    );
}

type EventOf<T extends ExternalRuntimeEvent['type']> = Extract<
  ExternalRuntimeEvent,
  { type: T }
>;

/** Text that is still coming in. It is one item once the turn is over. */
type Draft = {
  kind: 'agent_message' | 'reasoning';
  draftId?: string;
  buffer: string;
};

/**
 * Writes what an external runtime reports in one turn to the log, and gives
 * the events that the subscribers of the run get for it.
 */
export class TurnRecorder {
  private readonly text: Draft = { kind: 'agent_message', buffer: '' };
  private readonly reasoning: Draft = { kind: 'reasoning', buffer: '' };
  private readonly startedToolCalls = new Set<string>();
  private toolPosition = 0;
  /** Whether an item of this turn says that the message of the user was read. */
  private readMarked = false;
  private lastArtifactSummary: string | undefined;

  constructor(
    private readonly deps: {
      items: ItemLog;
      ids: IdGenerator;
      clock: Clock;
      attachments?: AttachmentStore;
      toolOutput?: ExternalOutputSettings;
    },
    private readonly turn: {
      sessionId: string;
      ownerRef?: string;
      runtimeId: string;
      fence: RunFence;
      readUpToSeq: number;
    },
    private readonly thread: ThreadPointer,
  ) {}

  /**
   * `asyncTaskHandoff`: the runtime handed the work to a task, so the turn is over.
   * `errorMessage`: the runtime reported a terminal remote error reason (already
   * sanitized and length-capped). Empty string falls back to the generic host error.
   */
  async record(event: ExternalRuntimeEvent): Promise<{
    events: HarnessEvent[];
    asyncTaskHandoff?: boolean;
    errorMessage?: string;
  }> {
    switch (event.type) {
      case 'text.delta':
        return { events: this.append(this.text, event.text) };
      case 'reasoning.delta':
        return { events: this.append(this.reasoning, event.text) };
      case 'tool.progress':
        return { events: await this.toolProgress(event) };
      case 'artifact':
        return { events: await this.artifact(event) };
      case 'thread.state':
        this.thread.update(event);
        return { events: [] };
      case 'async.task':
        return {
          events: await this.asyncTask(event),
          asyncTaskHandoff: true,
        };
      case 'error':
        return {
          events: [],
          errorMessage: this.sanitizeErrorMessage(event.message),
        };
      case 'auth.required':
        return {
          events: await this.authRequired(event),
        };
      default:
        return { events: [] };
    }
  }

  private sanitizeErrorMessage(raw: string): string {
    const sanitized = sanitizeOutput(
      `${this.turn.runtimeId}:error`,
      raw,
      this.deps.toolOutput,
    );
    if (sanitized.failed || typeof sanitized.output !== 'string') {
      return '';
    }
    const scrubbed = scrubInlineSecrets(sanitized.output).trim();
    if (!scrubbed) return '';
    if (scrubbed.length <= MAX_EXTERNAL_ERROR_CHARS) {
      return scrubbed;
    }
    return `${scrubbed.slice(0, MAX_EXTERNAL_ERROR_CHARS)}…`;
  }

  /**
   * Writes the text that came in. Returns `false` when the turn left nothing
   * that answers the message of the user.
   */
  async *finish(): AsyncGenerator<HarnessEvent, boolean, void> {
    yield* this.flush(this.reasoning);
    yield* this.flush(this.text);
    if (this.readMarked || this.turn.readUpToSeq === 0) return true;
    if (this.lastArtifactSummary === undefined) return false;
    yield* this.flush({
      kind: 'agent_message',
      buffer: this.lastArtifactSummary,
    });
    return true;
  }

  /** A tool of the runtime is shown as a read-only call; nothing runs here. */
  private async toolProgress(
    event: EventOf<'tool.progress'>,
  ): Promise<HarnessEvent[]> {
    const out: HarnessEvent[] = [];
    const callId = event.callId || this.deps.ids.next();
    if (!this.startedToolCalls.has(callId)) {
      this.startedToolCalls.add(callId);
      const input = toJsonObject(event.input);
      const [callItem] = await this.deps.items.append(
        this.turn.sessionId,
        [
          {
            kind: 'tool_call',
            callId,
            toolId: event.toolName,
            input,
            schemaHash: '',
            readOnly: true,
            policy: 'allow',
            step: 1,
            position: this.nextToolPosition(),
            readUpToSeq: this.turn.readUpToSeq,
          },
        ],
        this.turn.fence,
      );
      this.readMarked = true;
      out.push({
        type: 'item.started',
        draftId: callId,
        kind: 'tool_call',
      });
      out.push({ type: 'item.completed', draftId: callId, item: callItem });
    }
    if (event.status === 'completed' || event.status === 'failed') {
      const sanitized = sanitizeOutput(
        event.toolName,
        event.output,
        this.deps.toolOutput,
      );
      const [resultItem] = await this.deps.items.append(
        this.turn.sessionId,
        [
          {
            kind: 'tool_result',
            callId,
            status:
              event.status === 'failed' || sanitized.failed ? 'error' : 'ok',
            ...(sanitized.output !== undefined && {
              output: sanitized.output,
            }),
            ...(sanitized.truncated && { truncated: true }),
            ...(sanitized.message !== undefined && {
              message: sanitized.message,
            }),
          },
        ],
        this.turn.fence,
      );
      out.push({ type: 'item.completed', item: resultItem });
    }
    return out;
  }

  /**
   * Records an artifact. Binary artifacts with `bytes` within the size cap are
   * persisted in `AttachmentStore` (never raw base64 in `items`) and exposed as
   * an `ai-chat.artifact` tool result so the UI can preview or download them
   * through the permission-checked attachment endpoint. Text/JSON artifacts or
   * binary artifacts without `AttachmentStore` fall back to a sanitized note.
   */
  private async artifact(event: EventOf<'artifact'>): Promise<HarnessEvent[]> {
    if (
      event.bytes instanceof Uint8Array &&
      event.bytes.byteLength > 0 &&
      event.bytes.byteLength <= MAX_BINARY_ARTIFACT_BYTES &&
      this.deps.attachments
    ) {
      const rawName =
        event.name ??
        (event.data &&
        typeof event.data === 'object' &&
        typeof (event.data as { filename?: unknown }).filename === 'string'
          ? (event.data as { filename: string }).filename
          : undefined) ??
        'artifact';
      const safeName = cleanAttachmentName(rawName) ?? 'artifact';
      const safeType = safeBinaryMediaType(event.mimeType);
      try {
        const meta = await this.deps.attachments.put({
          sessionId: this.turn.sessionId,
          ownerRef: this.turn.ownerRef ?? 'user:default/unknown',
          mediaType: safeType,
          name: safeName,
          bytes: event.bytes,
          maxPending: 0,
          usedSeq: Math.max(1, this.turn.readUpToSeq),
        });
        const callId = this.deps.ids.next();
        const toolId = `${this.turn.runtimeId}:artifact`;
        const payload: Record<string, JsonValue> = {
          version: 1,
          kind: 'ai-chat.artifact',
          sessionId: this.turn.sessionId,
          attachmentId: meta.id,
          name: meta.name,
          mediaType: meta.mediaType,
          size: meta.size,
        };
        const [callItem, resultItem] = await this.deps.items.append(
          this.turn.sessionId,
          [
            {
              kind: 'tool_call',
              callId,
              toolId,
              input: {
                name: meta.name,
                mediaType: meta.mediaType,
                size: meta.size,
              },
              schemaHash: '',
              readOnly: true,
              policy: 'allow',
              step: 1,
              position: this.nextToolPosition(),
              readUpToSeq: this.turn.readUpToSeq,
            },
            {
              kind: 'tool_result',
              callId,
              status: 'ok',
              output: payload,
            },
          ],
          this.turn.fence,
        );
        this.readMarked = true;
        return [
          { type: 'item.started', draftId: callId, kind: 'tool_call' },
          { type: 'item.completed', draftId: callId, item: callItem },
          { type: 'item.completed', item: resultItem },
        ];
      } catch {
        // Fall through to summary note when AttachmentStore cannot persist the bytes.
      }
    }

    const out: HarnessEvent[] = [];
    const sanitized = sanitizeOutput(
      `${this.turn.runtimeId}:artifact`,
      event.data,
      this.deps.toolOutput,
    );
    const header = event.name
      ? `Artifact: ${event.name}${event.mimeType ? ` (${event.mimeType})` : ''}`
      : 'Artifact';
    let body: string;
    if (sanitized.failed) {
      body = REDACTION_FAILED_MESSAGE;
    } else if (typeof sanitized.output === 'string') {
      body = sanitized.output;
    } else {
      body = JSON.stringify(sanitized.output ?? null);
    }
    const text = `${header}\n${body}`;
    const [noteItem] = await this.deps.items.append(
      this.turn.sessionId,
      [{ kind: 'note', text }],
      this.turn.fence,
    );
    this.lastArtifactSummary = text;
    out.push({ type: 'item.completed', item: noteItem });
    return out;
  }

  /** A task is shown as the result of a dispatch, as for a task that this backend started. */
  private async asyncTask(
    event: EventOf<'async.task'>,
  ): Promise<HarnessEvent[]> {
    const out: HarnessEvent[] = [];
    const now = this.deps.clock.now().toISOString();
    const callId = this.deps.ids.next();
    const toolId = `${this.turn.runtimeId}:dispatch-task`;
    const snapshot: AsyncTaskSnapshot = {
      version: ASYNC_TASK_CONTRACT_VERSION,
      kind: ASYNC_TASK_KIND,
      sourceId: event.source,
      sessionId: this.turn.sessionId,
      taskId: event.taskId,
      status: event.status,
      ...(event.detailUrl !== undefined && { detailUrl: event.detailUrl }),
      ...(event.summary !== undefined && { summary: event.summary }),
      ...(event.ids !== undefined && {
        ids: event.ids,
        ...(event.ids.workflowId !== undefined && {
          workflowId: event.ids.workflowId,
        }),
        ...(event.ids.runId !== undefined && { runId: event.ids.runId }),
        ...(event.ids.namespace !== undefined && {
          namespace: event.ids.namespace,
        }),
      }),
      createdAt: now,
      updatedAt: now,
    };
    const [callItem, resultItem] = await this.deps.items.append(
      this.turn.sessionId,
      [
        {
          kind: 'tool_call',
          callId,
          toolId,
          input: { source: event.source, taskId: event.taskId },
          schemaHash: '',
          readOnly: true,
          policy: 'allow',
          step: 1,
          position: this.nextToolPosition(),
          readUpToSeq: this.turn.readUpToSeq,
        },
        {
          kind: 'tool_result',
          callId,
          status: 'ok',
          output: snapshot as unknown as JsonValue,
        },
      ],
      this.turn.fence,
    );
    this.readMarked = true;
    out.push({ type: 'item.started', draftId: callId, kind: 'tool_call' });
    out.push({ type: 'item.completed', draftId: callId, item: callItem });
    out.push({ type: 'item.completed', item: resultItem });
    return out;
  }

  /**
   * Records a structured authorization-required prompt so the frontend can
   * render an OAuth authorization card while keeping `externalTaskId`.
   */
  private async authRequired(
    event: EventOf<'auth.required'>,
  ): Promise<HarnessEvent[]> {
    const out: HarnessEvent[] = [];
    const callId = this.deps.ids.next();
    const toolId = `${this.turn.runtimeId}:auth-required`;
    const safeMessage = event.message
      ? this.sanitizeErrorMessage(event.message)
      : undefined;
    const externalTaskId = this.thread.current?.externalTaskId;
    const payload: Record<string, JsonValue> = {
      version: 1,
      kind: 'ai-chat.auth-required',
      targetId: event.targetId,
      ...(event.authUrl ? { authUrl: event.authUrl } : {}),
      ...(safeMessage ? { message: safeMessage } : {}),
      ...(externalTaskId ? { externalTaskId } : {}),
      ...(event.canAuthorize !== undefined
        ? { canAuthorize: event.canAuthorize }
        : {}),
    };
    const [callItem, resultItem] = await this.deps.items.append(
      this.turn.sessionId,
      [
        {
          kind: 'tool_call',
          callId,
          toolId,
          input: { targetId: event.targetId },
          schemaHash: '',
          readOnly: true,
          policy: 'allow',
          step: 1,
          position: this.nextToolPosition(),
          readUpToSeq: this.turn.readUpToSeq,
        },
        {
          kind: 'tool_result',
          callId,
          status: 'ok',
          output: payload,
        },
      ],
      this.turn.fence,
    );
    this.readMarked = true;
    out.push({ type: 'item.started', draftId: callId, kind: 'tool_call' });
    out.push({ type: 'item.completed', draftId: callId, item: callItem });
    out.push({ type: 'item.completed', item: resultItem });
    return out;
  }

  private append(draft: Draft, text: string): HarnessEvent[] {
    if (!text) return [];
    const out: HarnessEvent[] = [];
    if (!draft.draftId) {
      draft.draftId = this.deps.ids.next();
      out.push({
        type: 'item.started',
        draftId: draft.draftId,
        kind: draft.kind,
      });
    }
    draft.buffer += text;
    out.push({ type: 'item.delta', draftId: draft.draftId, text });
    return out;
  }

  private async *flush(draft: Draft): AsyncGenerator<HarnessEvent, void, void> {
    if (!draft.buffer) return;
    const { sessionId, fence, readUpToSeq } = this.turn;
    const [item] = await this.deps.items.append(
      sessionId,
      [{ kind: draft.kind, text: draft.buffer, readUpToSeq }],
      fence,
    );
    if (draft.kind === 'agent_message') this.readMarked = true;
    draft.buffer = '';
    if (item) {
      const { draftId } = draft;
      yield {
        type: 'item.completed',
        ...(draftId !== undefined && { draftId }),
        item,
      };
    }
  }

  private nextToolPosition(): number {
    const position = this.toolPosition;
    this.toolPosition += 1;
    return position;
  }
}
