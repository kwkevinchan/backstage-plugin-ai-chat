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
  AgentDefinition,
  AttachmentRef,
} from '@kwkevinchan/ai-chat-harness';
import type { AgentRuntime } from '@kwkevinchan/backstage-plugin-ai-chat-node';
import {
  AttachmentNotFound,
  ImagesNotSupported,
  TooManyAttachments,
  UnknownAttachment,
  type AttachmentMeta,
  type ImageLimits,
  type Session,
} from '../../domain';
import {
  agentOrUndefined,
  isExternalAgent,
} from '../externalRuntime/externalAgent';
import { DEFAULT_MODEL_ID, type ModelCatalog } from '../models/ModelCatalog';
import type { AgentCatalog, AttachmentStore } from '../ports';

/**
 * What the use cases need to know about images: whether the model reads them
 * (`aiChat.llm.images`, IN-05) and the limits (`aiChat.input.images`).
 */
export type ImageSettings = ImageLimits & { enabled: boolean };

/** The reference to an image that goes into the message, with no session or hash. */
export function toAttachmentRef(meta: AttachmentMeta): AttachmentRef {
  return {
    id: meta.id,
    mediaType: meta.mediaType,
    name: meta.name,
    size: meta.size,
  };
}

/**
 * Rejects image attachments for a session whose agent uses an external runtime
 * that does not declare `capabilities.images: true`.
 */
export async function assertRuntimeSupportsImages(
  deps: {
    agents?: Pick<AgentCatalog, 'agent'>;
    runtimes?: ReadonlyMap<string, AgentRuntime>;
  },
  agentId: string,
  agent?: Pick<AgentDefinition, 'id' | 'model' | 'allowedModels' | 'runtime'>,
): Promise<void> {
  if (!deps.runtimes) return;
  const resolvedAgent =
    agent ??
    (deps.agents ? await agentOrUndefined(deps.agents, agentId) : undefined);
  if (!resolvedAgent || !isExternalAgent(resolvedAgent)) return;
  const runtime = deps.runtimes.get(resolvedAgent.runtime);
  if (runtime?.capabilities?.images !== true) {
    throw new ImagesNotSupported();
  }
}

/**
 * Single source of truth for whether a session accepts image attachments.
 *
 * Precedence:
 * 1. External runtime `capabilities.images` when the agent uses an external
 *    runtime and runtimes are wired.
 * 2. Resolved model `metadata.images` from explicit `modelId` -> `session.modelId`
 *    -> agent default model (`models.defaultModelIdFor`), falling back to
 *    global `images.enabled` for `DEFAULT_MODEL_ID` or when `models` is absent.
 */
export async function resolveSessionImagesEnabled(
  deps: {
    images: Pick<ImageSettings, 'enabled'>;
    agents?: Pick<AgentCatalog, 'agent'>;
    models?: ModelCatalog;
    runtimes?: ReadonlyMap<string, AgentRuntime>;
  },
  session: Pick<Session, 'agentId' | 'modelId'>,
  opts?: {
    agent?: Pick<AgentDefinition, 'id' | 'model' | 'allowedModels' | 'runtime'>;
    modelId?: string;
    resolved?: { modelId: string; metadata: { images: boolean } };
  },
): Promise<boolean> {
  const agent =
    opts?.agent ??
    (deps.agents
      ? await agentOrUndefined(deps.agents, session.agentId)
      : undefined);

  if (agent && isExternalAgent(agent)) {
    if (deps.runtimes) {
      try {
        await assertRuntimeSupportsImages(deps, session.agentId, agent);
        return true;
      } catch (error) {
        if (error instanceof ImagesNotSupported) return false;
        throw error;
      }
    }
    return deps.images.enabled;
  }

  if (opts?.resolved) {
    return opts.resolved.modelId !== DEFAULT_MODEL_ID
      ? opts.resolved.metadata.images
      : deps.images.enabled;
  }

  if (deps.models) {
    const requestedModelId =
      opts?.modelId ??
      session.modelId ??
      (agent ? deps.models.defaultModelIdFor(agent) : undefined);
    if (
      requestedModelId !== undefined &&
      requestedModelId !== DEFAULT_MODEL_ID
    ) {
      return deps.models.info(requestedModelId)?.images ?? false;
    }
  }

  return deps.images.enabled;
}

/**
 * Checks the images a message names before anything is written: the model
 * or external runtime reads images (`ImagesNotSupported`), there are at most
 * `maxPerMessage` (`TooManyAttachments`), and each one is in the session
 * (`UnknownAttachment`). The write checks the last point again, in its own
 * transaction. Returns the meta in the order of `ids`.
 */
export async function bindAttachments(
  deps: {
    attachments: AttachmentStore;
    images: ImageSettings;
    agents?: Pick<AgentCatalog, 'agent'>;
    models?: ModelCatalog;
    runtimes?: ReadonlyMap<string, AgentRuntime>;
  },
  session: Pick<Session, 'id' | 'agentId' | 'modelId'>,
  ids: string[] | undefined,
  opts?: {
    agent?: Pick<AgentDefinition, 'id' | 'model' | 'allowedModels' | 'runtime'>;
    modelId?: string;
    resolved?: { modelId: string; metadata: { images: boolean } };
  },
): Promise<AttachmentMeta[]> {
  if (!ids || ids.length === 0) return [];
  const { attachments, images } = deps;
  const enabled = await resolveSessionImagesEnabled(deps, session, opts);
  if (!enabled) throw new ImagesNotSupported();
  if (ids.length > images.maxPerMessage) {
    throw new TooManyAttachments(images.maxPerMessage);
  }
  try {
    return await attachments.describe(session.id, ids);
  } catch (error) {
    if (error instanceof AttachmentNotFound) {
      throw new UnknownAttachment(error.message.replace(/^.* attachment /, ''));
    }
    throw error;
  }
}
