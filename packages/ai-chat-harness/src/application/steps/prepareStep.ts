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

import type { Item, ModelInputExtra } from '../../domain';
import type { RunOutcome } from '../events';
import type { Skill, StepContext } from '../ports/extensions';
import type { ContextProviderRecord } from '../ports/RunObserver';
import { buildToolDirectory } from '../toolLoading/directory';
import type { AdvanceRunDeps, AdvanceRunRequest } from '../types';
import { runContextProviders } from './contextProviders';
import { runBeforeModelCall } from './hooks';
import {
  listOfferedTools,
  nativeToolsOf,
  offeredSkillsOf,
  offersPlan,
  type NativeTools,
  type OfferedTools,
} from './offeredTools';
import { PLAN_FIRST_NOTICE } from './plan';
import { resolveStepSkills, skillsContextBlock } from './skills';
import { stepContextOf } from './stepContext';

/** What a step sends to the model besides the log, and what it may call. */
export type PreparedStep = {
  stepCtx: StepContext;
  skills: readonly Skill[];
  tools: OfferedTools;
  native: NativeTools;
  /** The step offers `update_plan` alone (X-07). */
  planFirst: boolean;
  directory: string;
  /** Static text in the system prefix: the list of skills and the directory. */
  instructions: string[];
  /** The note to plan first, which changes with the step. */
  planNotice: string[];
  provided: {
    text?: string;
    prefixText?: string;
    providers: ContextProviderRecord[];
  };
  extra: ModelInputExtra;
};

/**
 * Everything a step needs before the log is made into the model input: the
 * `beforeModelCall` hooks, the skills, the tools and the context providers, in
 * this order. An outcome means the run ends before the step begins.
 */
export async function prepareStep(
  deps: AdvanceRunDeps,
  req: AdvanceRunRequest,
  items: readonly Item[],
  step: number,
): Promise<PreparedStep | RunOutcome> {
  const stepCtx = stepContextOf(req, step);
  const before = await runBeforeModelCall(deps.extensions, stepCtx);
  if (!before.ok) {
    return before.aborted
      ? { status: 'cancelled' }
      : {
          status: 'failed',
          message: 'The model call failed.',
          cause: before.error,
        };
  }
  const skills = await resolveStepSkills(req.agent, deps.extensions, stepCtx);
  if (skills === undefined) return { status: 'cancelled' };
  const planFirst = req.agent.planning === 'required' && step === 1;
  const tools = await listOfferedTools(deps, req, skills, planFirst);
  if (tools === undefined) return { status: 'cancelled' };
  const provided = await runContextProviders(
    deps.extensions,
    stepCtx,
    deps.prompts,
  );
  if (provided.aborted) return { status: 'cancelled' };
  const native = await nativeToolsOf(deps, req, items, tools);

  const offeredSkills = offeredSkillsOf(req, skills);
  const { onDemand } = tools;
  const directory = onDemand
    ? buildToolDirectory({
        onDemand: onDemand.tools,
        skills: offeredSkills,
        matchToolPattern: onDemand.loading.matchToolPattern,
        hints: onDemand.loading.hints,
        prompts: deps.prompts,
      })
    : '';
  // Skills and the static tool directory stay in the system prefix. The
  // plan-first note is step-dependent, so it joins the provider text in the
  // trailing message instead.
  const instructions = [
    ...(offeredSkills.length > 0 && !planFirst
      ? [
          skillsContextBlock(
            offeredSkills,
            deps.prompts,
            onDemand && {
              offered: tools.base,
              matchToolPattern: onDemand.loading.matchToolPattern,
            },
          ),
        ]
      : []),
    ...(directory.length > 0 ? [directory] : []),
  ];
  const planNotice = planFirst && offersPlan(tools) ? [PLAN_FIRST_NOTICE] : [];
  return {
    stepCtx,
    skills,
    tools,
    native,
    planFirst,
    directory,
    instructions,
    planNotice,
    provided,
    extra: {
      instructions,
      ...(provided.prefixText !== undefined && {
        prefixContext: [provided.prefixText],
      }),
      context: [
        ...planNotice,
        ...(provided.text !== undefined ? [provided.text] : []),
      ],
      tools: native.tools,
      ...(onDemand && { preserveToolOrder: true }),
      images: req.model.capabilities.images,
      ...(deps.prompts !== undefined && { prompts: deps.prompts }),
      ...(req.boundaryNonce !== undefined && {
        boundaryNonce: req.boundaryNonce,
      }),
    },
  };
}
