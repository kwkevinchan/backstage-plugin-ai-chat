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

import { matchesActionPattern } from '../../domain/toolset';

/** Tells whether a call of this tool dispatches a task of this source. */
export type TaskDispatchCheck = (toolId: string, sourceId: string) => boolean;

const RUNTIME_DISPATCH = ':dispatch-task';

/**
 * A task is dispatched by a dispatch action of its source, or by a registered
 * external runtime. Any other tool result that has the shape of a task is not
 * one.
 */
export function taskDispatchCheck(input: {
  sources: readonly { id: string; dispatchActions: readonly string[] }[];
  runtimes: Pick<ReadonlyMap<string, unknown>, 'has'>;
}): TaskDispatchCheck {
  return (toolId, sourceId) =>
    input.sources.some(
      source =>
        source.id === sourceId &&
        source.dispatchActions.some(pattern =>
          matchesActionPattern(pattern, toolId),
        ),
    ) ||
    (toolId.endsWith(RUNTIME_DISPATCH) &&
      input.runtimes.has(toolId.slice(0, -RUNTIME_DISPATCH.length)));
}
