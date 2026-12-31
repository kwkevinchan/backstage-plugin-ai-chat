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
  createTranslationRef,
  type TranslationFunction,
} from '@backstage/frontend-plugin-api';

/**
 * The sentences of the chat, in English and Traditional Chinese (`zh-TW`).
 * Short labels, such as buttons, statuses and column headers, are always in
 * English and not in here.
 *
 * @alpha
 */
export const aiChatTranslationRef = createTranslationRef({
  id: 'plugin.ai-chat',
  messages: {
    a2aAuth: {
      denied:
        'A2A authorization was denied. Authorize again when you are ready to continue the task.',
      expired:
        'A2A authorization expired or was already completed. Please start authorizing again.',
      failed: 'A2A authorization failed ({{code}}). Please try again.',
      issuer:
        'A2A authorization failed issuer verification. Contact your administrator.',
      missingCode:
        'A2A authorization returned without an authorization code. Please try again.',
      notCompleted: 'Could not complete A2A authorization. Please try again.',
      signIn: 'Sign in to this external agent to continue the paused task.',
    },
    approvalCard: {
      asksForChange:
        'This action changes something. It runs only after you approve it.',
      asksForPage:
        'Allow AI to read the content of the page you are currently viewing.',
      asksForPolicy:
        'The policy of your administrator asks for your approval before this action runs.',
      input: 'Input that will run, exactly as shown',
      standalonePage:
        'You are on the standalone AI Chat page, which cannot capture another page. To share a target page, return to that page and click Allow in the sidebar panel, or click Deny here so the assistant can continue without page content.',
    },
    artifact: {
      downloadFailed: 'Could not download {{name}}.',
      previewFailed: 'Could not load preview for {{name}}.',
    },
    attachments: {
      gone: '{{name}}. The image no longer exists.',
      notUploaded: '{{name}} is not uploaded.',
      tooLarge: 'This image is over the size limit of {{size}}.',
      tooMany_one: 'A message can have at most {{count}} image.',
      tooMany_other: 'A message can have at most {{count}} images.',
      uploadFailed: 'The image could not be uploaded.',
      wrongType: 'Only PNG, JPEG, WebP and GIF images can be attached.',
    },
    // The sentences of the backend, which sends a code with them.
    backendError: {
      draftDecided:
        'Draft {{draftId}} is no longer awaiting confirmation ({{status}})',
      draftDecidedOnly: 'Draft {{draftId}} is no longer awaiting confirmation',
      draftEmptySteps:
        'Execution plan draft must contain at least one valid step',
      draftFormatInvalid:
        'Draft model output is not a valid execution plan JSON object',
      draftTimeout: 'Execution plan drafting timed out',
      entityDenied:
        'Target entity "{{entityRef}}" is blocked by delegation policy',
      expiredSessionNotFound: 'There is no expired session {{sessionId}}',
      imageTooLarge: 'An image may be at most {{maxBytes}} bytes',
      imageTypeNotSupported:
        'The type {{mediaType}} is not supported. Use PNG, JPEG, WebP or GIF.',
      imagesNotSupported: 'The model cannot read images',
      liveSharingDisabled:
        'The administrator does not allow shares that keep updating',
      memoryFull:
        'Personal memory limit ({{limit}}) reached and all remaining memories are long-term. Organize or delete unused memories to store new ones.',
      memoryTooLong: 'Memory content must be at most {{max}} characters',
      modelNotAllowed: 'Model {{modelId}} is not allowed for this agent',
      pollLimited: 'Too many task status requests. Try again in a minute.',
      runAlreadyActive:
        'Session {{sessionId}} already has a run that has not ended',
      runChanged: 'The run changed in the meantime. Try again.',
      runNotWaiting: 'Run {{runId}} does not wait for an approval',
      sessionNotFound: 'There is no session {{sessionId}}',
      shareNotFound: 'There is no share {{shareId}}',
      signInRequired:
        'Complete authorization so a delegation credential can be sealed for this workflow',
      signedInSharingDisabled:
        'The administrator does not allow shares with every signed-in user',
      tooManyImageBytes:
        'The messages of run {{runId}} may have {{max}} bytes of images in all',
      tooManyImages: 'A message may have at most {{max}} images',
      tooManyPendingImages:
        'Session {{sessionId}} has {{max}} images that are in no message yet',
      tooManyReferences: 'A message may have at most {{max}} references',
      tooManyRuns:
        'You have {{limit}} runs going on. Wait for one to end, or stop one.',
      toolCallNotWaiting: 'Tool call {{callId}} does not wait for a decision',
    },
    backgroundTasks: {
      description: 'Delegations and async tasks from all your conversations.',
      empty: 'No background tasks.',
      stepWaits: 'Step awaiting approval: {{title}}',
    },
    catalogPicker: {
      empty: 'No entity found.',
      searchHint: 'Search by name or title',
    },
    composer: {
      hintAfterSend: 'After you send, the queue continues when this run ends.',
      hintWaiting:
        'An action waits for your decision. New messages can only be queued; they are sent when the run ends.',
      placeholder:
        'Write a message (Enter sends, Shift+Enter starts a new line)',
      placeholderRunning:
        'Write a message (Enter adds it to the run, Ctrl/Cmd+Enter queues it, Shift+Enter starts a new line)',
      placeholderWaiting:
        'Write a message to queue (Enter or Ctrl/Cmd+Enter queues)',
      tooLong:
        'Message exceeds the {{max}}-character limit ({{length}} / {{max}}). Shorten it before sending.',
    },
    contextGauge: {
      critical:
        '{{usage}} — Approaching context limit; older steps will be summarized automatically.',
    },
    conversation: {
      busyWait: 'The server is busy. Trying again...',
      contextTrimmed:
        'Earlier content was left out of what the assistant reads.',
      empty:
        'Ask a question. The assistant can use the actions of Backstage as you. Actions that only read run at once; every action that changes something waits for your approval here.',
      loading: 'Loading the conversation...',
      summarizing: 'Summarizing the earlier part of the conversation...',
      unread: 'The agent did not read this message.',
    },
    conversationList: {
      activeDelegation:
        'This conversation still has an active background delegation. Stop it or wait for it to finish before archiving or deleting.',
      expiredEmpty:
        'No expired conversations. A conversation that the retention removes is kept here, read-only.',
      loading: 'Loading conversations...',
      recentEmpty: 'No recent conversations',
    },
    confirmDialog: {
      archiveBody:
        '“{{title}}” has an action waiting for your approval. Archiving it cancels the pending approval.',
      archiveTitle: 'Archive conversation with pending approval?',
      deleteApproval:
        'This conversation has a pending approval that will be cancelled.',
      deleteArchive:
        'You can archive it instead to hide it from your active list.',
      deleteBody:
        'This permanently deletes “{{title}}”, including all messages and attachments. This cannot be undone.',
      deleteTitle: 'Delete conversation?',
    },
    delegationEnd: {
      workflowClosedWithoutResult:
        'Delegation workflow closed without finalizing a result',
      workflowEndedWithoutResult:
        'Delegation workflow ended without a finalized result',
      workflowNotFound: 'Delegation workflow not found in Temporal',
      approvalTimeout: 'Nobody approved the step in time.',
      circuitBreaker:
        'The delegation stopped because too many steps failed in a row.',
      executionTimeout: 'The delegation reached its time limit.',
      planExpired: 'The plan expired before the delegation could start.',
      stepFailed: 'A step failed.',
      stoppedByUser: 'The delegation was stopped by a user.',
      tokenBudgetExceeded: 'The delegation used up its token budget.',
      toolCallBudgetExceeded: 'The delegation used up its tool call budget.',
      workflowCancelled: 'The workflow of the delegation was cancelled.',
      workspaceLost:
        'The workspace of the delegation was lost while a step ran.',
    },
    delegationPlan: {
      agentLimits:
        'The token, tool call, and time limits apply to agent steps only. A workflow step, and a step that opens a pull request, uses its own limits.',
      noInput: 'No workflow input',
      title: 'Confirm delegated execution plan',
      writeSteps:
        'Write access requested — this plan includes write or workflow steps',
      writeTools:
        'Write access requested — unattended write tools ({{number}}) will run without asking again',
    },
    delegationProposal: {
      failed: 'Could not propose a delegation.',
      missing: 'Provide the missing details below so a plan can be drafted:',
      noPlan: 'No delegation plan was created',
      noPlanMissing: 'No delegation plan was created — more information needed',
    },
    delegations: {
      addedByAgent: 'Added by the agent after you confirmed the plan',
      authorizationFailed: 'Delegation authorization failed: {{error}}',
      offlineTokenRequired:
        'Delegation authorization failed: the identity provider did not issue an offline token. Ask an administrator to check the offline_access scope and role settings.',
      childWaits: 'Child workflow awaiting approval',
      childWaitsNamed: 'Child workflow awaiting approval: {{name}}',
      dismiss: 'Dismiss delegation: {{goal}}',
      draftsReadError: 'Could not load delegation drafts: {{error}}',
      followUpHint: 'Send follow-up instruction…',
      stepWaits: 'Step awaiting approval: {{title}}',
    },
    diagram: {
      hint: 'Drag to pan · Ctrl/⌘ + scroll to zoom · Double-click to reset',
      inFullscreen: 'Viewing in fullscreen…',
      reset: 'Reset zoom and position (or double-click diagram)',
    },
    directStart: {
      failed: 'Could not start the task.',
      required: '{{field}} is required.',
    },
    excalidraw: {
      failed: 'Failed to render Excalidraw diagram.',
      invalid: 'Invalid Excalidraw diagram specification.',
      loading: 'Rendering diagram...',
      loadingEditor: 'Loading editor...',
      notRendered: 'Could not render Excalidraw diagram.',
      resultUnknown: 'The result of the call is not known.',
    },
    mcpAuth: {
      denied:
        'MCP authorization was denied. Connect again when you are ready to grant access.',
      expired:
        'MCP authorization expired or was already completed. Please start connecting again.',
      failed: 'MCP authorization failed ({{code}}). Please try again.',
      issuer:
        'MCP authorization failed issuer verification. Contact your administrator.',
      missingCode:
        'MCP authorization returned without an authorization code. Please try again.',
      notCompleted: 'Could not complete MCP authorization. Please try again.',
    },
    memories: {
      coreOverflow:
        'Core loads {{loaded}} of {{pinned}} pinned; others remain searchable',
      description:
        'Preferences and context remembered across your conversations.',
      empty:
        'No personal memories yet. Add one above or ask the assistant to remember something for you.',
      emptyFilter: 'No memories match the current filter.',
      full: 'Memory is full. New memories are not saved until you organize or delete some.',
      loading: 'Loading personal memories...',
      longTermRead:
        'The assistant reads {{read}} of {{total}} long-term memories',
      newHint:
        'For example: Always reply concisely in bullet points, or I maintain service-billing.',
      pinned: '{{pinned}} pinned ({{used}} / {{max}} core chars)',
      saved: '{{saved}} of {{limit}} saved',
    },
    memoryOrganize: {
      conflict:
        'Some memories changed since preview. Affected items were unchecked so you can apply the remaining changes.',
      considered: 'Looked at {{considered}} of {{total}} memories.',
      empty: 'Nothing to organize.',
      failed:
        'The model could not organize your memories. Nothing was changed.',
      running: 'Organizing your memories...',
      runningDescription:
        'Reviewing your saved memories for duplicates and wording improvements. Nothing is changed until you apply.',
    },
    mermaid: {
      blocked:
        'This diagram is shown as code, because drawing it could load an outside resource.',
      error: 'Mermaid syntax error: {{error}}',
      invalid: 'Invalid Mermaid syntax',
    },
    modelInputs: {
      earlierOmitted: 'Earlier parts of the conversation were left out.',
      empty: 'Nothing was recorded for this answer.',
      imagesOmitted_one: 'The images of {{number}} message were left out.',
      imagesOmitted_other: 'The images of {{number}} messages were left out.',
      noImages: 'The model does not read images.',
      noTools: 'No tool.',
      outputsShortened_one: '{{number}} tool output was shortened to one line.',
      outputsShortened_other:
        '{{number}} tool outputs were shortened to one line.',
      readError:
        'What the model saw could not be read. Close and open this to try again.',
      stepsOmitted: 'Some earlier steps of this answer were left out.',
      summarized: 'A summary stands for the earlier part of the conversation.',
      systemPrompt_one:
        'The system prompt of the agent ({{number}} character) is not shown.',
      systemPrompt_other:
        'The system prompt of the agent ({{number}} characters) is not shown.',
    },
    plan: {
      empty: 'No steps',
    },
    queue: {
      changed: 'The queue was changed somewhere else. It is up to date now.',
      draftRecovered:
        'That message was sent or removed already. Your draft was moved to the message box.',
      full: 'The queue is full. Delete a queued message, or wait until one is sent.',
      gone: 'That message was sent or removed already.',
      insertLimit:
        'The run takes no more messages. This one stays in the queue.',
      limit: 'The queue is full: it holds at most {{max}} messages.',
      newFirst: 'New messages go first, the queue follows',
      paused: 'Queue paused. Nothing is sent until you continue.',
      pausedCredentials:
        'Queue paused. Your sign-in is about to expire; Continue uses your new sign-in.',
      pausedRunNotCompleted: 'Queue paused. The last run did not end normally.',
      pausedShuttingDown: 'Queue paused. The server was shutting down.',
      runCannotTake:
        'The run could not take the message. Send it again when the run has ended.',
      runNotRunning:
        'The run is not running any more. The queue is up to date now.',
      sendNowHint: 'Add this message to the run that goes on',
      tooLong:
        'Message exceeds the {{max}}-character limit ({{length}} / {{max}}).',
      waiting: 'The agent has not read this yet. It will at the next step.',
    },
    recipientSearch: {
      empty:
        'No match. You can only find entities that you can see in the catalog.',
      error: 'Could not search the recipients: {{error}}',
      hint: 'Search people or groups by name',
      truncated:
        'More matches exist. Type more of the name to narrow the search.',
    },
    references: {
      limit: 'A message carries at most {{max}} references.',
      sourceFailed: 'This source does not work now.',
    },
    request: {
      busy: 'The server is busy. Try again in a moment.',
    },
    // The same sentences as `MODEL_END_REASON_MESSAGES` of ai-chat-common.
    runEnd: {
      stoppedShared: 'The run stopped.',
      contentFilter:
        'The model refused, or the model server filtered part of this answer.',
      modelContentFilter:
        'The model refused, or the model server filtered the answer.',
      modelEmpty: 'The model gave no answer.',
      modelInterrupted:
        'The connection to the model server ended before the answer was complete.',
      modelInvalidResponse:
        'The model server sent an answer that could not be read.',
      modelOutputLimit:
        'The model reached its output limit before it gave an answer.',
      modelRateLimited:
        'The model server is receiving too many requests. Wait a moment, then retry.',
      modelRejected:
        'The model server refused the request. If it happens again, contact your administrator.',
      modelServerError: 'The model server had an error.',
      modelTimeout: 'The model server did not answer in time.',
      modelUnreachable: 'Could not reach the model server.',
      outputLimit: 'The answer is cut off: the model reached its output limit.',
      stopped: 'The last run stopped before it gave an answer.',
    },
    shareBanner: {
      expired: 'Expired conversation (removed {{time}}) — read-only',
      live: 'Shared live conversation — read-only',
      liveUntil: 'Shared live conversation (expires {{time}}) — read-only',
      liveWith: 'Live sharing with:',
      snapshot: 'Shared snapshot — read-only',
      snapshotOf: 'Shared snapshot ({{time}}) — read-only',
    },
    shareDialog: {
      copies:
        'Recipients can copy this conversation into their own session. Copied messages, plans, images, references, and the page each message was sent from cannot be taken back.',
      copyFailed: 'Could not copy the conversation link.',
      group:
        'When sharing with a group, anyone who joins the group later will also be able to see this conversation.',
      readError: 'Could not load the shares: {{error}}',
      references:
        'References attached to messages are shared even when tool outputs are not included.',
      signedIn:
        'Anyone who can sign in to Backstage and has the link can read this conversation, including people who join later.',
      signedInToolOutputs:
        'They will see tool outputs retrieved with your permissions, even if their own permissions do not allow it.',
      toolOutputs:
        'Recipients will see tool outputs retrieved with your permissions.',
    },
    shares: {
      readError: 'Could not load the shares: {{error}}',
    },
    summary: {
      note: 'The assistant reads this summary in place of the conversation up to your message {{number}}.',
      noteFirst:
        'The assistant reads this summary in place of the conversation up to your first message.',
    },
    techDocsPicker: {
      empty: 'No TechDocs page found.',
      searchHint: 'Search documentation pages',
    },
    toolCall: {
      allowed: 'Allowed.',
      allowedBlocked: 'Allowed, but blocked: {{reason}}.',
      allowedBy: 'Allowed by {{user}} at {{time}}.',
      allowedByBlocked:
        'Allowed by {{user}} at {{time}}, but blocked: {{reason}}.',
      approvalExpired: 'Approval expired before the call ran.',
      autoApproved: 'Auto-approved.',
      autoApprovedBlocked: 'Auto-approved, but blocked: {{reason}}.',
      blocked: 'Blocked: {{reason}}.',
      denied: 'Denied.',
      deniedBy: 'Denied by {{user}} at {{time}}.',
      invisibleCharacters:
        'The input has invisible characters. They are shown as \\uXXXX below.',
      listedSources: 'Listed available tool sources',
      listedTools: 'Listed tools of {{sources}}',
      loaded_one: 'Loaded {{count}} tool: {{names}}',
      loaded_other: 'Loaded {{count}} tools: {{names}}',
      notRun: 'The run ended before the call ran.',
      reasonEarlierWrite: 'an earlier write in this step timed out',
      reasonHook: 'blocked by a hook',
      reasonPolicy: 'blocked by policy',
      reasonRunLimit: 'call limit for this run',
      reasonStepLimit: 'tool call limit for this step',
      resultUnknown: 'The call may have run, but its result was not stored.',
      searched_one: 'Searched tools ({{count}} match)',
      searched_other: 'Searched tools ({{count}} matches)',
    },
    // The sentences of the backend, which sends a code with them.
    toolError: {
      answerCutOff: 'The answer was cut off, so this call did not run.',
      failed: 'The tool call failed.',
      hookFailed: 'A hook failed after the tool call.',
      noResult: 'The tool gave no result.',
      reported: 'The tool reported an error.',
      timeout: 'The tool did not answer within {{seconds}} seconds.',
      timeoutWrite:
        'The tool did not answer within {{seconds}} seconds. It may still have made its change, and it is not run again.',
    },
    toolsets: {
      egress: 'sends data out',
      onDemand_one:
        '{{count}} tool. The assistant loads a tool only when it needs it.',
      onDemand_other:
        '{{count}} tools. The assistant loads a tool only when it needs it.',
    },
    workSteps: {
      done_one: 'Worked for {{count}} tool call',
      done_other: 'Worked for {{count}} tool calls',
      running_one: 'Working ({{count}} tool call)',
      running_other: 'Working ({{count}} tool calls)',
    },
  },
  translations: {
    'zh-TW': () => import('./translations/zh-TW'),
  },
});

/** The translation function of the plugin. */
export type Translate = TranslationFunction<typeof aiChatTranslationRef.T>;
