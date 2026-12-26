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
  AttachmentRef,
  Item,
  JsonValue,
  MessageReference,
  PageContext,
  ReferencedEntity,
  ToolCallItem,
  ToolResultBody,
  ToolResultStatus,
  UserMessageBody,
} from '../item';
import {
  PAGE_CARD_GUIDANCE,
  PAGE_SNAPSHOT_NOTICE,
  REFERENCES_NOTICE,
  SHORTENED_OUTPUT,
} from './notices';
import type { ModelMessage, ModelReasoning, PromptOverrides } from './types';

/** What the log says about the calls in it. */
type Lookup = {
  results: Map<string, ToolResultBody>;
  decisions: Map<string, 'allow' | 'deny'>;
  started: Set<string>;
};

export function lookupOf(items: readonly Item[]): Lookup {
  const results = new Map<string, ToolResultBody>();
  // The first decision of a call counts, as in `decisionOf`.
  const decisions = new Map<string, 'allow' | 'deny'>();
  const started = new Set<string>();
  for (const item of items) {
    if (item.kind === 'tool_result' && !results.has(item.callId)) {
      results.set(item.callId, item);
    } else if (item.kind === 'approval' && !decisions.has(item.callId)) {
      decisions.set(item.callId, item.decision);
    } else if (item.kind === 'tool_started') {
      started.add(item.callId);
    }
  }
  return { results, decisions, started };
}

export type SegmentPage = {
  key: string;
  line: string;
  hasReferences: boolean;
  attached: boolean;
};

/**
 * One piece of the conversation that is cut as a whole: a user message, or a
 * step (the text of the agent, its calls and the answers to them).
 */
export type Segment = {
  role: 'user' | 'assistant';
  /** The `seq` of the first item that makes the segment. */
  firstSeq: number;
  /**
   * The `seq` of the last item that makes the segment: for a step, the
   * results, decisions and starts of its calls too.
   */
  lastSeq: number;
  /** A message of the user that was inserted into a run that was running. */
  inserted?: true;
  /** The images of a user message that are still attached to it. */
  attachments?: AttachmentRef[];
  /** Page context metadata for a user message, used to re-attach after budget trimming. */
  page?: SegmentPage;
  messages: ModelMessage[];
};

type AssistantMessage = Extract<ModelMessage, { role: 'assistant' }>;

/**
 * Seq of the latest user message that starts a turn (not inserted). Reasoning
 * and the `providerMetadata` of tool calls after this seq are sent back in the
 * same turn (D-33).
 */
export function latestDirectUserSeq(
  items: readonly Item[],
): number | undefined {
  let seq: number | undefined;
  for (const item of items) {
    if (item.kind === 'user_message' && item.delivery !== 'inserted') {
      seq = item.seq;
    }
  }
  return seq;
}

