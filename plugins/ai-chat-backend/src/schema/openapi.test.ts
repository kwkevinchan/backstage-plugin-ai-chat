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

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import {
  chatPaths,
  MAX_MESSAGE_LENGTH,
  MAX_TITLE_LENGTH,
} from '@kwkevinchan/backstage-plugin-ai-chat-common';
import { createRouter } from '../adapters/http';
import { MAX_SHARE_RECIPIENT_QUERY_LENGTH } from '../adapters/http/schemas/shares';
import { REQUEST_BODY_CONTRACTS } from '../adapters/http/schemas/contracts';

const spec = parse(readFileSync(resolve(__dirname, 'openapi.yaml'), 'utf8'));

/** `METHOD /path` of every route of an Express router, in OpenAPI form. */
function routesOf(router: any): string[] {
  const routes: string[] = [];
  for (const layer of router.stack) {
    if (!layer.route) continue;
    const openApiPath = layer.route.path.replace(
      /:([A-Za-z]+)(\([^)]*\))?/g,
      '{$1}',
    );
    for (const method of Object.keys(layer.route.methods)) {
      routes.push(`${method.toUpperCase()} ${openApiPath}`);
    }
  }
  return routes.sort();
}

function operationsOf(): string[] {
  const operations: string[] = [];
  for (const [path, item] of Object.entries<any>(spec.paths)) {
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      if (item[method]) operations.push(`${method.toUpperCase()} ${path}`);
    }
  }
  return operations.sort();
}

