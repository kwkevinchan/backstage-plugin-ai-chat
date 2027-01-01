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

import type { Clock, Item, ItemLog } from '@kwkevinchan/ai-chat-harness';
import type {
  AgentRuntime,
  AiChatAgentSummary,
  AiChatRunPolicy,
  AiChatRunSnapshot,
  AiChatSessionSummary,
  AiChatSessionTranscript,
  AiChatStartResult,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  AgentNotFound,
  callsAwaitingDecision,
  EmptyMessage,
  NoActiveRun,
  NotSessionOwner,
  RunAlreadyActive,
  RunNotFound,
  SessionNotFound,
  truncateText,
  type Principal,
  type Run,
  type Session,
} from '../../domain';
import {
  resolveSessionImagesEnabled,
  type ImageSettings,
} from '../attachments/attachments';
import type { DeleteAttachment } from '../attachments/DeleteAttachment';
import type { UploadAttachment } from '../attachments/UploadAttachment';
import { isExternalAgent } from '../externalRuntime/externalAgent';
import type { ModelCatalog } from '../models/ModelCatalog';
import type {
  AccessControl,
  AgentCatalog,
  Logger,
  QueuedMessageRepository,
  RunRepository,
  SessionPreviewReader,
  SessionRepository,
} from '../ports';
import type { QueueService } from '../queue/QueueService';
import type { CancelRun } from '../run/CancelRun';
import type { SendMessage } from '../run/SendMessage';
import type { CreateSession } from '../session/CreateSession';
import { previewOf } from '../session/ListSessions';
import { assertOwnerCanRead, readableOwnRows } from '../session/sessionRead';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const DEFAULT_MAX_CHARS = 32_000;
const MAX_MAX_CHARS = 200_000;
/** How often `follow` looks at the run. */
const FOLLOW_POLL_MS = 500;
/** Tries to send or queue when the run of the session ends or starts meanwhile. */
const START_ATTEMPTS = 3;

type Seen = { principal: Principal; sessionId: string; agentId?: string };
type Message = AiChatSessionTranscript['messages'][number];

/**
 * The conversations of one user for a backend module (`AiChatConversations`),
 * with the credentials already turned into a delegated principal. A session
 * of another user, shared or not, is the same as no session.
 */