export function toSegments(
  items: readonly Item[],
  lookup: Lookup,
  currentTurnAfterSeq?: number,
  prompts?: PromptOverrides,
  boundaryNonce?: string,
): Segment[] {
  const segments: Segment[] = [];
  // Kept in an object: the helpers below change it, which the compiler does
  // not follow for a plain variable.
  const state: {
    open?: {
      segment: Segment;
      message: AssistantMessage;
      calls: ToolCallItem[];
    };
    pendingReasoning?: ModelReasoning;
  } = {};
  const inCurrentTurn = (item: Item) =>
    currentTurnAfterSeq !== undefined && item.seq > currentTurnAfterSeq;
  const stepOfCall = new Map<string, Segment>();
  const extend = (callId: string, seq: number) => {
    const segment = stepOfCall.get(callId);
    if (segment) segment.lastSeq = Math.max(segment.lastSeq, seq);
  };

  // Ends the assistant message in progress: sets its calls and adds the
  // answer of every call right after it.
  const close = () => {
    const open = state.open;
    if (!open) return;
    const calls = [...open.calls].sort((a, b) => a.position - b.position);
    open.message.toolCalls = calls.map(call => ({
      callId: call.callId,
      toolId: call.toolId,
      input: call.input,
      ...(call.providerMetadata &&
        inCurrentTurn(call) && { providerMetadata: call.providerMetadata }),
    }));
    for (const call of calls) {
      open.segment.messages.push({
        role: 'tool',
        callId: call.callId,
        content: toolContent(
          call.toolId,
          lookup.results.get(call.callId),
          lookup.decisions.get(call.callId) === 'deny',
          lookup.started.has(call.callId),
          prompts,
          boundaryNonce,
        ),
      });
    }
    state.open = undefined;
  };

  const openMessage = (text: string, firstSeq: number) => {
    close();
    const message: AssistantMessage = {
      role: 'assistant',
      content: text,
      toolCalls: [],
      ...(state.pendingReasoning && { reasoning: state.pendingReasoning }),
    };
    state.pendingReasoning = undefined;
    const segment: Segment = {
      role: 'assistant',
      firstSeq,
      lastSeq: firstSeq,
      messages: [message],
    };
    segments.push(segment);
    const created = { segment, message, calls: [] as ToolCallItem[] };
    state.open = created;
    return created;
  };

  let lastPageKey: string | undefined;

  for (const item of items) {
    switch (item.kind) {
      case 'user_message': {
        close();
        if (item.delivery !== 'inserted') {
          state.pendingReasoning = undefined;
        }
        let page: SegmentPage | undefined;
        if (item.page) {
          const key = pageDedupKey(item.page);
          const attached = key !== lastPageKey;
          if (attached) lastPageKey = key;
          page = {
            key,
            line: pageLine(item.page, prompts, boundaryNonce),
            hasReferences: Boolean(
              item.references && item.references.length > 0,
            ),
            attached,
          };
        }
        segments.push({
          role: 'user',
          firstSeq: item.seq,
          lastSeq: item.seq,
          ...(item.delivery === 'inserted' ? { inserted: true as const } : {}),
          ...(item.attachments && item.attachments.length > 0
            ? { attachments: item.attachments }
            : {}),
          ...(page ? { page } : {}),
          messages: [
            {
              role: 'user',
              content: userContent(
                item,
                prompts,
                page?.attached ?? false,
                boundaryNonce,
              ),
              ...(item.attachments && item.attachments.length > 0
                ? {
                    images: item.attachments.map(ref => ({
                      attachmentId: ref.id,
                      mediaType: ref.mediaType,
                      name: ref.name,
                    })),
                  }
                : {}),
            },
          ],
        });
        break;
      }
      case 'agent_message':
        openMessage(item.text, item.seq);
        break;
      case 'tool_call': {
        // The calls of one step follow the text of that step. Step numbers
        // start again in every run, so the run has to match too.
        const open = state.open;
        const target =
          open &&
          open.calls.every(c => c.step === item.step && c.runId === item.runId)
            ? open
            : openMessage('', item.seq);
        target.calls.push(item);
        stepOfCall.set(item.callId, target.segment);
        extend(item.callId, item.seq);
        break;
      }
      case 'tool_result':
        close();
        extend(item.callId, item.seq);
        break;
      case 'approval':
      case 'tool_started':
        extend(item.callId, item.seq);
        break;
      case 'reasoning':
        // Same-turn tool-call loop (D-33): send this turn's reasoning back.
        if (inCurrentTurn(item)) {
          state.pendingReasoning = {
            text: item.text,
            ...(item.providerMetadata && {
              providerMetadata: item.providerMetadata,
            }),
          };
        }
        break;
      default:
        break;
    }
  }
  close();
  return segments;
}

