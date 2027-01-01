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

import { emptyExtensions } from '@kwkevinchan/ai-chat-harness';
import { withoutChatFields } from '../../adapters/asyncTasks/dispatchInput';
import { dispatchAuth } from '../../adapters/tokenExchange/context';
import { encryptTicket } from '../../adapters/tokenExchange/jwe';
import {
  AuditedToolGateway,
  CancelRun,
  CreateSession,
  DecideApproval,
  DeleteAttachment,
  DeleteSession,
  ExpireStaleRuns,
  FollowSession,
  ForkExpiredSession,
  ForkSession,
  GetExpiredSession,
  GetSession,
  InsertMessage,
  ListBackgroundTasks,
  ListExpiredSessions,
  ListModelInputs,
  ListSessions,
  ListSessionTools,
  ListToolsets,
  PurgeExpiredSessions,
  PurgeUnusedAttachments,
  QueueService,
  SendQueuedNow,
  ReadAsyncTask,
  ReadAttachment,
  ReauthAsyncTask,
  ResumeRun,
  RetryRun,
  SendMessage,
  ShareService,
  StartAsyncTask,
  UpdateSession,
  UploadAttachment,
  type DelegationService,
  type ImageSettings,
  type ModelCatalog,
  type ReferenceSettings,
  type RunSettings,
  type RunTelemetry,
  Conversations,
} from '../../application';
import type { ActivityNotifier } from '../../application/run/notifyActivity';
import {
  DEFAULT_APPROVAL_TIMEOUT_SECONDS,
  DEFAULT_INSERT_MAX_PER_RUN,
  DEFAULT_LIVE_SHARE_LIMITS,
  DEFAULT_QUEUE_MAX_MESSAGES,
  DEFAULT_RETENTION_DAYS,
  type PageSnapshotSettings,
} from '../../domain';
import type { HostPorts } from '../../host';
import type { RunLoop } from './runLoop';

type UseCaseDeps = {
  ports: HostPorts;
  loop: RunLoop;
  models: ModelCatalog;
  settings: RunSettings;
  images: ImageSettings;
  references: ReferenceSettings;
  pageSnapshot: PageSnapshotSettings;
  telemetry: RunTelemetry;
  notify: ActivityNotifier;
  delegation: DelegationService | undefined;
};

/** The use cases that the routes, the schedules and the actions call. */
export function createUseCases(deps: UseCaseDeps) {
  const sessions = sessionUseCases(deps);
  const runs = runUseCases(deps);
  const { queueBridged, ...queue } = queueUseCases(deps, runs.cancelRun);
  const attachments = attachmentUseCases(deps);
  return {
    conversations: new Conversations({
      ...conversationDeps(deps),
      createSession: sessions.createSession,
      sendMessage: runs.sendMessage,
      queueMessage: { queueBridged },
      cancelRun: runs.cancelRun,
      uploadAttachment: attachments.uploadAttachment,
      deleteAttachment: attachments.deleteAttachment,
    }),
    ...sessions,
    ...runs,
    ...queue,
    ...shareUseCases(deps),
    ...attachments,
    ...expiredSessionUseCases(deps),
    ...asyncTaskUseCases(deps),
    ...backgroundTaskUseCases(deps),
    ...(deps.delegation && { delegations: deps.delegation }),
  };
}

function sessionUseCases(deps: UseCaseDeps) {
  const { ports, loop, models, pageSnapshot, notify, delegation } = deps;
  const { items, sessions, runs, queue, agents, clock, logger } = ports;
  const { shares, access, entities } = ports;
  const extensions = ports.extensions ?? emptyExtensions();
  return {
    createSession: new CreateSession({
      sessions,
      agents,
      entities,
      access,
      models,
    }),
    getSession: new GetSession({
      sessions,
      runs,
      items,
      queue,
      shares,
      access,
      clock,
      ...(delegation && {
        reconcileDelegationReports: input =>
          delegation.reconcileFallbackReports(input),
      }),
    }),
    listSessions: new ListSessions({ sessions, access, runs, items }),
    updateSession: new UpdateSession({
      sessions,
      runs,
      agents,
      access,
      models,
      notify,
      logger,
      runEnded: loop.runEnded,
      delegationEnabled: Boolean(delegation),
      ...(delegation && {
        hasActiveDelegation: sessionId =>
          delegation.hasActiveDelegation(sessionId),
      }),
    }),
    deleteSession: new DeleteSession({
      sessions,
      access,
      runs,
      ...(delegation && {
        hasActiveDelegation: sessionId =>
          delegation.hasActiveDelegation(sessionId),
      }),
    }),
    followSession: new FollowSession({
      sessions,
      runs,
      items,
      supervisor: loop.supervisor,
      shares,
      access,
      clock,
      logger,
    }),
    listToolsets: new ListToolsets({ agents, access }),
    listSessionTools: new ListSessionTools({
      sessions,
      access,
      tools: ports.tools,
      agents,
      models,
      ...(ports.settings.toolLoading !== undefined && {
        toolLoading: ports.settings.toolLoading,
      }),
      pageSnapshot,
      skills: extensions.skills,
      skillProviders: extensions.skillProviders,
    }),
    listModelInputs: new ListModelInputs({
      sessions,
      shares,
      access,
      runs,
      items,
      modelInputs: ports.modelInputs,
      ...(ports.prompts !== undefined && { prompts: ports.prompts }),
    }),
  };
}

