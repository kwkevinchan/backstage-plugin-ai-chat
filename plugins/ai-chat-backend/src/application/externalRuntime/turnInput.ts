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
  AdvanceRunRequest,
  Item,
  UserMessageBody,
} from '@kwkevinchan/ai-chat-harness';
import type { AgentRuntimeTurnInput } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { Principal } from '../../domain';
import type { AttachmentStore, EntityReader, ExternalThread } from '../ports';

/**
 * What the external runtime gets for one turn: the message, who asks, the
 * entities as this user may read them, and the thread on the other side. The
 * content of an image is read only when the runtime asks for it.
 */
function wantsTokenExchangeIdpToken(
  runtimeOptions: Readonly<Record<string, unknown>> | undefined,
): boolean {
  const auth = runtimeOptions?.auth;
  if (!auth || typeof auth !== 'object' || Array.isArray(auth)) {
    return false;
  }
  return (auth as { type?: unknown }).type === 'oauth2-token-exchange';
}

export async function buildTurnInput(
  deps: {
    attachments?: AttachmentStore;
    entities?: EntityReader;
    dispatchAuth?: { current(): { idpToken?: string } | undefined };
  },
  turn: {
    req: AdvanceRunRequest;
    userMessage: (Item & UserMessageBody) | undefined;
    isFirstTurn: boolean;
    thread: ExternalThread | undefined;
  },
): Promise<AgentRuntimeTurnInput> {
  const { req, userMessage, isFirstTurn, thread } = turn;
  const principal = req.ctx.principal as Principal;
  const { sessionId, runId, page, sessionEntityRef } = req.ctx;
  let entitySummary: string | undefined;
  if (sessionEntityRef && deps.entities) {
    try {
      const entity = await deps.entities.read(sessionEntityRef, principal);
      if (entity) {
        const parts = [
          entity.title ?? sessionEntityRef,
          entity.description,
        ].filter(Boolean);
        if (parts.length > 0) entitySummary = parts.join(' — ');
      }
    } catch {
      // Best-effort entity summary; never block the turn.
    }
  }

  const references = userMessage?.references
    ?.map(ref => {
      if (ref.kind === 'entity') {
        const summary = ref.readable
          ? [ref.entity.title ?? ref.entityRef, ref.entity.description]
              .filter(Boolean)
              .join(' — ')
          : ref.entityRef;
        return { ref: ref.entityRef, summary };
      }
      return {
        ref: ref.title ?? ref.url ?? 'snippet',
        summary: ref.text,
      };
    })
    .filter(ref => ref.summary.length > 0);

  const attachmentStore = deps.attachments;
  const attachments =
    userMessage?.attachments && attachmentStore
      ? userMessage.attachments.map(att => ({
          id: att.id,
          mediaType: att.mediaType,
          bytes: async () => {
            const stored = await attachmentStore.get(sessionId, att.id, {
              signal: req.signal,
            });
            return Buffer.from(stored.bytes);
          },
        }))
      : undefined;

  const idpToken = wantsTokenExchangeIdpToken(req.agent.runtimeOptions)
    ? deps.dispatchAuth?.current()?.idpToken
    : undefined;

  return {
    sessionId,
    runId,
    agentId: req.agent.id,
    message: {
      text: userMessage?.text ?? '',
      ...(attachments && attachments.length > 0 && { attachments }),
    },
    isFirstTurn,
    context: {
      userEntityRef: principal.userRef,
      ...(sessionEntityRef !== undefined && { sessionEntityRef }),
      ...(page !== undefined && { page }),
      ...(entitySummary !== undefined && { entitySummary }),
      ...(references && references.length > 0 && { references }),
      ...(idpToken !== undefined && { idpToken }),
    },
    ...(thread && {
      thread: {
        ...(thread.externalConversationId !== undefined && {
          externalConversationId: thread.externalConversationId,
        }),
        ...(thread.externalTaskId !== undefined && {
          externalTaskId: thread.externalTaskId,
        }),
        awaitingInput: thread.awaitingInput,
        ...(thread.state !== undefined && { state: thread.state }),
      },
    }),
    ...(req.agent.runtimeOptions !== undefined && {
      options: req.agent.runtimeOptions,
    }),
    signal: req.signal,
  };
}

export function findLatestUserMessage(
  items: readonly Item[],
): (Item & UserMessageBody) | undefined {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.kind === 'user_message') {
      return item as Item & UserMessageBody;
    }
  }
  return undefined;
}
