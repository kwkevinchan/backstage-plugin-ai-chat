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

export { AuditedToolGateway } from './AuditedToolGateway';
export { OwnerOrShareAccessControl } from './OwnerOrShareAccessControl';
export { ToolsetScope, usableToolsets } from './ToolsetScope';
export { bindAttachments, toAttachmentRef } from './attachments';
export type { ImageSettings } from './attachments';
export { createAfterRun } from './afterRun';
export { buildRunRequest } from './buildRunRequest';
export {
  BUILT_IN_CONTEXT_PROVIDER_IDS,
  entityContextProvider,
  readableEntityRef,
  userContextProvider,
} from './entityContext';
export type { RunSettings } from './buildRunRequest';
export { resolveReferences } from './references';
export type { ReferenceInput, ReferenceSettings } from './references';
export {
  DEFAULT_MODEL_ID,
  HostModelClient,
  ModelCatalog,
  type ModelMetadata,
} from './models';
export type { AfterRun, HostEvent, QueueState } from './hostEvents';
export {
  createNotifyExpired,
  DEFAULT_NOTIFICATION_LINK_PATH,
} from './notifyExpired';
export type { NotifyExpired } from './notifyExpired';
export { createRunEnded, RUN_END_HOOK_TIMEOUT_MS } from './runEnded';
export type { RunEnded } from './runEnded';
export { RunSupervisor } from './RunSupervisor';
export type { ShareView } from './shareChanges';
export { RunTelemetry } from './RunTelemetry';
export type {
  RateLimitWaitRecord,
  RunEndRecord,
  TitleCallRecord,
} from './RunTelemetry';
export { errorStatusOf, modelErrorFields } from './modelErrors';
export type {
  LaunchRequest,
  RunHandle,
  RunSupervisorDeps,
} from './RunSupervisor';
export { CancelRun } from './usecases/CancelRun';
export { CreateSession } from './usecases/CreateSession';
export { DecideApproval } from './usecases/DecideApproval';
export type { DecisionResult } from './usecases/DecideApproval';
export { DeleteAttachment } from './usecases/DeleteAttachment';
export { DeleteSession } from './usecases/DeleteSession';
export { ExpireStaleRuns } from './usecases/ExpireStaleRuns';
export { FollowSession } from './usecases/FollowSession';
export type { FollowHandle } from './usecases/FollowSession';
export { ForkExpiredSession } from './usecases/ForkExpiredSession';
export { ForkSession } from './usecases/ForkSession';
export { GetExpiredSession } from './usecases/GetExpiredSession';
export { GetSession } from './usecases/GetSession';
export type { SessionView } from './usecases/GetSession';
export { InsertMessage } from './usecases/InsertMessage';
export { ListExpiredSessions } from './usecases/ListExpiredSessions';
export type { ExpiredSessionList } from './usecases/ListExpiredSessions';
export { ListModelInputs } from './usecases/ListModelInputs';
export type { StepModelInputView } from './usecases/ListModelInputs';
export { ListSessions } from './usecases/ListSessions';
export type { ListedSession } from './usecases/ListSessions';
export {
  NameSession,
  TITLE_PROMPT_MARK,
  TITLE_TIMEOUT_MS,
} from './usecases/NameSession';
export { ListSessionTools } from './usecases/ListSessionTools';
export type { SessionTool } from './usecases/ListSessionTools';
export { ListToolsets } from './usecases/ListToolsets';
export {
  DEFAULT_WATCHDOG_BATCH_SIZE,
  DEFAULT_WATCHDOG_ENABLED,
  DEFAULT_WATCHDOG_INTERVAL_SECONDS,
  DEFAULT_WATCHDOG_MAX_AGE_SECONDS,
  DEFAULT_WATCHDOG_MAX_BACKOFF_SECONDS,
  DEFAULT_WATCHDOG_ORPHAN_GRACE_SECONDS,
  PollAsyncTaskWatches,
  type AsyncTaskStatusCheckResult,
  type AsyncTaskWatchdogSettings,
} from './usecases/PollAsyncTaskWatches';
export { PurgeExpiredSessions } from './usecases/PurgeExpiredSessions';
export { PurgeUnusedAttachments } from './usecases/PurgeUnusedAttachments';
export { QueueService, queueViewOf } from './usecases/QueueService';
export type { QueueServiceDeps, QueueView } from './usecases/QueueService';
export { ReadAsyncTask } from './usecases/ReadAsyncTask';
export { ReauthAsyncTask } from './usecases/ReauthAsyncTask';
export { ReadAttachment, etagOf } from './usecases/ReadAttachment';
export { ResumeRun } from './usecases/ResumeRun';
export { SendMessage } from './usecases/SendMessage';
export { StartAsyncTask } from './usecases/StartAsyncTask';
export type { StartAsyncTaskResult } from './usecases/StartAsyncTask';
export { RevokeShare, ShareService } from './usecases/ShareService';
export type { ShareServiceDeps } from './usecases/ShareService';
export { StartNextQueued } from './usecases/StartNextQueued';
export { UploadAttachment } from './usecases/UploadAttachment';
export { UpdateSession } from './usecases/UpdateSession';
export {
  buildDraftModelInput,
  DEFAULT_DRAFT_EXPIRY_SECONDS,
  DEFAULT_PLAN_DRAFT_TIMEOUT_MS,
  DEFAULT_RENEW_DELEGATIONS_BATCH_SIZE,
  DelegatedCallEvaluator,
  DelegatedIdentityResolver,
  DelegatedRunExecutor,
  DelegationChainService,
  DelegationGrantService,
  DelegationPlanService,
  DelegationScheduler,
  DraftExecutionPlan,
  parseRawExecutionPlanDraft,
  PendingActionService,
  ProactiveReportService,
  ADD_PLAN_STEP_TOOL_ID,
  REDISPATCH_DELEGATION_STEP_TOOL_ID,
  RenewDelegations,
  type ChainInvalidatedEvent,
  type ConfirmDraftResult,
  type DelegatedCallDecision,
  type DelegatedCallEvaluatorOptions,
  type DelegatedIdentityResolverOptions,
  type DelegatedRunExecutorDeps,
  type DelegatedToolCall,
  type DelegationChainServiceDeps,
  type DelegationGrantServiceOptions,
  type DelegationPlanServiceOptions,
  type DelegationSchedulerDeps,
  type EvaluateDelegatedCallInput,
  type IssueGrantInput,
  type IssueSubGrantInput,
  type PendingActionServiceOptions,
  type ProactiveReportServiceOptions,
  type ProposePlanResult,
  type RenewDelegationsOptions,
  type RenewDelegationsSummary,
  type ResolvedBackstageUserToken,
  type RevokeChainInput,
  type RevokeDelegationInput,
} from './delegation';
