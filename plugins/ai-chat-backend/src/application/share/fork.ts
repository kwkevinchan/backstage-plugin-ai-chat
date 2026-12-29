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

import {
  withoutRetried,
  type AttachmentRef,
  type IdGenerator,
  type Item,
  type ItemBody,
  type MessageReference,
} from '@kwkevinchan/ai-chat-harness';
import {
  AgentNotFound,
  defaultToolsetIds,
  isSessionOwner,
  type Principal,
  type Session,
  type VisibleItem,
} from '../../domain';
import { readableEntityRef } from '../page/entityContext';
import type {
  AccessControl,
  AgentCatalog,
  AuditLog,
  EntityReader,
  SessionRepository,
} from '../ports';
import { usableToolsets } from '../ToolsetScope';
import { auditFailureReason } from '../auditFailure';

/** The items a fork copies: messages of the user and of the model, and plans. */
export type ForkedItem =
  | Extract<Item, { kind: 'user_message' }>
  | Extract<Item, { kind: 'agent_message' }>
  | Extract<Item, { kind: 'plan_update' }>;

/**
 * The `user_message`, `agent_message` and `plan_update` items. Tool calls,
 * tool outputs, approvals, summaries, reasoning and notes are never copied.
 */
export function forkedItems(
  items: readonly (Item | VisibleItem)[],
): ForkedItem[] {
  return withoutRetried(items as readonly Item[]).filter(
    (item): item is ForkedItem =>
      item.kind === 'user_message' ||
      item.kind === 'agent_message' ||
      item.kind === 'plan_update',
  );
}

/** The ids of the images of the copied `user_message` items, each once. */
export function forkedAttachmentIds(kept: readonly ForkedItem[]): string[] {
  return [
    ...new Set(
      kept.flatMap(item =>
        item.kind === 'user_message'
          ? (item.attachments ?? []).map(a => a.id)
          : [],
      ),
    ),
  ];
}

/**
 * The agent of a copy: the one of the source while it is still in the catalog,
 * else the default agent. An administrator may remove or rename an agent; a
 * copy that keeps its id could not send a message (`AgentNotFound`).
 */
async function forkedAgentId(
  agents: AgentCatalog,
  sourceAgentId: string,
): Promise<string> {
  try {
    await agents.agent(sourceAgentId);
    return sourceAgentId;
  } catch (error) {
    if (error instanceof AgentNotFound) return agents.defaultAgentId();
    throw error;
  }
}

/**
 * Writes a new session of the caller with the copied items (SH-04, SH-06,
 * IN-19, SE-07). The toolsets are those of the source the caller may use, or
 * the defaults when none is left; the entity stays when the caller can read
 * it; the agent stays when the catalog still has it, else it is the default
 * agent. `copyAttachments` copies the images into the new session and returns
 * their new meta by the old id; an image it leaves out is left out of its
 * message. A failure deletes the new session again, and the audit event
 * `session-fork` records how it ended.
 */