export class Conversations {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      access: AccessControl;
      runs: RunRepository;
      items: ItemLog & SessionPreviewReader;
      queue: QueuedMessageRepository;
      agents: AgentCatalog;
      models: ModelCatalog;
      images: ImageSettings;
      runtimes?: ReadonlyMap<string, AgentRuntime>;
      createSession: Pick<CreateSession, 'execute'>;
      sendMessage: Pick<SendMessage, 'executeBridged'>;
      queueMessage: Pick<QueueService, 'queueBridged'>;
      uploadAttachment: Pick<UploadAttachment, 'execute'>;
      deleteAttachment: Pick<DeleteAttachment, 'execute'>;
      cancelRun: Pick<CancelRun, 'execute'>;
      approvalTimeoutSeconds: number;
      clock: Clock;
      logger?: Logger;
    },
  ) {}

  async listSessions(input: {
    principal: Principal;
    agentId?: string;
    query?: string;
    limit?: number;
  }): Promise<AiChatSessionSummary[]> {
    const rows = await this.deps.sessions.listByOwner(input.principal.userRef, {
      order: 'updated',
      // Read more than asked: the policy may leave some out.
      limit: MAX_LIMIT,
      ...(input.agentId !== undefined && { agentId: input.agentId }),
      ...(input.query !== undefined && { query: input.query }),
    });
    const readable = await readableOwnRows(
      this.deps.access,
      input.principal,
      rows,
      session => session,
    );
    return this.summaries(readable.slice(0, clamp(input.limit, MAX_LIMIT)));
  }

  async getSession(input: {
    principal: Principal;
    sessionId: string;
    limit?: number;
    beforeSeq?: number;
    maxChars?: number;
  }): Promise<AiChatSessionTranscript | undefined> {
    const session = await this.ownSession(input);
    if (!session) return undefined;
    const [summary] = await this.summaries([session]);
    const all = messagesOf(session, await this.deps.items.read(session.id));
    const older =
      input.beforeSeq === undefined
        ? all
        : all.filter(message => message.seq < input.beforeSeq!);
    const page = cutToChars(
      older.slice(-clamp(input.limit, MAX_LIMIT)),
      Math.min(Math.max(1, input.maxChars ?? DEFAULT_MAX_CHARS), MAX_MAX_CHARS),
    );
    const hasMore = page.messages.length < older.length;
    return {
      ...summary,
      messages: page.messages,
      hasMore,
      ...(hasMore && { nextBeforeSeq: page.messages[0].seq }),
      ...(page.truncated && { truncated: true }),
    };
  }

  async getAgent(agentId: string): Promise<AiChatAgentSummary | undefined> {
    let agent;
    try {
      agent = await this.deps.agents.agent(agentId);
    } catch (error) {
      if (error instanceof AgentNotFound) return undefined;
      throw error;
    }
    return {
      id: agent.id,
      title: agent.title ?? agent.id,
      // An agent definition has no description.
      description: '',
      external: isExternalAgent(agent),
      supportsImages: await resolveSessionImagesEnabled(
        this.deps,
        { agentId: agent.id },
        { agent },
      ),
    };
  }

  async start(input: {
    principal: Principal;
    origin: string;
    agentId?: string;
    sessionId?: string;
    text: string;
    attachments?: { name: string; mediaType: string; bytes: Uint8Array }[];
    entityRef?: string;
    policy?: AiChatRunPolicy;
    onBusy?: 'queue' | 'reject';
  }): Promise<AiChatStartResult> {
    if (!input.text.trim() && !input.attachments?.length) {
      throw new EmptyMessage();
    }
    if (input.sessionId !== undefined) {
      const session = await this.ownSession({
        ...input,
        sessionId: input.sessionId,
      });
      if (!session) throw new SessionNotFound(input.sessionId);
      return this.sendTo(session.id, input);
    }
    const session = await this.deps.createSession.execute({
      principal: input.principal,
      origin: input.origin,
      ...(input.agentId !== undefined && { agentId: input.agentId }),
      ...(input.entityRef !== undefined && { entityRef: input.entityRef }),
    });
    try {
      return await this.sendTo(session.id, input);
    } catch (error) {
      // The message was refused: no empty session is left behind.
      await this.deps.sessions.delete(session.id).catch(failure => {
        this.deps.logger?.warn('Could not delete an unused session', {
          sessionId: session.id,
          error: failure instanceof Error ? failure.message : String(failure),
        });
      });
      throw error;
    }
  }

  async get(
    input: Seen & { runId: string },
  ): Promise<AiChatRunSnapshot | undefined> {
    const found = await this.ownRun(input);
    return found && this.snapshot(found.session, found.run);
  }

  async *follow(
    input: Seen & { runId: string },
    signal: AbortSignal,
  ): AsyncGenerator<AiChatRunSnapshot> {
    let last: string | undefined;
    while (!signal.aborted) {
      const found = await this.ownRun(input);
      if (!found) return;
      const snapshot = await this.snapshot(found.session, found.run);
      const text = JSON.stringify(snapshot);
      if (text !== last) {
        last = text;
        yield snapshot;
      }
      if (!isActive(snapshot.status)) return;
      await sleep(FOLLOW_POLL_MS, signal);
    }
  }

  async *followQueued(
    input: Seen & { queuedId: string },
    signal: AbortSignal,
  ): AsyncGenerator<AiChatRunSnapshot> {
    const session = await this.ownSession(input);
    if (!session) return;
    const { queue } = this.deps;
    while (!signal.aborted) {
      // The queue first: a message that leaves it after this read has its
      // item by the time of the next look.
      const waiting = (await queue.list(session.id)).some(
        message => message.id === input.queuedId,
      );
      const runId = await queue.runOfSent(session.id, input.queuedId);
      if (runId !== undefined) {
        yield* this.follow({ ...input, runId }, signal);
        return;
      }
      if (!waiting) return;
      await sleep(FOLLOW_POLL_MS, signal);
    }
  }

  async cancel(input: Seen & { runId: string }): Promise<boolean> {
    if (!(await this.ownRun(input))) return false;
    return this.deps.cancelRun.execute(input);
  }

  private async sendTo(
    sessionId: string,
    input: Parameters<Conversations['start']>[0],
  ): Promise<AiChatStartResult> {
    const { principal } = input;
    const attachmentIds: string[] = [];
    try {
      for (const attachment of input.attachments ?? []) {
        const stored = await this.deps.uploadAttachment.execute({
          principal,
          sessionId,
          ...attachment,
        });
        attachmentIds.push(stored.id);
      }
      return await this.sendOrQueue(sessionId, input, attachmentIds);
    } catch (error) {
      // No run and no queued message took them: do not leave them pending.
      for (const attachmentId of attachmentIds) {
        await this.deps.deleteAttachment
          .execute({ principal, sessionId, attachmentId })
          .catch(() => {
            // In use after all, or gone. The send error is the one to report.
          });
      }
      throw error;
    }
  }

  private async sendOrQueue(
    sessionId: string,
    input: Parameters<Conversations['start']>[0],
    attachmentIds: string[],
  ): Promise<AiChatStartResult> {
    const { principal, text } = input;
    const message = {
      principal,
      sessionId,
      text,
      ...(attachmentIds.length > 0 && { attachmentIds }),
      policy: { ...input.policy },
    };
    for (let attempt = 0; attempt < START_ATTEMPTS; attempt += 1) {
      const active = await this.deps.runs.findActive(sessionId);
      if (!active) {
        try {
          const handle = await this.deps.sendMessage.executeBridged(message);
          // Nobody reads the events here; leaving frees what they hold.
          await handle.events[Symbol.asyncIterator]().return?.();
          const session = await this.deps.sessions.get(sessionId);
          return {
            kind: 'started',
            snapshot: await this.snapshot(
              session,
              await this.deps.runs.get(handle.runId),
            ),
          };
        } catch (error) {
          if (error instanceof RunAlreadyActive) continue;
          throw error;
        }
      }
      if (input.onBusy === 'reject') throw new RunAlreadyActive(sessionId);
      try {
        const queued = await this.deps.queueMessage.queueBridged({
          ...message,
          origin: input.origin,
        });
        return {
          kind: 'queued',
          sessionId,
          queuedId: queued.id,
          activeRunId: active.id,
        };
      } catch (error) {
        // The run ended meanwhile: send it instead.
        if (!(error instanceof NoActiveRun)) throw error;
      }
    }
    throw new RunAlreadyActive(sessionId);
  }

  /** The session when it is the caller's and they may read it. */
  private async ownSession(input: Seen): Promise<Session | undefined> {
    try {
      const session = await this.deps.sessions.get(input.sessionId);
      await assertOwnerCanRead(this.deps, session, input.principal);
      if (input.agentId !== undefined && session.agentId !== input.agentId) {
        return undefined;
      }
      return session;
    } catch (error) {
      if (
        error instanceof SessionNotFound ||
        error instanceof NotSessionOwner
      ) {
        return undefined;
      }
      throw error;
    }
  }

  private async ownRun(
    input: Seen & { runId: string },
  ): Promise<{ session: Session; run: Run } | undefined> {
    const session = await this.ownSession(input);
    if (!session) return undefined;
    try {
      const run = await this.deps.runs.get(input.runId);
      return run.sessionId === session.id ? { session, run } : undefined;
    } catch (error) {
      if (error instanceof RunNotFound) return undefined;
      throw error;
    }
  }

  private async snapshot(
    session: Session,
    run: Run,
  ): Promise<AiChatRunSnapshot> {
    const items = (await this.deps.items.read(session.id)).filter(
      item => item.runId === run.id,
    );
    const active = isActive(run.status);
    const done = new Set(
      items.flatMap(item => (item.kind === 'tool_result' ? [item.callId] : [])),
    );
    let currentToolId: string | undefined;
    let text: string | undefined;
    let lastApprovalAt: string | undefined;
    for (const item of items) {
      if (item.kind === 'tool_call' && !done.has(item.callId)) {
        currentToolId = item.toolId;
      } else if (item.kind === 'agent_message') {
        text = item.text;
      } else if (item.kind === 'approval') {
        lastApprovalAt = item.createdAt;
      }
    }
    const expiresAt = new Date(
      Date.parse(latest(run.waitingSince ?? run.startedAt, lastApprovalAt)) +
        this.deps.approvalTimeoutSeconds * 1000,
    ).toISOString();
    return {
      sessionId: session.id,
      runId: run.id,
      status: run.status,
      ...(active && currentToolId !== undefined && { currentToolId }),
      ...(!active && text !== undefined && { finalText: text }),
      pendingApprovals:
        run.status === 'waiting_approval'
          ? callsAwaitingDecision(items, run.id).map(call => ({
              toolId: call.toolId,
              expiresAt,
            }))
          : [],
      ...(run.endReason !== undefined && { endReason: run.endReason }),
      updatedAt: latest(run.startedAt, items.at(-1)?.createdAt, run.endedAt),
    };
  }

  private async summaries(
    sessions: readonly Session[],
  ): Promise<AiChatSessionSummary[]> {
    const untitled = sessions.filter(s => !s.title?.trim()).map(s => s.id);
    const texts =
      untitled.length > 0
        ? await this.deps.items.firstUserMessageTexts(untitled)
        : new Map<string, string>();
    return sessions.map(session => ({
      sessionId: session.id,
      agentId: session.agentId,
      title:
        session.title?.trim() || previewOf(texts.get(session.id) ?? '') || '',
      ...(session.origin !== undefined && { origin: session.origin }),
      updatedAt: session.updatedAt,
    }));
  }
}

