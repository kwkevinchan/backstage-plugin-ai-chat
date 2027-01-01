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
export { ToolsetScope, usableToolsets } from './ToolsetScope';
export {
  bindAttachments,
  resolveSessionImagesEnabled,
  toAttachmentRef,
} from './attachments/attachments';
export type { ImageSettings } from './attachments/attachments';
export { createAfterRun } from './run/afterRun';
export { buildRunRequest } from './run/buildRunRequest';
export {
  BUILT_IN_CONTEXT_PROVIDER_IDS,
  entityContextProvider,
  readableEntityRef,
  userContextProvider,
} from './page/entityContext';
export type { RunSettings } from './run/buildRunRequest';
export {
  DEFAULT_PAGE_CONTEXT_SETTINGS,
  resolvePageContextForMessage,
  type PageContextSettings,
  type ResolvePageContextDeps,
} from './page/pageContext';
export { resolveReferences } from './page/references';
export type { ReferenceInput, ReferenceSettings } from './page/references';
export {
  DEFAULT_MODEL_ID,
  ModelCatalog,
  type ModelMetadata,
} from './models/ModelCatalog';
export { HostModelClient } from './models/HostModelClient';
export type { AfterRun, HostEvent, QueueState } from './run/hostEvents';
export {
  createNotifyExpired,
  DEFAULT_NOTIFICATION_LINK_PATH,
} from './run/notifyExpired';
export type { NotifyExpired } from './run/notifyExpired';
export { createRunEnded, RUN_END_HOOK_TIMEOUT_MS } from './run/runEnded';
export type { RunEnded } from './run/runEnded';
export { RunSupervisor } from './run/RunSupervisor';
export type { ShareView } from './share/shareChanges';
export { RunTelemetry } from './RunTelemetry';
export type {
  ModelRequestOutcome,
  ModelRequestRecord,
  RateLimitWaitRecord,
  RunEndRecord,
  TitleCallRecord,
} from './RunTelemetry';
export { errorStatusOf, modelErrorFields } from './models/modelErrors';
export type {
  LaunchRequest,
  RunHandle,
  RunSupervisorDeps,
} from './run/RunSupervisor';
export { CancelRun } from './run/CancelRun';
export { CreateSession } from './session/CreateSession';
export { Conversations } from './conversations/Conversations';
export {
  CROSS_SESSION_TOOL_IDS,
  CrossSessionToolGateway,
  type CrossSessionSettings,
} from './conversations/CrossSessionToolGateway';
export { RunPolicyToolGateway } from './RunPolicyToolGateway';
export { DecideApproval } from './run/DecideApproval';
export type { DecisionResult } from './run/DecideApproval';
export { DeleteAttachment } from './attachments/DeleteAttachment';
export { DeleteSession } from './session/DeleteSession';
export { ExpireStaleRuns } from './run/ExpireStaleRuns';
export { FollowSession } from './run/FollowSession';
export type { FollowHandle } from './run/FollowSession';
export { ForkExpiredSession } from './share/ForkExpiredSession';
export { ForkSession } from './share/ForkSession';
export { GetExpiredSession } from './session/GetExpiredSession';
export { GetSession } from './session/GetSession';
export type { SessionView } from './session/GetSession';
export { InsertMessage } from './run/InsertMessage';
export { ListExpiredSessions } from './session/ListExpiredSessions';
export type { ExpiredSessionList } from './session/ListExpiredSessions';
export { ListModelInputs } from './session/ListModelInputs';
export type { StepModelInputView } from './session/ListModelInputs';
export { ListSessions } from './session/ListSessions';
export type { ListedSession } from './session/ListSessions';
export {
  NameSession,
  TITLE_PROMPT_MARK,
  TITLE_TIMEOUT_MS,
} from './session/NameSession';
export { ListSessionTools } from './session/ListSessionTools';
export type { SessionTool } from './session/ListSessionTools';
export { ListToolsets } from './session/ListToolsets';
export { PurgeExpiredSessions } from './session/PurgeExpiredSessions';
export { PurgeUnusedAttachments } from './attachments/PurgeUnusedAttachments';
export { QueueService, queueViewOf } from './queue/QueueService';
export type { QueueServiceDeps, QueueView } from './queue/QueueService';
export { ReadAsyncTask } from './asyncTasks/ReadAsyncTask';
export { ListBackgroundTasks } from './backgroundTasks/ListBackgroundTasks';
export { ReauthAsyncTask } from './asyncTasks/ReauthAsyncTask';
export { ReadAttachment, etagOf } from './attachments/ReadAttachment';
export { ResumeRun } from './run/ResumeRun';
export { RetryRun } from './run/RetryRun';
export { SendMessage } from './run/SendMessage';
export { StartAsyncTask } from './asyncTasks/StartAsyncTask';
export type { StartAsyncTaskResult } from './asyncTasks/StartAsyncTask';
export { ShareService } from './share/ShareService';
export type { ShareServiceDeps } from './share/ShareService';
export { StartNextQueued } from './run/StartNextQueued';
export { SendQueuedNow } from './queue/SendQueuedNow';
export { UploadAttachment } from './attachments/UploadAttachment';
export { UpdateSession } from './session/UpdateSession';
export {
  DEFAULT_PLAN_DRAFT_TIMEOUT_MS,
  callbackErrorRedirect,
  DelegationService,
  DraftExecutionPlan,
  type DraftExecutionPlanOptions,
  LIST_DELEGATION_WORKSPACES_TOOL_ID,
  PROPOSE_DELEGATION_TOOL_ID,
  ProposeDelegationToolGateway,
  type DeliverDelegationResultInput,
  type DraftItemReader,
} from './delegation';
