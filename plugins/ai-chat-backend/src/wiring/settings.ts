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

import type { Config } from '@backstage/config';
import type { AiChatConfig } from '../config';
import type { HostPorts } from '../host';

/** The settings of the host that come from `aiChat` as they are. */
export function hostSettings(config: Config, aiChat: AiChatConfig) {
  return {
    toolOutput: {
      rules: aiChat.toolOutput,
      maxChars: aiChat.maxToolOutputChars,
    },
    concurrentRunsLimit: aiChat.concurrentRunsLimit,
    queueMaxMessages: aiChat.input.queueMaxMessages,
    insertMaxPerRun: aiChat.input.insertMaxPerRun,
    images: { ...aiChat.input.images, enabled: aiChat.llm.images },
    references: aiChat.input.references,
    pageSnapshot: aiChat.input.pageSnapshot,
    pageContext: aiChat.pageContext,
    settings: {
      appTitle: config.getOptionalString('app.title'),
      toolLoading: aiChat.toolLoading,
      maxToolOutputChars: aiChat.maxToolOutputChars,
      limits: {
        maxSteps: aiChat.maxSteps,
        maxToolCallsPerRun: aiChat.maxToolCallsPerRun,
        runTimeoutSeconds: aiChat.runTimeoutSeconds,
        maxToolCallsPerStep: aiChat.maxToolCallsPerStep,
        readConcurrency: aiChat.readConcurrency,
        toolTimeoutSeconds: aiChat.toolTimeoutSeconds,
      },
      budget: {
        ...aiChat.context,
        tokensPerImage: aiChat.input.images.tokensPerImage,
        maxImageBytesPerInput: aiChat.input.images.maxBytesPerInput,
      },
    },
    ...(aiChat.prompts !== undefined && { prompts: aiChat.prompts }),
    title: {
      timeoutMs: aiChat.title.timeoutSeconds * 1000,
      ...(aiChat.title.reasoningEffort && {
        reasoningEffort: aiChat.title.reasoningEffort,
      }),
      ...(aiChat.title.model !== undefined && {
        model: aiChat.title.model,
      }),
      externalRuntime: aiChat.title.externalRuntime,
      ...(aiChat.titlePrompt !== undefined && {
        systemPrompt: aiChat.titlePrompt,
      }),
    },
    retentionDays: aiChat.retentionDays,
    liveShares: aiChat.sharing.live,
    signedInUsers: aiChat.sharing.signedInUsers,
    notificationLinkPath: aiChat.notifications.linkPath,
  } satisfies Partial<HostPorts>;
}
