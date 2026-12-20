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

export {
  ATTACHMENT_TTL_HOURS,
  checkImage,
  cleanAttachmentName,
  DEFAULT_IMAGE_LIMITS,
  IMAGE_MEDIA_TYPES,
  isImageMediaType,
  type AttachmentMeta,
  type ImageLimits,
  type ImageMediaType,
} from './attachment';
export { callsAwaitingDecision, findToolCall, hasResult } from './approval';
export {
  AgentNotFound,
  AsyncTaskNotFound,
  AsyncTaskPollLimited,
  AsyncTaskReauthFailed,
  DirectStartRejected,
  BackendBusy,
  AttachmentInUse,
  AttachmentNotFound,
  AttachmentTooLarge,
  ChatDomainError,
  ChildSessionReadOnly,
  DelegatedApprovalForbidden,
  DelegatedReportInProgress,
  DelegationAlreadyActive,
  DelegationChainNotFound,
  DelegationDisabled,
  DelegationDraftConflict,
  DelegationDraftNotFound,
  DelegationDraftUserMessageMissing,
  DelegationIdpTokenRequired,
  EmptyMessage,
  ExpiredSessionNotFound,
  ImagesNotSupported,
  InsertLimitReached,
  InsertNotSupported,
  InvalidAttachment,
  InvalidShare,
  LiveSharingDisabled,
  ModelNotAllowed,
  ModelSelectionNotSupported,
  NoActiveRun,
  NotSessionOwner,
  NotTaskRequester,
  PendingActionConflict,
  PendingActionNotFound,
  QueueChanged,
  QueuedMessageNotFound,
  QueueFull,
  ReasoningNotSupported,
  RunAlreadyActive,
  RunNotFound,
  RunNotRunning,
  RunNotWaiting,
  SessionNotFound,
  ShareNotFound,
  ShuttingDown,
  TooManyActiveRuns,
  TooManyAttachments,
  TooManyImageBytes,
  TooManyPendingAttachments,
  TooManyReferences,
  ToolCallNotFound,
  ToolCallNotWaiting,
  UnknownAttachment,
  UnknownEntity,
  UnknownToolset,
  UnsupportedAttachmentType,
  UnreadMessages,
} from './errors';
export { normalizeEntityRef, type EntityFacts } from './entity';
export {
  DEFAULT_PAGE_SNAPSHOT_SETTINGS,
  redactPageText,
  sanitizePageContext,
  type PageSnapshotSettings,
} from './pageSnapshot';
export type { Principal } from './principal';
export {
  canAutoStart,
  DEFAULT_INSERT_MAX_PER_RUN,
  DEFAULT_QUEUE_MAX_MESSAGES,
  isNormalEnd,
  type PausedReason,
  type QueuedMessage,
} from './queue';
export { CREDENTIALS_MARGIN_SECONDS, runLimits } from './runLimits';
export { truncateText } from './text';
export type { LeasedRun, Run, RunKind } from './run';
export {
  DEFAULT_RETENTION_DAYS,
  isSessionExpired,
  sessionRetentionCutoff,
} from './retention';
export {
  allowsSessionRead,
  createShareScope,
  DEFAULT_LIVE_SHARE_LIMITS,
  isShareExpired,
  liveShareExpiry,
  MAX_SUBJECT_REF_LENGTH,
  normalizeSubjectRef,
  shareGrantsRead,
  shareModeOf,
  shareScope,
  updatedShareScope,
} from './share';
export type {
  LiveShareLimits,
  NewShare,
  Share,
  ShareChange,
  ShareMode,
  ShareRequest,
  ShareScope,
  ShareScopeInput,
} from './share';
export { assertOwner, isSessionOwner } from './session';
export type { NewSession, Session, SessionPatch } from './session';
export {
  GENERATED_TITLE_MAX_CHARS,
  TITLE_SOURCE_MAX_CHARS,
  conversationForTitle,
  normalizeSearchQuery,
  searchLikePattern,
  shouldAutoTitle,
  titleFromModelAnswer,
} from './sessionList';
export {
  NOT_SHARED_OUTPUT,
  effectiveShare,
  visibleItems,
  visibleSeqLimit,
} from './visibility';
export type { VisibleItem } from './visibility';
export { buildSystemPrompt } from './systemPrompt';
export {
  defaultToolsetIds,
  enabledTools,
  isEgress,
  matchesActionPattern,
  offeredToolsetIds,
  toolsetsOf,
  unsafeAllows,
} from './toolset';
export type { Toolset } from './toolset';
export {
  MAX_REDACT_DEPTH,
  OutputTooDeep,
  REDACTED,
  redactFields,
  toolOutputLimits,
} from './toolOutput';
export type { ToolOutputLimits, ToolOutputRule } from './toolOutput';
export {
  evaluateAutoApproveEligibility,
  FORBIDDEN_AUTO_APPROVE_TOOL_CATEGORIES,
  isDynamicStepLinkedToOpenDod,
  matchesAnyToolPattern,
  matchesToolPattern,
  narrowPlanForChild,
  sanitizeAndClampPlan,
  type AutoApproveEvaluation,
  type AutoApproveSkippedReason,
  type DelegationPlanOrigin,
  type DraftAvailableTool,
  type ExecutionPlanDraftInput,
  type PlanAutoApproveTemplate,
  type PlanUpperBoundTemplate,
  type RawExecutionPlanDraft,
} from './delegationPlan';
export {
  PROACTIVE_REPORT_BUDGET,
  PROACTIVE_REPORT_DOD,
  PROACTIVE_REPORT_STEP_ID,
  buildProactiveReportPlan,
  matchesBoundStatusInput,
  type BoundStatusInput,
} from './proactiveReportPlan';
export {
  deriveChildExecutionPlan,
  HARD_MAX_DELEGATION_DEPTH,
  HARD_MAX_DELEGATION_STEPS,
  type DeriveChildPlanInput,
  type DeriveChildPlanResult,
} from './delegationSubPlan';
export {
  readPendingActionApproval,
  withPendingActionApproval,
  type PendingActionApproval,
} from './pendingActionApproval';