function conversationDeps(deps: UseCaseDeps) {
  const { ports, models, images } = deps;
  return {
    sessions: ports.sessions,
    access: ports.access,
    runs: ports.runs,
    items: ports.items,
    queue: ports.queue,
    agents: ports.agents,
    models,
    images,
    runtimes: ports.agentRuntimes,
    approvalTimeoutSeconds:
      ports.approvalTimeoutSeconds ?? DEFAULT_APPROVAL_TIMEOUT_SECONDS,
    clock: ports.clock,
    logger: ports.logger,
  };
}

/** What a message of the user goes through before it is in the session. */
function messageDeps(deps: UseCaseDeps) {
  const { ports, models, images, references, pageSnapshot } = deps;
  return {
    attachments: ports.attachments,
    images,
    entities: ports.entities,
    references,
    pageSnapshot,
    pageContext: ports.pageContext,
    tools: ports.tools,
    agents: ports.agents,
    models,
    runtimes: ports.agentRuntimes,
  };
}

function runUseCases(deps: UseCaseDeps) {
  const { ports, loop, models, settings, pageSnapshot, notify } = deps;
  const { items, sessions, runs, agents, audit, clock, logger, access } = ports;
  const { supervisor, runEnded, notifyExpired } = loop;
  /** What every use case that starts or continues a run needs. */
  const launch = {
    sessions,
    access,
    runs,
    items,
    supervisor,
    agents,
    models,
    clock,
    settings,
    notify,
    logger,
  };
  return {
    sendMessage: new SendMessage({ ...launch, ...messageDeps(deps), audit }),
    retryRun: new RetryRun({ ...launch, audit }),
    decideApproval: new DecideApproval({
      ...launch,
      audit,
      pageSnapshot,
      runEnded,
    }),
    resumeRun: new ResumeRun({ ...launch, runEnded }),
    cancelRun: new CancelRun({
      sessions,
      runs,
      shares: ports.shares,
      access,
      supervisor,
      audit,
      notify,
      logger,
      runEnded,
      cancelSignal: ports.cancelSignal,
    }),
    expireStaleRuns: new ExpireStaleRuns({
      runs,
      logger,
      notify,
      sessions,
      runEnded,
      notifyExpired,
      audit,
    }),
  };
}

function queueUseCases(
  deps: UseCaseDeps,
  cancelRun: Pick<CancelRun, 'execute'>,
) {
  const { ports, loop, images } = deps;
  const { items, sessions, runs, queue, shares, access, logger } = ports;
  const service = new QueueService({
    ...messageDeps(deps),
    sessions,
    shares,
    access,
    queue,
    runs,
    maxMessages: ports.queueMaxMessages ?? DEFAULT_QUEUE_MAX_MESSAGES,
    maxInsertsPerRun: ports.insertMaxPerRun ?? DEFAULT_INSERT_MAX_PER_RUN,
    maxImageBytesPerInput: images.maxBytesPerInput,
    startNext: loop.startNext,
    logger,
  });
  return {
    insertMessage: new InsertMessage({
      ...messageDeps(deps),
      sessions,
      access,
      items,
      runs,
      logger,
    }),
    insertQueuedMessage: { execute: service.insert.bind(service) },
    queueMessage: { execute: service.queue.bind(service) },
    updateQueuedMessage: { execute: service.update.bind(service) },
    deleteQueuedMessage: { execute: service.remove.bind(service) },
    reorderQueue: { execute: service.reorder.bind(service) },
    listQueue: { execute: service.list.bind(service) },
    resumeQueue: { execute: service.resume.bind(service) },
    sendQueuedNow: new SendQueuedNow({
      sessions,
      access,
      queue,
      runs,
      supervisor: loop.supervisor,
      cancelRun,
      startNext: loop.startNext,
    }),
    queueBridged: service.queueBridged.bind(service),
  };
}