function isActive(status: Run['status']): boolean {
  return status === 'running' || status === 'waiting_approval';
}

function clamp(limit: number | undefined, max: number): number {
  return Math.min(Math.max(1, Math.trunc(limit ?? DEFAULT_LIMIT)), max);
}

/** The latest of the ISO 8601 times that are set. */
function latest(first: string, ...others: (string | undefined)[]): string {
  return others.reduce<string>(
    (max, time) => (time !== undefined && time > max ? time : max),
    first,
  );
}

/**
 * The words of the session. A retried run leaves out the question it asked
 * again and the answer it replaced, as the chat page does.
 */
function messagesOf(session: Session, items: readonly Item[]): Message[] {
  const replaced = new Set(
    items.flatMap(item =>
      item.kind === 'user_message' && item.retry?.replacesSeq !== undefined
        ? [item.retry.replacesSeq]
        : [],
    ),
  );
  const copied = session.forkedCopiedUpToSeq ?? 0;
  return items.flatMap((item): Message[] => {
    const at = { seq: item.seq, createdAt: item.createdAt };
    if (item.kind === 'user_message') {
      return item.retry ? [] : [{ ...at, role: 'user', text: item.text }];
    }
    if (item.kind !== 'agent_message' || replaced.has(item.seq)) return [];
    if (!item.text) return [];
    // An answer no run wrote is a report posted back to the session; the
    // copied answers of a fork have no run either.
    const report = item.runId === undefined && item.seq > copied;
    return [{ ...at, role: report ? 'agent' : 'assistant', text: item.text }];
  });
}

/** Keeps the newest messages whose text fits in `maxChars`. */
function cutToChars(
  messages: Message[],
  maxChars: number,
): { messages: Message[]; truncated: boolean } {
  let left = maxChars;
  let from = messages.length;
  while (from > 0 && messages[from - 1].text.length <= left) {
    from -= 1;
    left -= messages[from].text.length;
  }
  if (from < messages.length || messages.length === 0) {
    return { messages: messages.slice(from), truncated: false };
  }
  // The newest message alone is too long: it is cut, not left out.
  const newest = messages[messages.length - 1];
  return {
    messages: [{ ...newest, text: truncateText(newest.text, maxChars) }],
    truncated: true,
  };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const pending: { timer?: ReturnType<typeof setTimeout> } = {};
    const done = () => {
      clearTimeout(pending.timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    pending.timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });
}
