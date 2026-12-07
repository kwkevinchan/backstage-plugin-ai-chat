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

import {
  discoveryApiRef,
  fetchApiRef,
  useApi,
} from '@backstage/core-plugin-api';
import {
  ASYNC_TASK_POLL_INITIAL_MS,
  ASYNC_TASK_POLL_MAX_MS,
  chatPaths,
  isAsyncTaskSnapshot,
  isHttpUrl,
  isTerminalAsyncTaskStatus,
  publicAsyncTask,
  stripStackTrace,
  type AsyncTaskSnapshot,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { useEffect, useState } from 'react';
import type { AiChatToolResultProps } from '../toolResults';
import { useAiChatPanel } from '../application/useAiChatPanel';
import { AiChatSafeLink } from './AiChatSafeLink';

const REFERENCE_TEXT_MAX = 4000;

const STATUS_LABEL: Record<AsyncTaskSnapshot['status'], string> = {
  submitted: 'Submitted',
  working: 'Working',
  'input-required': 'Waiting for input',
  completed: 'Completed',
  failed: 'Failed',
  canceled: 'Canceled',
  unknown: 'Unknown',
};

/**
 * Shows one dispatched task and refreshes it until it finishes. Every field
 * is untrusted text. The link opens only an `http` or `https` address.
 *
 * @public
 */
export function AsyncTaskResult(props: AiChatToolResultProps): JSX.Element {
  const parsed = snapshotOf(props.output);
  const identity = identityOf(parsed);
  const [live, setLive] = useState(parsed);
  const [seen, setSeen] = useState(identity);
  if (identity !== seen) {
    setSeen(identity);
    setLive(parsed);
  }
  useTaskPolling(live, setLive);

  const task = live ?? parsed;
  if (!task) {
    return (
      <div data-testid="async-task" data-status="working">
        <p>{props.status === 'failed' ? 'Failed' : 'Working'}</p>
        {props.errorText ? <p>{stripStackTrace(props.errorText)}</p> : null}
      </div>
    );
  }
  return <AsyncTaskCard task={task} />;
}

function AsyncTaskCard(props: { task: AsyncTaskSnapshot }): JSX.Element {
  const { task } = props;
  const panel = useAiChatPanel();
  const error = task.error ? stripStackTrace(task.error) : undefined;
  const detailUrl =
    task.detailUrl && isHttpUrl(task.detailUrl) ? task.detailUrl : undefined;
  return (
    <div data-testid="async-task" data-status={task.status}>
      <p>{STATUS_LABEL[task.status]}</p>
      {task.status === 'input-required' && task.awaited ? (
        <p>Waiting for {task.awaited}</p>
      ) : null}
      {task.progress ? <p>{progressText(task)}</p> : null}
      {task.summary ? <p>{task.summary}</p> : null}
      {error ? <p>{error}</p> : null}
      {task.artifacts && task.artifacts.length > 0 ? (
        <ul>
          {task.artifacts.map(artifact => (
            <li key={artifact.name}>
              {artifact.url && isHttpUrl(artifact.url) ? (
                <AiChatSafeLink href={artifact.url}>
                  {artifact.name}
                </AiChatSafeLink>
              ) : (
                artifact.name
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {detailUrl ? (
        <p>
          <AiChatSafeLink href={detailUrl}>Open details</AiChatSafeLink>
        </p>
      ) : null}
      <button
        type="button"
        onClick={() =>
          panel.open({
            references: [
              {
                kind: 'text',
                title: `Task ${task.taskId}`.slice(0, 200),
                text: referenceText(task),
                ...(detailUrl ? { url: detailUrl } : {}),
              },
            ],
          })
        }
      >
        Bring back into the chat
      </button>
    </div>
  );
}

function useTaskPolling(
  task: AsyncTaskSnapshot | undefined,
  setLive: (task: AsyncTaskSnapshot) => void,
): void {
  const discovery = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);
  const sessionId = task?.sessionId;
  const taskId = task?.taskId;
  const terminal = task ? isTerminalAsyncTaskStatus(task.status) : true;
  useEffect(() => {
    if (!sessionId || !taskId || terminal) return undefined;
    const session = sessionId;
    const id = taskId;
    let stopped = false;
    let delay = ASYNC_TASK_POLL_INITIAL_MS;
    let timer = 0;
    let schedule: (ms: number) => void = () => undefined;
    async function readStatus(): Promise<void> {
      if (stopped || document.hidden) return;
      try {
        const base = await discovery.getBaseUrl('ai-chat');
        const response = await fetchApi.fetch(
          `${base}${chatPaths.asyncTask(session, id)}`,
        );
        if (stopped) return;
        if (response.ok) {
          const body: unknown = await response.json();
          if (isAsyncTaskSnapshot(body)) {
            const next = publicAsyncTask(body);
            setLive(next);
            if (isTerminalAsyncTaskStatus(next.status)) {
              stopped = true;
              return;
            }
          }
        }
        delay = Math.min(delay * 2, ASYNC_TASK_POLL_MAX_MS);
      } catch {
        delay = Math.min(delay * 2, ASYNC_TASK_POLL_MAX_MS);
      }
      if (!stopped && !document.hidden) schedule(delay);
    }
    schedule = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void readStatus();
      }, ms);
    };
    const onVisibility = () => {
      if (!document.hidden && !stopped) schedule(delay);
    };
    document.addEventListener('visibilitychange', onVisibility);
    schedule(delay);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [discovery, fetchApi, sessionId, setLive, taskId, terminal]);
}

function snapshotOf(output: unknown): AsyncTaskSnapshot | undefined {
  return isAsyncTaskSnapshot(output) ? publicAsyncTask(output) : undefined;
}

function identityOf(task: AsyncTaskSnapshot | undefined): string {
  if (!task) return '';
  return `${task.taskId}\0${task.status}\0${task.updatedAt ?? ''}\0${
    task.summary ?? ''
  }`;
}

function progressText(task: AsyncTaskSnapshot): string {
  const progress = task.progress;
  if (!progress) return '';
  const parts: string[] = [];
  if (typeof progress.percent === 'number') parts.push(`${progress.percent}%`);
  if (
    typeof progress.completed === 'number' &&
    typeof progress.total === 'number'
  ) {
    parts.push(`${progress.completed}/${progress.total}`);
  }
  if (progress.current) parts.push(progress.current);
  return parts.join(' ');
}

function referenceText(task: AsyncTaskSnapshot): string {
  return [
    `Task ${task.taskId}`,
    `Status: ${task.status}`,
    task.summary,
    task.error ? stripStackTrace(task.error) : undefined,
    task.status === 'input-required' && task.awaited
      ? `Waiting for ${task.awaited}`
      : undefined,
  ]
    .filter(
      (part): part is string => typeof part === 'string' && part.length > 0,
    )
    .join('\n')
    .slice(0, REFERENCE_TEXT_MAX);
}
