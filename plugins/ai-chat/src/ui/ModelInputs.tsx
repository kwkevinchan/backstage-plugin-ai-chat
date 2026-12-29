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

import { createContext, useContext, useEffect, useState } from 'react';
import type {
  ChatModelMessage,
  ChatStepModelInput,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { useTranslationRef } from '@backstage/frontend-plugin-api';
import {
  messageLabel,
  readableJson,
  stepNotes,
  stepTitle,
} from '../domain/modelInputs';
import { aiChatTranslationRef } from '../translation';
import { cx } from './styles';

/**
 * Reads what the model got in each step of a run. Only the owner has it: a
 * sharee has no loader, and no block is shown.
 */
export const ModelInputsLoaderContext = createContext<
  ((runId: string) => Promise<ChatStepModelInput[]>) | undefined
>(undefined);

type State =
  | { status: 'closed' | 'loading' | 'failed' }
  | { status: 'loaded'; steps: ChatStepModelInput[] };

/**
 * "What the model saw" in the steps of a run (D-34), closed until the user
 * opens it; the steps are read when it is first opened. Everything is plain
 * text: the model input is shown as it was sent, not rendered.
 */
export function ModelInputs({ runId }: { runId: string }) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  const load = useContext(ModelInputsLoaderContext);
  const [state, setState] = useState<State>({ status: 'closed' });

  useEffect(() => {
    if (state.status !== 'loading' || !load) return undefined;
    let cancelled = false;
    load(runId).then(
      steps => {
        if (!cancelled) setState({ status: 'loaded', steps });
      },
      () => {
        if (!cancelled) setState({ status: 'failed' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [load, runId, state.status]);

  if (!load) return null;
  return (
    <details className={cx('chat-model-inputs')}>
      <summary
        onClick={() => {
          if (state.status === 'closed' || state.status === 'failed') {
            setState({ status: 'loading' });
          }
        }}
      >
        What the model saw
      </summary>
      <div className={cx('chat-model-inputs-body')}>
        {state.status === 'loading' && <p>Loading...</p>}
        {state.status === 'failed' && (
          <p role="alert">{t('modelInputs.readError')}</p>
        )}
        {state.status === 'loaded' && state.steps.length === 0 && (
          <p>{t('modelInputs.empty')}</p>
        )}
        {state.status === 'loaded' &&
          state.steps.map(step => <StepInput key={step.step} step={step} />)}
      </div>
    </details>
  );
}

function StepInput({ step }: { step: ChatStepModelInput }) {
  const { t } = useTranslationRef(aiChatTranslationRef);
  return (
    <details className={cx('chat-model-input-step')}>
      <summary>{stepTitle(step)}</summary>
      <div className={cx('chat-model-input-step-body')}>
        <ul className={cx('chat-model-input-notes')}>
          {stepNotes(t, step).map(note => (
            <li key={note}>{note}</li>
          ))}
        </ul>
        {step.instructions.map((text, index) => (
          <Section key={`instructions-${index}`} title="Instructions">
            {text}
          </Section>
        ))}
        {step.context !== undefined && (
          <Section title="Context">{step.context}</Section>
        )}
        <Section title="Tools">
          {step.tools.length > 0
            ? step.tools.map(tool => tool.id).join('\n')
            : t('modelInputs.noTools')}
        </Section>
        <ol className={cx('chat-model-input-messages')}>
          {step.messages.map((message, index) => (
            <li key={index}>
              <Message message={message} />
            </li>
          ))}
        </ol>
      </div>
    </details>
  );
}

function Section({ title, children }: { title: string; children: string }) {
  return (
    <section className={cx('chat-model-input-section')}>
      <h4>{title}</h4>
      <pre>{children}</pre>
    </section>
  );
}

function Message({ message }: { message: ChatModelMessage }) {
  const lines = message.role === 'tool' ? [readableJson(message.content)] : [];
  if (message.role === 'user') {
    lines.push(message.content);
    for (const image of message.images ?? []) {
      lines.push(`[image: ${image.name}]`);
    }
  } else if (message.role === 'assistant') {
    if (message.content) lines.push(message.content);
    for (const call of message.toolCalls) {
      lines.push(
        `Calls ${call.toolId} (${call.callId}) with ${JSON.stringify(
          call.input,
        )}`,
      );
    }
  }
  return (
    <>
      <h4>{messageLabel(message)}</h4>
      <pre>{lines.join('\n')}</pre>
    </>
  );
}
