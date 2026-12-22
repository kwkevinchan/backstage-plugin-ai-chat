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

import type { BackstageCredentials } from '@backstage/backend-plugin-api';
import type { Entity } from '@backstage/catalog-model';
import type { JsonObject } from '@kwkevinchan/ai-chat-harness';
import type {
  DelegationTargetSpec,
  DelegationWorkflowContract,
} from '@kwkevinchan/backstage-plugin-ai-chat-node';
import type { DelegationWorkflowTargetResolver } from '../../application/ports/DelegationStore';
import { DelegationWorkflowError, type DraftWorkflow } from '../../domain';

const DELEGATION_WORKFLOW_TYPE = 'delegationWorkflow';
/** The operation of a contract that a workflow step runs. */
const EXECUTE_OPERATION = 'execute';

export interface CatalogWorkflowLookup {
  getEntityByRef(
    entityRef: string,
    options?: { credentials: BackstageCredentials },
  ): Promise<Entity | undefined>;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function parseContract(raw: unknown): DelegationWorkflowContract | undefined {
  const rec = asRecord(raw);
  if (!rec) return undefined;
  const version = typeof rec.version === 'string' ? rec.version.trim() : '';
  if (!version || !Array.isArray(rec.operations)) return undefined;
  const operations = rec.operations
    .map(op => asRecord(op))
    .filter((op): op is Record<string, unknown> => Boolean(op))
    .map(op => ({
      name: typeof op.name === 'string' ? op.name.trim() : '',
      ...(typeof op.description === 'string'
        ? { description: op.description }
        : {}),
      ...(asRecord(op.inputSchema)
        ? { inputSchema: asRecord(op.inputSchema)! }
        : {}),
      ...(asRecord(op.outputSchema)
        ? { outputSchema: asRecord(op.outputSchema)! }
        : {}),
    }))
    .filter(op => op.name.length > 0);
  if (operations.length === 0) return undefined;
  return { version, operations };
}

/**
 * Resolves a `TemporalWorkflow` catalog entity into a frozen
 * `DelegationTargetSpec` (`workflowType`, `taskQueue`, optional `contract`)
 * using the initiating user's credentials so catalog visibility is respected.
 *
 * Refuses `delegationWorkflow` targets to prevent nested delegation chains.
 */
export async function resolveTemporalWorkflowTarget(input: {
  catalog: CatalogWorkflowLookup;
  entityRef: string;
  credentials?: BackstageCredentials;
}): Promise<DelegationTargetSpec> {
  const ref = input.entityRef.trim();
  if (!ref) {
    throw new DelegationWorkflowError(
      'Workflow step is missing a target entityRef',
      400,
    );
  }
  const entity = await input.catalog.getEntityByRef(
    ref,
    input.credentials ? { credentials: input.credentials } : undefined,
  );
  if (!entity) {
    throw new DelegationWorkflowError(
      `Target workflow entity "${ref}" was not found or cannot be read`,
      400,
    );
  }
  if (entity.kind.toLowerCase() !== 'temporalworkflow') {
    throw new DelegationWorkflowError(
      `Target entity "${ref}" has kind "${entity.kind}", expected TemporalWorkflow`,
      400,
    );
  }

  const spec = asRecord(entity.spec);
  const workflowType =
    typeof spec?.workflowType === 'string' ? spec.workflowType.trim() : '';
  const taskQueue =
    typeof spec?.taskQueue === 'string' ? spec.taskQueue.trim() : '';
  if (!workflowType || !taskQueue) {
    throw new DelegationWorkflowError(
      `TemporalWorkflow entity "${ref}" is missing spec.workflowType or spec.taskQueue`,
      400,
    );
  }
  if (workflowType === DELEGATION_WORKFLOW_TYPE) {
    throw new DelegationWorkflowError(
      'Delegation workflow steps cannot target delegationWorkflow',
      400,
    );
  }

  const contract = parseContract(spec?.contract);
  const contractVersion =
    typeof spec?.contractVersion === 'string' && spec.contractVersion.trim()
      ? spec.contractVersion.trim()
      : contract?.version;
  const passWorkspaceLease = spec?.passWorkspaceLease === true;

  return {
    entityRef: ref,
    workflowType,
    taskQueue,
    ...(contractVersion ? { contractVersion } : {}),
    ...(contract ? { contract } : {}),
    ...(passWorkspaceLease ? { passWorkspaceLease: true } : {}),
  };
}

function describeEntity(entityRef: string, entity: Entity): DraftWorkflow {
  const { title, description } = entity.metadata;
  const schema = parseContract(
    asRecord(entity.spec)?.contract,
  )?.operations.find(op => op.name === EXECUTE_OPERATION)?.inputSchema;
  return {
    entityRef,
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    ...(schema ? { inputSchema: withoutDelegation(schema) } : {}),
  };
}

/** The orchestrator fills in `delegation`, so a draft must not know it. */
function withoutDelegation(schema: Record<string, unknown>): JsonObject {
  const properties = { ...asRecord(schema.properties) };
  delete properties.delegation;
  return {
    ...schema,
    ...(schema.properties ? { properties } : {}),
    ...(Array.isArray(schema.required)
      ? { required: schema.required.filter(name => name !== 'delegation') }
      : {}),
  } as JsonObject;
}

/**
 * Adapts a Backstage catalog client into the pure `DelegationWorkflowTargetResolver`
 * port consumed by `DelegationService`.
 */
export function createCatalogWorkflowTargetResolver(
  catalog: CatalogWorkflowLookup,
): DelegationWorkflowTargetResolver {
  return {
    resolveTarget: ({ entityRef, credentials }) =>
      resolveTemporalWorkflowTarget({
        catalog,
        entityRef,
        credentials: credentials as BackstageCredentials | undefined,
      }),
    describeWorkflow: async ({ entityRef, credentials }) => {
      const entity = await catalog.getEntityByRef(entityRef, {
        credentials: credentials as BackstageCredentials,
      });
      if (entity?.kind.toLowerCase() !== 'temporalworkflow') return undefined;
      return describeEntity(entityRef, entity);
    },
  };
}