describe('the OpenAPI spec', () => {
  it('describes every route of the router, and no other', () => {
    const router = createRouter({ useCases: {}, logger: {} } as any);
    expect(operationsOf()).toEqual(routesOf(router));
  });

  it('gives Retry-After to the 503 of every route that starts or carries on a run', () => {
    const starts = [
      ['/sessions/{id}/runs', 'post'],
      ['/sessions/{id}/tool-calls/{callId}/decision', 'post'],
      ['/sessions/{id}/resume', 'post'],
      ['/sessions/{id}/queue/resume', 'post'],
    ];
    for (const [path, method] of starts) {
      expect([path, spec.paths[path][method].responses['503'].$ref]).toEqual([
        path,
        '#/components/responses/Unavailable',
      ]);
    }
    expect(
      spec.components.responses.Unavailable.headers['Retry-After'],
    ).toBeDefined();
  });

  it('also says that a backend that shuts down asks for a new try', () => {
    const unavailable = spec.components.responses.Unavailable;
    expect(unavailable.description).toContain('shuts down');
    expect(unavailable.headers['Retry-After'].description).toContain(
      'shuts down',
    );
  });

  it('names every error that the routes answer with in the description of Error.name', () => {
    const description: string =
      spec.components.schemas.Error.properties.error.properties.name
        .description;
    const names = [
      'RunNotRunning',
      'InsertLimitReached',
      'NoActiveRun',
      'QueueFull',
      'QueueChanged',
      'TooManyPendingAttachments',
      'QueuedMessageNotFound',
      'AttachmentNotFound',
      'UnsupportedAttachmentType',
      'AttachmentTooLarge',
      'InvalidAttachment',
      'TooManyAttachments',
      'ImagesNotSupported',
      'TooManyImageBytes',
      'BackendBusy',
      'TooManyActiveRuns',
      'AsyncTaskPollLimited',
      'ExpiredSessionNotFound',
      'ShareNotFound',
      'InvalidShare',
      'LiveSharingDisabled',
      'TooManyReferences',
      'EmptyMessage',
      'AttachmentInUse',
      'DirectStartRejected',
      'NotTaskRequester',
      'AsyncTaskReauthFailed',
      'DelegationDisabled',
      'DelegationDraftNotFound',
      'DelegationDraftConflict',
      'DelegationIdpTokenRequired',
      'PendingActionNotFound',
      'PendingActionConflict',
      'DelegatedApprovalForbidden',
    ];
    for (const name of names) expect(description).toContain(`\`${name}\``);
  });

  it('lists the reasoning parts of the stream', () => {
    const description: string = spec.components.responses.Stream.description;
    for (const part of [
      'reasoning-start',
      'reasoning-delta',
      'reasoning-end',
    ]) {
      expect(description).toContain(`\`${part}\``);
    }
  });

  it('has the message limit of the code', () => {
    expect(
      spec.paths['/sessions/{id}/runs'].post.requestBody.content[
        'application/json'
      ].schema.properties.text.maxLength,
    ).toBe(MAX_MESSAGE_LENGTH);
  });

  it('has the recipient query limit of the code', () => {
    const parameter = spec.paths['/share-recipients'].get.parameters.find(
      (item: { name?: string }) => item.name === 'q',
    );
    expect(parameter.schema.maxLength).toBe(MAX_SHARE_RECIPIENT_QUERY_LENGTH);
  });

  it('has the title limit of the code', () => {
    expect(
      spec.paths['/sessions/{id}'].patch.requestBody.content['application/json']
        .schema.properties.title.maxLength,
    ).toBe(MAX_TITLE_LENGTH);
  });

  it('has a schema for every kind of item of the log', () => {
    const kinds = spec.components.schemas.ChatItem.oneOf.map((ref: any) => {
      const name = ref.$ref.split('/').pop();
      const schema = spec.components.schemas[name];
      return schema.allOf[1].properties.kind.const;
    });
    expect(kinds.sort()).toEqual(
      [
        'agent_message',
        'approval',
        'note',
        'plan_update',
        'reasoning',
        'summary',
        'tool_call',
        'tool_result',
        'tool_started',
        'user_message',
      ].sort(),
    );
  });

  it('has the route of every path of the shared definitions', () => {
    const paths = [
      chatPaths.sessions(),
      chatPaths.session('{id}'),
      chatPaths.runs('{id}'),
      chatPaths.attachments('{id}'),
      chatPaths.attachment('{id}', '{attachmentId}'),
      chatPaths.inputConfig(),
      chatPaths.insertMessage('{id}', '{runId}'),
      chatPaths.retryRun('{id}', '{runId}'),
      chatPaths.cancelRun('{id}', '{runId}'),
      chatPaths.modelInputs('{id}', '{runId}'),
      chatPaths.queue('{id}'),
      chatPaths.queueOrder('{id}'),
      chatPaths.queueResume('{id}'),
      chatPaths.queuedMessage('{id}', '{queuedId}'),
      chatPaths.insertQueuedMessage('{id}', '{queuedId}'),
      chatPaths.sendQueuedNow('{id}', '{queuedId}'),
      chatPaths.decision('{id}', '{callId}'),
      chatPaths.resume('{id}'),
      chatPaths.stream('{id}'),
      chatPaths.shareRecipients(),
      chatPaths.shares('{id}'),
      chatPaths.share('{id}', '{shareId}'),
      chatPaths.forkSession('{id}'),
      chatPaths.tools('{id}'),
      chatPaths.asyncTasks('{id}'),
      chatPaths.asyncTask('{id}', '{taskId}'),
      chatPaths.reauthAsyncTask('{id}', '{taskId}'),
      chatPaths.toolsets(),
      chatPaths.backgroundTasks(),
      chatPaths.expiredSessions(),
      chatPaths.expiredSession('{id}'),
      chatPaths.forkExpiredSession('{id}'),
      chatPaths.delegationDraft('{id}'),
      chatPaths.delegationDrafts('{id}'),
      chatPaths.authorizeDelegationDraft('{id}', '{draftId}'),
      chatPaths.confirmDelegationDraft('{id}', '{draftId}'),
      chatPaths.rejectDelegationDraft('{id}', '{draftId}'),
      chatPaths.delegations('{id}'),
      chatPaths.approveDelegationStep('{id}', '{delegationId}'),
      chatPaths.appendDelegationMessage('{id}', '{delegationId}'),
      chatPaths.stopDelegation('{id}', '{delegationId}'),
      '/delegations/oauth/callback',
      '/mcp/servers',
      '/mcp/servers/{serverId}/oauth/start',
      '/mcp/oauth/callback',
      '/mcp/servers/{serverId}/oauth',
    ].map(path => decodeURIComponent(path));
    expect(paths.sort()).toEqual(Object.keys(spec.paths).sort());
  });

  it('matches every JSON requestBody route 1:1 with REQUEST_BODY_CONTRACTS (properties and required fields)', () => {
    const unwrapObject = (schema: any): any => {
      let cur = schema;
      while (cur?._def?.schema) cur = cur._def.schema;
      return cur;
    };

    const jsonBodyOps: Record<string, any> = {};
    for (const [routePath, item] of Object.entries<any>(spec.paths)) {
      for (const method of ['post', 'put', 'patch']) {
        const rb =
          item[method]?.requestBody?.content?.['application/json']?.schema;
        if (rb) {
          jsonBodyOps[`${method.toUpperCase()} ${routePath}`] = rb;
        }
      }
    }

    expect(Object.keys(REQUEST_BODY_CONTRACTS).sort()).toEqual(
      Object.keys(jsonBodyOps).sort(),
    );

    const mismatches: string[] = [];
    for (const [op, openApiSchema] of Object.entries(jsonBodyOps)) {
      const zodObj = unwrapObject(REQUEST_BODY_CONTRACTS[op]);
      const shape = zodObj.shape as Record<string, any>;
      const zodKeys = Object.keys(shape).sort();
      const openApiKeys = Object.keys(openApiSchema.properties ?? {}).sort();
      if (JSON.stringify(zodKeys) !== JSON.stringify(openApiKeys)) {
        mismatches.push(
          `${op}: keys zod=${JSON.stringify(zodKeys)} openapi=${JSON.stringify(
            openApiKeys,
          )}`,
        );
      }

      const zodRequired = zodKeys.filter(k => !shape[k].isOptional()).sort();
      const openApiRequired = [...(openApiSchema.required ?? [])].sort();
      if (JSON.stringify(zodRequired) !== JSON.stringify(openApiRequired)) {
        mismatches.push(
          `${op}: required zod=${JSON.stringify(
            zodRequired,
          )} openapi=${JSON.stringify(openApiRequired)}`,
        );
      }
    }

    expect(mismatches).toEqual([]);
  });
});
