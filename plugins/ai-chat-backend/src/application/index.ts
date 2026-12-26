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
export { createAfterRun } from './run/afterRun';
export { buildRunRequest } from './run/buildRunRequest';
export {
  BUILT_IN_CONTEXT_PROVIDER_IDS,
  entityContextProvider,
  readableEntityRef,
  userContextProvider,
} from './entityContext';
export type { RunSettings } from './run/buildRunRequest';
export {
  DEFAULT_PAGE_CONTEXT_SETTINGS,
  resolvePageContextForMessage,
  type PageContextSettings,
  type ResolvePageContextDeps,
} from './pageContext';
export { resolveReferences } from './references';
export type { ReferenceInput, ReferenceSettings } from './references';
export {
  DEFAULT_MODEL_ID,
  HostModelClient,
  ModelCatalog,
  type ModelMetadata,
} from './models';
export type { AfterRun, HostEvent, QueueState } from './run/hostEvents';
export {
  createNotifyExpired,
  DEFAULT_NOTIFICATION_LINK_PATH,
} from './run/notifyExpired';
export type { NotifyExpired } from './run/notifyExpired';
export { createRunEnded, RUN_END_HOOK_TIMEOUT_MS } from './run/runEnded';
export type { RunEnded } from './run/runEnded';
export { RunSupervisor } from './run/RunSupervisor';
export type { ShareView } from './shareChanges';
export { RunTelemetry } from './RunTelemetry';
export type {
  ModelRequestOutcome,
  ModelRequestRecord,
  RateLimitWaitRecord,
  RunEndRecord,
  TitleCallRecord,
} from './RunTelemetry';
export { errorStatusOf, modelErrorFields } from './modelErrors';
export type {
  LaunchRequest,
  RunHandle,
  RunSupervisorDeps,
} from './run/RunSupervisor';
export { CancelRun } from './run/CancelRun';
export { CreateSession } from './usecases/CreateSession';
export { DecideApproval } from './run/DecideApproval';
export type { DecisionResult } from './run/DecideApproval';
export { DeleteAttachment } from './usecases/DeleteAttachment';
export { DeleteSession } from './usecases/DeleteSession';
export { ExpireStaleRuns } from './run/ExpireStaleRuns';
export { FollowSession } from './run/FollowSession';
export type { FollowHandle } from './run/FollowSession';
export { ForkExpiredSession } from './usecases/ForkExpiredSession';
export { ForkSession } from './usecases/ForkSession';
export { GetExpiredSession } from './usecases/GetExpiredSession';
export { GetSession } from './usecases/GetSession';
export type { SessionView } from './usecases/GetSession';
export { InsertMessage } from './run/InsertMessage';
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
export { PurgeExpiredSessions } from './usecases/PurgeExpiredSessions';
export { PurgeUnusedAttachments } from './usecases/PurgeUnusedAttachments';
export { QueueService, queueViewOf } from './usecases/QueueService';
export type { QueueServiceDeps, QueueView } from './usecases/QueueService';
export { ReadAsyncTask } from './asyncTasks/ReadAsyncTask';
export { ReauthAsyncTask } from './asyncTasks/ReauthAsyncTask';
export { ReadAttachment, etagOf } from './usecases/ReadAttachment';
export { ResumeRun } from './run/ResumeRun';
export { RetryRun } from './run/RetryRun';
export { SendMessage } from './run/SendMessage';
export { StartAsyncTask } from './asyncTasks/StartAsyncTask';
export type { StartAsyncTaskResult } from './asyncTasks/StartAsyncTask';
export { RevokeShare, ShareService } from './usecases/ShareService';
export type { ShareServiceDeps } from './usecases/ShareService';
export { StartNextQueued } from './run/StartNextQueued';
export { UploadAttachment } from './usecases/UploadAttachment';
export { UpdateSession } from './usecases/UpdateSession';
export {
  buildDraftModelInput,
  computeOfflineScopes,
  DEFAULT_DRAFT_EXPIRY_SECONDS,
  DEFAULT_OAUTH_STATE_TTL_SECONDS,
  DEFAULT_PLAN_DRAFT_TIMEOUT_MS,
  DELIVER_DELEGATION_RESULT_ACTION_ID,
  DelegationService,
  DraftExecutionPlan,
  type DraftExecutionPlanOptions,
  formatDelegationReport,
  parseRawExecutionPlanDraft,
  PROPOSE_DELEGATION_TOOL_ID,
  ProposeDelegationToolGateway,
  type CompleteOfflineAuthResult,
  type DelegationServiceOptions,
  type DeliverDelegationResultInput,
  type DraftItemReader,
} from './delegation';
