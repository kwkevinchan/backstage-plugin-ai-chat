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
  ChatSession,
  ChatShare,
  ChatShareList,
  ChatShareRecipientList,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import type { ForkSession, ShareService } from '../../../application';
import type { Principal } from '../../../domain';
import { toChatSession, toChatShare } from '../presenters/session';
import {
  createShareBody,
  forkSessionBody,
  shareRecipientsQuery,
  updateShareBody,
} from '../schemas/shares';
import { parse } from '../schemas/parse';

export type ShareUseCases = {
  listShares: { execute: ShareService['list'] };
  searchShareRecipients: { execute: ShareService['searchRecipients'] };
  shareSession: { execute: ShareService['share'] };
  updateShare: { execute: ShareService['update'] };
  revokeShare: { execute: ShareService['revoke'] };
  forkSession: Pick<ForkSession, 'execute'>;
};

/** The shares of a session; only its owner reaches them (SH-01, SH-10). */
export class SharesController {
  constructor(private readonly useCases: ShareUseCases) {}

  /** `GET /sessions/:id/shares` */
  async list(principal: Principal, sessionId: string): Promise<ChatShareList> {
    const shares = await this.useCases.listShares.execute({
      principal,
      sessionId,
    });
    return { items: shares.map(toChatShare) };
  }

  /** `GET /share-recipients` */
  async search(
    principal: Principal,
    query: unknown,
  ): Promise<ChatShareRecipientList> {
    const { q } = parse(shareRecipientsQuery, query);
    const page = await this.useCases.searchShareRecipients.execute({
      principal,
      query: q?.trim() ?? '',
    });
    return {
      truncated: page.truncated,
      items: page.items.map(item => ({
        subjectRef: item.subjectRef,
        title: item.title,
        kind: item.kind,
        ...(item.via !== undefined && {
          via: {
            entityRef: item.via.entityRef,
            title: item.via.title,
            kind: item.via.kind,
          },
        }),
      })),
    };
  }

  /** `POST /sessions/:id/shares` */
  async create(
    principal: Principal,
    sessionId: string,
    body: unknown,
  ): Promise<ChatShare> {
    const request = parse(createShareBody, body);
    return toChatShare(
      await this.useCases.shareSession.execute({
        principal,
        sessionId,
        ...(request.audience !== undefined && { audience: request.audience }),
        ...(request.subjectRef !== undefined && {
          subjectRef: request.subjectRef,
        }),
        ...(request.viaRef !== undefined && { viaRef: request.viaRef }),
        ...(request.mode !== undefined && { mode: request.mode }),
        ...(request.includeToolOutputs !== undefined && {
          includeToolOutputs: request.includeToolOutputs,
        }),
        ...(request.includeLaterToolOutputs !== undefined && {
          includeLaterToolOutputs: request.includeLaterToolOutputs,
        }),
        ...(request.hours !== undefined && { hours: request.hours }),
      }),
    );
  }

  /** `PATCH /sessions/:id/shares/:shareId` */
  async update(
    principal: Principal,
    sessionId: string,
    shareId: string,
    body: unknown,
  ): Promise<ChatShare> {
    const change = parse(updateShareBody, body);
    return toChatShare(
      await this.useCases.updateShare.execute({
        principal,
        sessionId,
        shareId,
        ...(change.refresh !== undefined && { refresh: change.refresh }),
        ...(change.includeToolOutputs !== undefined && {
          includeToolOutputs: change.includeToolOutputs,
        }),
        ...(change.includeLaterToolOutputs !== undefined && {
          includeLaterToolOutputs: change.includeLaterToolOutputs,
        }),
        ...(change.hours !== undefined && { hours: change.hours }),
      }),
    );
  }

  /** `DELETE /sessions/:id/shares/:shareId` */
  async revoke(
    principal: Principal,
    sessionId: string,
    shareId: string,
  ): Promise<void> {
    await this.useCases.revokeShare.execute({ principal, sessionId, shareId });
  }

  /** `POST /sessions/:id/fork` */
  async fork(
    principal: Principal,
    sessionId: string,
    body?: unknown,
  ): Promise<ChatSession> {
    const request = parse(forkSessionBody, body);
    return toChatSession(
      await this.useCases.forkSession.execute({
        principal,
        sessionId,
        ...(request.upToSeq !== undefined && { upToSeq: request.upToSeq }),
      }),
    );
  }
}