function canonicalJson(value: JsonValue): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  const pairs = keys.map(
    key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`,
  );
  return `{${pairs.join(',')}}`;
}

/** Deduplication key for a page context within the live model-input window. */
export function pageDedupKey(page: PageContext): string {
  const entries = sortedParamEntries(page.params);
  const parts: string[] = [];
  if (entries.length > 0) parts.push(`p=${JSON.stringify(entries)}`);
  if (page.entityRef !== undefined) {
    parts.push(`e=${JSON.stringify(page.entityRef)}`);
  }
  if (page.label !== undefined && page.label.length > 0) {
    parts.push(`l=${JSON.stringify(page.label)}`);
  }
  if (page.actions !== undefined && page.actions.length > 0) {
    parts.push(`a=${JSON.stringify(page.actions)}`);
  }
  if (page.data !== undefined) {
    parts.push(`d=${canonicalJson(page.data)}`);
  }
  if (parts.length === 0) return page.path;
  return `${page.path}?${parts.join('&')}`;
}

/**
 * Prepends the segment's page header onto its user message when it was
 * deduplicated earlier and the preceding segment that carried that page has
 * since been omitted from the context window.
 */
export function attachPage(segment: Segment): boolean {
  const page = segment.page;
  if (!page || page.attached) return false;
  const [message] = segment.messages;
  if (message?.role !== 'user') return false;
  const separator = page.hasReferences ? '\n' : '\n\n';
  segment.messages = [
    { ...message, content: `${page.line}${separator}${message.content}` },
  ];
  page.attached = true;
  return true;
}

/**
 * Ensures that within a sequence of retained segments (after budget
 * omissions), the first user message of each consecutive run on the same page
 * path carries its page context.
 */
export function ensureLeadingPage(segments: readonly Segment[]): void {
  let lastPageKey: string | undefined;
  for (const segment of segments) {
    if (!segment.page) continue;
    if (segment.page.key !== lastPageKey) {
      attachPage(segment);
      lastPageKey = segment.page.key;
    }
  }
}

/**
 * What the model reads for a message of the user: the text, and, when the
 * message has a page (B-01) that changed since the previous sent page in the
 * live window, one line before it that says where the user is, then the
 * references of the message (B-04). They are in the message, not in the system
 * prompt. The client gives the page and the references, so each value is
 * written as JSON: a line break or a quote in it cannot end the line and start
 * text that looks like the user's.
 */
function userContent(
  item: UserMessageBody,
  prompts?: PromptOverrides,
  includePage = true,
  boundaryNonce?: string,
): string {
  const before = [
    ...(includePage && item.page
      ? [pageLine(item.page, prompts, boundaryNonce)]
      : []),
    ...(item.references && item.references.length > 0
      ? [referencesBlock(item.references, prompts)]
      : []),
  ];
  return before.length > 0 ? `${before.join('\n')}\n\n${item.text}` : item.text;
}

const PAGE_BOUNDARY_TAG = /<\/?current_page_(?:snapshot|card|data)\b[^>]*>/gi;

function neutralizeSnapshotTags(text: string): string {
  return text.replace(PAGE_BOUNDARY_TAG, match => match.replace(/</g, '< '));
}

function boundaryOpenTag(name: string, nonce?: string): string {
  return nonce && nonce.length > 0 ? `<${name} nonce="${nonce}">` : `<${name}>`;
}

function boundaryCloseTag(name: string, nonce?: string): string {
  return nonce && nonce.length > 0
    ? `</${name} nonce="${nonce}">`
    : `</${name}>`;
}

function sortedParamEntries(
  params?: Readonly<Record<string, string>>,
): [string, string][] {
  if (!params) return [];
  return Object.entries(params).sort(([a], [b]) => {
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
  });
}

function pageLine(
  page: PageContext,
  prompts?: PromptOverrides,
  boundaryNonce?: string,
): string {
  const path = JSON.stringify(page.path);
  const where = page.entityRef
    ? `the page of ${JSON.stringify(page.entityRef)} (${path})`
    : `the page ${path}`;
  const lines = [`The user is on ${where}.`];
  if (page.title !== undefined && page.title.length > 0) {
    lines.push(`Page title: ${JSON.stringify(page.title)}`);
  }

  const pageNotice =
    prompts?.pageNotice === false
      ? undefined
      : prompts?.pageNotice ?? PAGE_SNAPSHOT_NOTICE;
  const paramEntries = sortedParamEntries(page.params);

  if (page.snapshot) {
    const snapshotLines: string[] = [];
    if (page.label !== undefined && page.label.length > 0) {
      snapshotLines.push(`Label: ${JSON.stringify(page.label)}`);
    }
    if (paramEntries.length > 0) {
      snapshotLines.push(
        `Parameters: ${JSON.stringify(Object.fromEntries(paramEntries))}`,
      );
    }
    snapshotLines.push(page.snapshot);
    if (page.data !== undefined) {
      const serializedData =
        typeof page.data === 'string'
          ? page.data
          : JSON.stringify(page.data, null, 2);
      snapshotLines.push(`Page data:\n${serializedData}`);
    }
    lines.push(
      ...(pageNotice !== undefined ? [pageNotice] : []),
      boundaryOpenTag('current_page_snapshot', boundaryNonce),
      neutralizeSnapshotTags(snapshotLines.join('\n')),
      boundaryCloseTag('current_page_snapshot', boundaryNonce),
    );
    return lines.join('\n');
  }

  const cardLines: string[] = [];
  if (page.label !== undefined && page.label.length > 0) {
    cardLines.push(`Label: ${JSON.stringify(page.label)}`);
  }
  if (paramEntries.length > 0) {
    cardLines.push(
      `Parameters: ${JSON.stringify(Object.fromEntries(paramEntries))}`,
    );
  }
  if (page.alerts && page.alerts.length > 0) {
    cardLines.push('Visible alerts/errors:');
    for (const alert of page.alerts) {
      cardLines.push(`- ${alert}`);
    }
  }
  if (page.dialogs && page.dialogs.length > 0) {
    cardLines.push('Visible open dialogs:');
    for (const dialog of page.dialogs) {
      cardLines.push(`- ${dialog}`);
    }
  }
  if (page.data !== undefined) {
    const serializedData =
      typeof page.data === 'string'
        ? page.data
        : JSON.stringify(page.data, null, 2);
    cardLines.push(`Page data:\n${serializedData}`);
  }

  if (cardLines.length > 0) {
    lines.push(
      ...(pageNotice !== undefined ? [pageNotice] : []),
      boundaryOpenTag('current_page_card', boundaryNonce),
      neutralizeSnapshotTags(cardLines.join('\n')),
      boundaryCloseTag('current_page_card', boundaryNonce),
    );
  }

  if (page.actions && page.actions.length > 0) {
    lines.push(`Available tools for this page: ${page.actions.join(', ')}`);
    lines.push(PAGE_CARD_GUIDANCE);
  }

  return lines.join('\n');
}

/** The facts in a fixed order, the ones that are not set left out. */
function entityJson(entity: ReferencedEntity): string {
  const ordered: Partial<ReferencedEntity> = {
    kind: entity.kind,
    namespace: entity.namespace,
    name: entity.name,
    title: entity.title,
    description: entity.description,
    type: entity.type,
    lifecycle: entity.lifecycle,
    owner: entity.owner,
    system: entity.system,
    tags: entity.tags && entity.tags.length > 0 ? entity.tags : undefined,
  };
  return JSON.stringify(ordered, null, 2);
}

function referencesBlock(
  references: MessageReference[],
  prompts?: PromptOverrides,
): string {
  const parts = references.map((reference, index) => {
    const label = `Reference ${index + 1}:`;
    if (reference.kind === 'text') {
      const title =
        reference.title !== undefined
          ? ` titled ${JSON.stringify(reference.title)}`
          : '';
      const from =
        reference.url !== undefined
          ? ` from ${JSON.stringify(reference.url)}`
          : '';
      return `${label} a text${title}${from}:\n${JSON.stringify(
        reference.text,
      )}`;
    }
    const ref = JSON.stringify(reference.entityRef);
    return reference.readable
      ? `${label} the entity ${ref}:\n${entityJson(reference.entity)}`
      : `${label} the entity ${ref}, whose details are not available to this user.`;
  });
  const notice =
    prompts?.referencesNotice === false
      ? undefined
      : prompts?.referencesNotice ?? REFERENCES_NOTICE;
  return [...(notice !== undefined ? [notice] : []), ...parts].join('\n');
}

export function oneLine(content: string): string {
  const { status } = JSON.parse(content) as { status: string };
  return render(status as ModelResultStatus, { message: SHORTENED_OUTPUT });
}

/**
 * Takes the images off a user message and says so in one line each after its
 * text, with `reason` (`left out`, or why they are not sent).
 */
export function replaceImages(segment: Segment, reason: string): void {
  const refs = segment.attachments;
  if (!refs) return;
  const [message] = segment.messages;
  if (message?.role !== 'user') return;
  const lines = refs.map(ref => `[image: ${ref.name}, ${reason}]`);
  segment.messages = [
    { role: 'user', content: [message.content, ...lines].join('\n') },
  ];
  delete segment.attachments;
}

type ModelResultStatus = ToolResultStatus | 'not_run';

function isCapturedPageOutput(
  output: unknown,
): output is { captured: true; page: PageContext } {
  if (typeof output !== 'object' || output === null || Array.isArray(output)) {
    return false;
  }
  const record = output as Record<string, unknown>;
  if (record.captured !== true) return false;
  const page = record.page;
  return (
    typeof page === 'object' &&
    page !== null &&
    !Array.isArray(page) &&
    typeof (page as Record<string, unknown>).path === 'string'
  );
}

function isUnavailablePageOutput(
  output: unknown,
): output is { captured: false; message: string } {
  if (typeof output !== 'object' || output === null || Array.isArray(output)) {
    return false;
  }
  const record = output as Record<string, unknown>;
  return record.captured === false && typeof record.message === 'string';
}

function frameReadCurrentPageFallback(
  output: unknown,
  prompts?: PromptOverrides,
  boundaryNonce?: string,
): string {
  const pageNotice =
    prompts?.pageNotice === false
      ? undefined
      : prompts?.pageNotice ?? PAGE_SNAPSHOT_NOTICE;
  const serialized =
    typeof output === 'string' ? output : JSON.stringify(output);
  return [
    ...(pageNotice !== undefined ? [pageNotice] : []),
    boundaryOpenTag('current_page_snapshot', boundaryNonce),
    neutralizeSnapshotTags(serialized),
    boundaryCloseTag('current_page_snapshot', boundaryNonce),
  ].join('\n');
}

function toolContent(
  toolId: string,
  result: ToolResultBody | undefined,
  denied: boolean,
  started: boolean,
  prompts?: PromptOverrides,
  boundaryNonce?: string,
): string {
  if (result) {
    let output = result.output;
    if (toolId === 'read_current_page' && result.status === 'ok') {
      if (isCapturedPageOutput(result.output)) {
        output = pageLine(result.output.page, prompts, boundaryNonce);
      } else if (!isUnavailablePageOutput(result.output)) {
        output = frameReadCurrentPageFallback(
          result.output,
          prompts,
          boundaryNonce,
        );
      }
    }
    return render(result.status, {
      output,
      truncated: result.truncated,
      message: result.message,
    });
  }
  if (denied) {
    return render('denied', { message: 'The user denied this call.' });
  }
  if (started) {
    return render('unknown', {
      message:
        'The call started but its result was lost. It may or may not have run, and it is not run again.',
    });
  }
  return render('not_run', {
    message: 'The call did not run: the run ended before it could.',
  });
}

function render(
  status: ModelResultStatus,
  fields: { output?: unknown; truncated?: boolean; message?: string },
): string {
  return JSON.stringify({ status, ...fields });
}
