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
  type AsyncTaskTerminalStatus,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { useEffect, useState } from 'react';
import type { AiChatToolResultProps } from '../toolResults';
import { useAiChatPanel } from '../application/useAiChatPanel';
import { useAsyncTaskActions } from './asyncTaskActions';
import { useAsyncTaskSignals } from './asyncTaskSignals';
import { AiChatSafeLink } from './AiChatSafeLink';

const REFERENCE_TEXT_MAX = 4000;

/** How long to wait between reads while the status of the task is `unknown`. */
const UNKNOWN_POLL_MS = 60_000;
/** A `Retry-After` longer than this is not waited for in full. */
const RETRY_AFTER_MAX_MS = 5 * 60_000;

/**
 * The wait that a 429 asks for, in milliseconds; `undefined` when the answer
 * has no usable `Retry-After` in seconds.
 */
function retryAfterMs(response: Response): number | undefined {
  const header = response.headers.get('Retry-After');
  if (header === null) return undefined;
  const seconds = Number(header);
  if (!Number.isFinite(seconds) || seconds < 0) return undefined;
  return Math.min(seconds * 1000, RETRY_AFTER_MAX_MS);
}

/**
 * An answer that will not change on its own: a refusal such as 401, 403 or
 * 404 (no access, or the task is gone). 408 and 429 are asked to try later.
 */
function isFinalRefusal(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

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
  const [signalStatus, setSignalStatus] = useState<AsyncTaskTerminalStatus>();
  const [seen, setSeen] = useState(identity);
  if (identity !== seen) {
    setSeen(identity);
    setLive(parsed);
    setSignalStatus(undefined);
  }
  useTaskPolling(live, setLive, setSignalStatus, !props.readOnly);

  const task = live ?? parsed;
  if (!task) {
    const failed = props.status === 'failed';
    return (
      <div data-testid="async-task" data-status={failed ? 'failed' : 'working'}>
        <p>{failed ? 'Failed' : 'Working'}</p>
        {props.errorText ? <p>{stripStackTrace(props.errorText)}</p> : null}
      </div>
    );
  }
  return (
    <AsyncTaskCard
      task={task}
      displayStatus={signalStatus ?? task.status}
      readOnly={props.readOnly === true}
    />
  );
}

function AsyncTaskCard(props: {
  task: AsyncTaskSnapshot;
  displayStatus: AsyncTaskSnapshot['status'];
  readOnly: boolean;
}): JSX.Element {
  const { task, displayStatus } = props;
  const panel = useAiChatPanel();
  const error = task.error ? stripStackTrace(task.error) : undefined;
  const detailUrl =
    task.detailUrl && isHttpUrl(task.detailUrl) ? task.detailUrl : undefined;
  return (
    <div data-testid="async-task" data-status={displayStatus}>
      <p>{STATUS_LABEL[displayStatus]}</p>
      {task.status === 'input-required' && task.awaited ? (
        <p>Waiting for {task.awaited}</p>
      ) : null}
      {task.progress ? <p>{progressText(task)}</p> : null}
      {task.summary ? <p>{task.summary}</p> : null}
      {error ? <p>{error}</p> : null}
      {task.note ? <p>{task.note}</p> : null}
      {!props.readOnly ? <ReauthButton task={task} /> : null}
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

function ReauthButton(props: { task: AsyncTaskSnapshot }): JSX.Element | null {
  const actions = useAsyncTaskActions();
  const { task } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (
    !actions.tokenExchangeEnabled ||
    !actions.reauth ||
    task.reauthRequired !== true
  ) {
    return null;
  }
  if (
    task.requestedBy &&
    actions.viewerRef &&
    task.requestedBy !== actions.viewerRef
  ) {
    return null;
  }
  const reauth = actions.reauth;
  return (
    <p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError(undefined);
          reauth(task.sessionId, task.taskId).then(
            () => setBusy(false),
            (cause: unknown) => {
              setBusy(false);
              setError(
                cause instanceof Error
                  ? cause.message
                  : 'Could not sign in again.',
              );
            },
          );
        }}
      >
        Authorization expired. Sign in again to continue.
      </button>
      {error ? <span role="alert">{error}</span> : null}
    </p>
  );
}

