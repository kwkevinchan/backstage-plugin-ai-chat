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

import type { JsonObject } from '@kwkevinchan/ai-chat-harness';
import type { ExecutionPlanStep } from '@kwkevinchan/backstage-plugin-ai-chat-common';
import Ajv, { type ErrorObject } from 'ajv';

const MAX_ERRORS = 10;

/** Reads the input schema of a workflow, or undefined when it has none. */
export type WorkflowInputSchemaReader = (
  entityRef: string,
) => Promise<JsonObject | undefined>;

/**
 * Checks the input of every `workflow` step against the schema of its
 * workflow. Returns what is wrong, with the names of the fields, or undefined.
 * A workflow without a usable schema is not checked: `onUnusable` gets the
 * reason.
 */
export async function findWorkflowInputErrors(
  steps: readonly ExecutionPlanStep[],
  schemaOf: WorkflowInputSchemaReader,
  onUnusable: (entityRef: string, reason: string) => void,
): Promise<string | undefined> {
  const problems: string[] = [];
  for (const step of steps) {
    if (step.kind !== 'workflow' || !step.entityRef) continue;
    const schema = await schemaOf(step.entityRef);
    if (!schema) continue;
    const ajv = new Ajv({ strict: false, allErrors: true, logger: false });
    let validate;
    try {
      validate = ajv.compile(schema);
    } catch (error) {
      onUnusable(
        step.entityRef,
        error instanceof Error ? error.message : String(error),
      );
      continue;
    }
    if (!validate(step.input ?? {})) {
      problems.push(
        ...(validate.errors ?? []).map(
          error => `${step.id}: ${describe(error)}`,
        ),
      );
    }
  }
  return problems.length > 0
    ? problems.slice(0, MAX_ERRORS).join('; ')
    : undefined;
}

/** Ajv leaves the name of an extra field and the allowed values out of its message. */
function describe(error: ErrorObject): string {
  const field = `input${error.instancePath.replaceAll('/', '.')}`;
  const { additionalProperty, allowedValues } = error.params;
  let detail = '';
  if (typeof additionalProperty === 'string') {
    detail = ` ('${additionalProperty}')`;
  } else if (Array.isArray(allowedValues)) {
    detail = ` (${allowedValues.join(', ')})`;
  }
  return `${field} ${error.message}${detail}`;
}
