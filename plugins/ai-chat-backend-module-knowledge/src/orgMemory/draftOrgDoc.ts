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

/**
 * Supported organizational memory document types drafted into TechDocs repos.
 *
 * @public
 */
export type OrgDocKind = 'adr' | 'postmortem';

/**
 * Input for {@link draftOrgDocument}.
 *
 * @public
 */
export interface DraftOrgDocInput {
  kind: OrgDocKind;
  entityRef: string;
  title: string;
  context: string;
  decisionOrSummary: string;
  consequencesOrActions?: string;
  owner?: string;
  sourceLocation?: string;
  supersedesDocRef?: string;
  date?: string;
}

/**
 * Update guidance for marking a conflicting ADR as superseded.
 *
 * @public
 */
export interface SupersededAdrUpdate {
  targetDocRef: string;
  statusBanner: string;
}

/**
 * Output of {@link draftOrgDocument}.
 *
 * @public
 */
export interface DraftedOrgDoc {
  kind: OrgDocKind;
  entityRef: string;
  owner?: string;
  sourceLocation?: string;
  suggestedPath: string;
  markdown: string;
  supersededUpdate?: SupersededAdrUpdate;
  codeAgentSpec: string;
}

function slugifyTitle(title: string): string {
  const ascii = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  return ascii || 'entry';
}

function isoDateUtc(override?: string): string {
  if (override && /^\d{4}-\d{2}-\d{2}$/.test(override)) {
    return override;
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Drafts an organizational ADR or postmortem Markdown document targeting a
 * TechDocs repository, including optional `Superseded by` instructions for a
 * conflicting ADR and a ready-to-dispatch coding-agent MR spec.
 *
 * Never writes to git directly: changes are always proposed via PR/MR and
 * reviewed by the entity's Catalog owner / repository CODEOWNERS.
 *
 * @public
 */
export function draftOrgDocument(input: DraftOrgDocInput): DraftedOrgDoc {
  const date = isoDateUtc(input.date);
  const compactDate = date.replace(/-/g, '');
  const slug = slugifyTitle(input.title);
  const owner = input.owner?.trim() || undefined;
  const sourceLocation = input.sourceLocation?.trim() || undefined;
  const supersedesDocRef = input.supersedesDocRef?.trim() || undefined;

  const suggestedPath =
    input.kind === 'adr'
      ? `docs/adr/ADR-${compactDate}-${slug}.md`
      : `docs/postmortems/${date}-${slug}.md`;

  const lines: string[] = [];
  if (input.kind === 'adr') {
    lines.push(`# ADR: ${input.title.trim()}`, '');
    lines.push(`- **Status**: Proposed`);
    lines.push(`- **Date**: ${date}`);
    lines.push(`- **Entity**: \`${input.entityRef}\``);
    if (owner) lines.push(`- **Owner / Reviewer**: \`${owner}\``);
    if (supersedesDocRef) {
      lines.push(`- **Supersedes**: \`${supersedesDocRef}\``);
    }
    lines.push('', '## Context', '', input.context.trim());
    lines.push('', '## Decision', '', input.decisionOrSummary.trim());
    lines.push(
      '',
      '## Consequences',
      '',
      input.consequencesOrActions?.trim() || 'TBD.',
    );
  } else {
    lines.push(`# Postmortem: ${input.title.trim()}`, '');
    lines.push(`- **Status**: Draft`);
    lines.push(`- **Date**: ${date}`);
    lines.push(`- **Entity**: \`${input.entityRef}\``);
    if (owner) lines.push(`- **Owner / Reviewer**: \`${owner}\``);
    lines.push('', '## Summary & Impact', '', input.context.trim());
    lines.push('', '## Root Cause', '', input.decisionOrSummary.trim());
    lines.push(
      '',
      '## Action Items',
      '',
      input.consequencesOrActions?.trim() || '- [ ] TBD',
    );
  }

  const markdown = `${lines.join('\n')}\n`;

  const supersededUpdate: SupersededAdrUpdate | undefined =
    input.kind === 'adr' && supersedesDocRef
      ? {
          targetDocRef: supersedesDocRef,
          statusBanner: `Status: Superseded by [${input.title.trim()}](${suggestedPath})`,
        }
      : undefined;

  const specLines: string[] = [
    `Open a PR/MR (never push directly to the default branch) to add the drafted ${input.kind.toUpperCase()} document to the TechDocs repository for ${
      input.entityRef
    }.`,
    `- File path: ${suggestedPath}`,
    ...(sourceLocation
      ? [`- Repository source location: ${sourceLocation}`]
      : []),
    ...(owner
      ? [
          `- Reviewer: ${owner} (rely on repository CODEOWNERS for group-to-reviewer mapping).`,
        ]
      : []),
    ...(supersededUpdate
      ? [
          `- Conflicting ADR update: in ${supersededUpdate.targetDocRef}, update its status header to "${supersededUpdate.statusBanner}".`,
        ]
      : []),
    '- Do not auto-merge; wait for human review. Once merged, TechDocs sync will index the document automatically.',
  ];

  return {
    kind: input.kind,
    entityRef: input.entityRef,
    ...(owner ? { owner } : {}),
    ...(sourceLocation ? { sourceLocation } : {}),
    suggestedPath,
    markdown,
    ...(supersededUpdate ? { supersededUpdate } : {}),
    codeAgentSpec: specLines.join('\n'),
  };
}