function useTaskPolling(
  task: AsyncTaskSnapshot | undefined,
  setLive: (task: AsyncTaskSnapshot) => void,
  setSignalStatus: (status: AsyncTaskTerminalStatus | undefined) => void,
  enabled: boolean,
): void {
  const discovery = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);
  const signalSource = useAsyncTaskSignals();
  const sessionId = task?.sessionId;
  const taskId = task?.taskId;
  const terminal = task ? isTerminalAsyncTaskStatus(task.status) : true;
  useEffect(() => {
    if (!enabled || !sessionId || !taskId || terminal) return undefined;
    const session = sessionId;
    const id = taskId;
    let stopped = false;
    let inFlight = false;
    let pendingSignalStatus: AsyncTaskTerminalStatus | undefined;
    let delay = ASYNC_TASK_POLL_INITIAL_MS;
    // The wait that the last read asked for, used again when the tab shows.
    let pendingWait = delay;
    let timer = 0;
    let schedule: (ms: number) => void = () => undefined;
    async function readStatus(
      hintStatus?: AsyncTaskTerminalStatus,
    ): Promise<void> {
      if (stopped || document.hidden) return;
      inFlight = true;
      // The wait before the next read; `delay` is the backoff of the reads.
      let next: number;
      let rateLimited = false;
      try {
        const base = await discovery.getBaseUrl('ai-chat');
        const response = await fetchApi.fetch(
          `${base}${chatPaths.asyncTask(session, id)}`,
        );
        if (stopped) return;
        delay = Math.min(delay * 2, ASYNC_TASK_POLL_MAX_MS);
        next = delay;
        if (response.ok) {
          const body: unknown = await response.json();
          if (isAsyncTaskSnapshot(body)) {
            const snapshot = publicAsyncTask(body);
            setSignalStatus(undefined);
            setLive(snapshot);
            if (isTerminalAsyncTaskStatus(snapshot.status)) {
              stopped = true;
              return;
            }
            // The source does not know the task: ask less often.
            if (snapshot.status === 'unknown') next = UNKNOWN_POLL_MS;
          }
        } else if (isFinalRefusal(response.status)) {
          // No access, or the task is gone: asking again will not change it.
          stopped = true;
          return;
        } else if (response.status === 429) {
          rateLimited = true;
          const fallbackStatus = hintStatus ?? pendingSignalStatus;
          if (fallbackStatus) {
            // Update the displayed status immediately; keep polling for full content.
            setSignalStatus(fallbackStatus);
          }
          next = Math.max(delay, retryAfterMs(response) ?? delay);
        }
      } catch {
        delay = Math.min(delay * 2, ASYNC_TASK_POLL_MAX_MS);
        next = delay;
      } finally {
        inFlight = false;
      }
      if (stopped) return;
      if (rateLimited) {
        // Respect Retry-After (or polling backoff) instead of firing an immediate retry.
        pendingSignalStatus = undefined;
      } else if (pendingSignalStatus !== undefined) {
        const queuedStatus = pendingSignalStatus;
        pendingSignalStatus = undefined;
        if (!document.hidden) {
          void readStatus(queuedStatus);
          return;
        }
        pendingSignalStatus = queuedStatus;
      }
      pendingWait = next;
      if (!stopped && !document.hidden) schedule(next);
    }
    schedule = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void readStatus();
      }, ms);
    };
    const onVisibility = () => {
      if (document.hidden || stopped) return;
      if (pendingSignalStatus !== undefined && !inFlight) {
        const queuedStatus = pendingSignalStatus;
        pendingSignalStatus = undefined;
        window.clearTimeout(timer);
        void readStatus(queuedStatus);
        return;
      }
      schedule(pendingWait);
    };
    let unsubscribeSignal: (() => void) | undefined;
    if (signalSource) {
      try {
        unsubscribeSignal = signalSource.subscribe(event => {
          if (stopped || event.sessionId !== session || event.taskId !== id) {
            return;
          }
          if (inFlight || document.hidden) {
            pendingSignalStatus = event.status;
            return;
          }
          window.clearTimeout(timer);
          void readStatus(event.status);
        });
      } catch {
        // Keep polling fallback active when the signal source fails.
      }
    }
    document.addEventListener('visibilitychange', onVisibility);
    schedule(delay);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      try {
        unsubscribeSignal?.();
      } catch {
        // Ignore teardown errors from an unavailable signal transport.
      }
    };
  }, [
    discovery,
    enabled,
    fetchApi,
    sessionId,
    setLive,
    setSignalStatus,
    signalSource,
    taskId,
    terminal,
  ]);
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