function shareUseCases({ ports }: UseCaseDeps) {
  const { items, sessions, shares, access, audit, clock, ids } = ports;
  const service = new ShareService({
    sessions,
    access,
    shares,
    items,
    audit,
    clock,
    ids,
    live: ports.liveShares ?? DEFAULT_LIVE_SHARE_LIMITS,
    signedInUsers: ports.signedInUsers ?? { enabled: true },
    recipients: ports.recipients,
  });
  return {
    listShares: { execute: service.list.bind(service) },
    searchShareRecipients: {
      execute: service.searchRecipients.bind(service),
    },
    shareSession: { execute: service.share.bind(service) },
    updateShare: { execute: service.update.bind(service) },
    revokeShare: { execute: service.revoke.bind(service) },
    forkSession: new ForkSession({
      sessions,
      items,
      attachments: ports.attachments,
      shares,
      access,
      agents: ports.agents,
      entities: ports.entities,
      audit,
      clock,
      ids,
    }),
  };
}

function attachmentUseCases({ ports, models, images }: UseCaseDeps) {
  const { sessions, access, attachments, clock } = ports;
  return {
    uploadAttachment: new UploadAttachment({
      sessions,
      access,
      attachments,
      images,
      agents: ports.agents,
      models,
      runtimes: ports.agentRuntimes,
    }),
    readAttachment: new ReadAttachment({
      sessions,
      attachments,
      shares: ports.shares,
      access,
      items: ports.items,
      clock,
    }),
    deleteAttachment: new DeleteAttachment({
      sessions,
      access,
      attachments,
      audit: ports.audit,
    }),
    purgeUnusedAttachments: new PurgeUnusedAttachments({ attachments, clock }),
  };
}

function expiredSessionUseCases({ ports, telemetry }: UseCaseDeps) {
  const { sessions, access, audit, clock, expiredSessions } = ports;
  const getExpiredSession = new GetExpiredSession({
    access,
    expired: expiredSessions,
  });
  return {
    purgeExpiredSessions: new PurgeExpiredSessions({
      sessions,
      clock,
      retentionDays: ports.retentionDays ?? DEFAULT_RETENTION_DAYS,
      ...(expiredSessions && {
        expired: { store: expiredSessions.store, audit },
      }),
      telemetry,
    }),
    listExpiredSessions: new ListExpiredSessions({
      access,
      expired: expiredSessions,
    }),
    getExpiredSession,
    forkExpiredSession: new ForkExpiredSession({
      getExpiredSession,
      sessions,
      access,
      agents: ports.agents,
      entities: ports.entities,
      audit,
      ids: ports.ids,
    }),
  };
}

function asyncTaskUseCases({ ports, loop, settings }: UseCaseDeps) {
  const { items, sessions, shares, access, clock, logger } = ports;
  const { dispatch, asyncTasks } = ports;
  return {
    startAsyncTask: new StartAsyncTask({
      sessions,
      access,
      runs: ports.runs,
      items,
      tools: new AuditedToolGateway(ports.tools, ports.audit, logger),
      agents: ports.agents,
      sources: dispatch?.sources ?? [],
      dispatchAuth,
      cleanInput: withoutChatFields,
      clock,
      ids: ports.ids,
      logger,
      settings,
      supervisor: loop.supervisor,
      ...(ports.heartbeatMs !== undefined && {
        heartbeatMs: ports.heartbeatMs,
      }),
    }),
    reauthAsyncTask: new ReauthAsyncTask({
      sessions,
      access,
      items,
      dispatchAuth,
      tokenExchange: dispatch?.tokenExchange,
      exchange: dispatch?.exchange,
      signaler: dispatch?.signaler,
      encrypt: (claims, key) => encryptTicket(claims, Buffer.from(key)),
      clock,
      logger,
    }),
    readAsyncTask: new ReadAsyncTask({
      sessions,
      shares,
      access,
      items,
      clock,
      refresher: asyncTasks?.refresher,
      limiter: asyncTasks?.limiter,
      refreshTimeoutMs: asyncTasks?.refreshTimeoutMs,
      index: ports.asyncTaskIndex,
      isTaskDispatch: ports.isTaskDispatch,
    }),
  };
}

function backgroundTaskUseCases({ ports, delegation }: UseCaseDeps) {
  const { items, sessions, access, clock, dispatch } = ports;
  return {
    listBackgroundTasks: new ListBackgroundTasks({
      sessions,
      access,
      items,
      clock,
      tasks: ports.asyncTaskIndex,
      delegations: delegation,
      sourceTitles: new Map(
        (dispatch?.sources ?? []).flatMap(source =>
          source.directStart?.title
            ? [[source.id, source.directStart.title] as const]
            : [],
        ),
      ),
    }),
  };
}
