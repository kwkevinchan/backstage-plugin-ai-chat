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

import type { ReasoningEffort } from '@kwkevinchan/ai-chat-harness';
import type { Session } from '../../domain';

export type SessionRow = {
  id: string;
  owner_ref: string;
  agent_id: string;
  model_id: string | null;
  reasoning_effort: ReasoningEffort | null;
  title: string | null;
  entity_ref: string | null;
  enabled_toolsets: string;
  forked_from_session: string | null;
  forked_from_seq: number | null;
  forked_copied_up_to_seq: number | null;
  pinned: boolean | number;
  auto_approve_tasks: boolean | number;
  auto_approve_delegation?: boolean | number;
  language?: string | null;
  origin?: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export function toSession(row: SessionRow): Session {
  return {
    id: row.id,
    ownerRef: row.owner_ref,
    agentId: row.agent_id,
    ...(row.model_id !== null && { modelId: row.model_id }),
    ...(row.reasoning_effort !== null && {
      reasoningEffort: row.reasoning_effort,
    }),
    ...(row.title !== null && { title: row.title }),
    ...(row.entity_ref !== null && { entityRef: row.entity_ref }),
    enabledToolsets: JSON.parse(row.enabled_toolsets),
    ...(row.forked_from_session !== null &&
      row.forked_from_seq !== null && {
        forkedFrom: {
          sessionId: row.forked_from_session,
          seq: row.forked_from_seq,
        },
      }),
    ...(row.forked_copied_up_to_seq !== null &&
      row.forked_copied_up_to_seq !== undefined && {
        forkedCopiedUpToSeq: Number(row.forked_copied_up_to_seq),
      }),
    pinned: Boolean(row.pinned),
    autoApproveTasks: Boolean(row.auto_approve_tasks),
    ...(Boolean(row.auto_approve_delegation) && {
      autoApproveDelegation: true,
    }),
    ...(row.language && { language: row.language }),
    ...(row.origin && { origin: row.origin }),
    ...(row.archived_at !== null && { archivedAt: row.archived_at }),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