export async function writeFork(
  deps: {
    sessions: SessionRepository;
    access: AccessControl;
    agents: AgentCatalog;
    entities: EntityReader;
    audit: AuditLog;
    ids: IdGenerator;
  },
  input: {
    principal: Principal;
    source: Session;
    kept: readonly ForkedItem[];
    attachmentIds: readonly string[];
    copyAttachments(
      forkedId: string,
    ): Promise<ReadonlyMap<string, AttachmentRef>>;
  },
): Promise<Session> {
  const { principal, source, kept } = input;
  const usable = await usableToolsets(deps, principal);
  const usableIds = new Set(usable.map(t => t.id));
  const filteredToolsets = source.enabledToolsets.filter(id =>
    usableIds.has(id),
  );
  const enabledToolsets =
    filteredToolsets.length > 0 ? filteredToolsets : defaultToolsetIds(usable);

  const readableEntityCache = new Map<string, string | undefined>();
  const canReadEntity = async (ref: string): Promise<string | undefined> => {
    if (readableEntityCache.has(ref)) return readableEntityCache.get(ref);
    const resolved = await readableEntityRef(deps.entities, ref, principal);
    readableEntityCache.set(ref, resolved);
    return resolved;
  };

  const entityRef =
    source.entityRef === undefined
      ? undefined
      : await canReadEntity(source.entityRef);

  // When a non-owner forks a shared session, re-check every copied
  // `user_message` against the forker's own Catalog permissions so entity
  // snapshots or entity-bound page captures captured under the owner's
  // credentials cannot leak into the new session. For pages without an
  // `entityRef`, no Catalog permission check is possible, so strip all
  // owner browser-captured fields and keep only minimal path context.
  const isNonOwnerFork = !isSessionOwner(source, principal.userRef);
  const sanitizedKept: ForkedItem[] = isNonOwnerFork
    ? await Promise.all(
        kept.map(async item => {
          if (item.kind !== 'user_message') return item;
          let page = item.page;
          if (page !== undefined) {
            if (page.entityRef !== undefined) {
              const readable = await canReadEntity(page.entityRef);
              if (readable === undefined) {
                page = undefined;
              } else {
                // The snapshot is the owner's browser screen: it must not
                // become what `read_current_page` reads for the forker.
                const { snapshot: _snapshot, ...card } = page;
                page = card;
              }
            } else {
              page = {
                path: page.path,
                ...(page.label !== undefined && { label: page.label }),
              };
            }
          }
          let references = item.references;
          if (references && references.length > 0) {
            references = await Promise.all(
              references.map(async (ref): Promise<MessageReference> => {
                if (ref.kind !== 'entity' || !ref.readable) return ref;
                const readable = await canReadEntity(ref.entityRef);
                if (readable !== undefined) return ref;
                return {
                  kind: 'entity',
                  entityRef: ref.entityRef,
                  readable: false,
                };
              }),
            );
          }
          const { page: _oldPage, references: _oldRefs, ...rest } = item;
          return {
            ...rest,
            ...(page !== undefined && { page }),
            ...(references !== undefined &&
              references.length > 0 && { references }),
          };
        }),
      )
    : [...kept];

  // Map source sequence numbers to the new 1..N sequence numbers so inserted
  // messages preserve whether the model had read them.
  const seqMap = new Map<number, number>();
  sanitizedKept.forEach((item, index) => {
    seqMap.set(item.seq, index + 1);
  });
  const remapReadUpToSeq = (oldSeq: number | undefined): number | undefined => {
    if (oldSeq === undefined) return undefined;
    const direct = seqMap.get(oldSeq);
    if (direct !== undefined) return direct;
    let latest: number | undefined;
    for (const [sourceSeq, mappedSeq] of seqMap.entries()) {
      if (sourceSeq <= oldSeq) latest = mappedSeq;
    }
    return latest ?? 0;
  };

  const agentId = await forkedAgentId(deps.agents, source.agentId);

  const forkedId = deps.ids.next();
  const span = await deps.audit.begin({
    eventId: 'session-fork',
    actorRef: principal.userRef,
    sourceSessionId: source.id,
    sessionId: forkedId,
    copiedItems: sanitizedKept.length,
    copiedAttachments: input.attachmentIds.length,
  });

  let created = false;
  try {
    const forked = await deps.sessions.create({
      id: forkedId,
      ownerRef: principal.userRef,
      agentId,
      ...(source.title !== undefined && { title: source.title }),
      ...(entityRef !== undefined && { entityRef }),
      enabledToolsets,
      ...(sanitizedKept.length > 0 && {
        forkedCopiedUpToSeq: sanitizedKept.length,
      }),
    });
    created = true;

    const copiedAttachments =
      input.attachmentIds.length > 0
        ? await input.copyAttachments(forked.id)
        : new Map<string, AttachmentRef>();

    const bodies: ItemBody[] = sanitizedKept.map(item => {
      if (item.kind === 'user_message') {
        const attachments: AttachmentRef[] = [];
        for (const att of item.attachments ?? []) {
          const meta = copiedAttachments.get(att.id);
          if (meta) {
            attachments.push({
              id: meta.id,
              mediaType: meta.mediaType,
              name: meta.name,
              size: meta.size,
            });
          }
        }
        return {
          kind: 'user_message',
          text: item.text,
          ...(attachments.length > 0 && { attachments }),
          ...(item.page && { page: item.page }),
          ...(item.references?.length && { references: item.references }),
          ...(item.delivery && { delivery: item.delivery }),
        };
      }
      if (item.kind === 'agent_message') {
        const readUpToSeq = remapReadUpToSeq(item.readUpToSeq);
        return {
          kind: 'agent_message',
          text: item.text,
          ...(readUpToSeq !== undefined && { readUpToSeq }),
        };
      }
      return {
        kind: 'plan_update',
        plan: item.plan,
      };
    });

    if (bodies.length > 0) {
      await deps.sessions.seedItems(forked.id, bodies);
    }
    await span.success();
    return forked;
  } catch (error) {
    let reason = auditFailureReason(error);
    if (created) {
      try {
        await deps.sessions.delete(forkedId);
      } catch (cleanupError) {
        reason = `${reason}; cleanup failed: ${auditFailureReason(
          cleanupError,
        )}`;
      }
    }
    await span.fail(reason);
    throw error;
  }
}
