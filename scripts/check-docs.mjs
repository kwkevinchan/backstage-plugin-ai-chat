#!/usr/bin/env node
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

/*
 * Besides the format checks, this script checks documentation against the
 * config.d.ts files and the OpenAPI document:
 *
 *  1. Every ```yaml block in README files and docs/ that contains a top-level
 *     `aiChat:`, `auth:`, or `actionScopeGateway:` key is validated against
 *     the schema built from the eight config.d.ts files. Unknown keys, wrong
 *     types and wrong enum values fail. Missing required keys do not fail,
 *     because examples show a subset. Sibling keys outside those three roots
 *     (for example `backend:`) are ignored. A block can opt out with
 *     `<!-- check-docs: skip-config -->` on the line before the fence (blank
 *     lines in between are allowed).
 *  2. Every key path declared by those config.d.ts files is compared with the
 *     key paths that docs/reference/configuration.md and its zh-TW mirror
 *     mention. Keys the docs do not mention and keys the docs mention that do
 *     not exist are listed. `aiChat` and `actionScopeGateway` are fully
 *     owned. Under `auth`, only `auth`, `auth.providers`, and
 *     `auth.providers.keycloak-bearer` are owned; other Backstage `auth.*`
 *     keys mentioned in prose are ignored.
 *  3. The route tables in docs/reference/http-api.md and its zh-TW mirror are
 *     compared with plugins/ai-chat-backend/src/schema/openapi.yaml.
 *  4. Absolute GitHub URLs in README files that point into this repository
 *     must refer to a file or directory that exists.
 *  5. Every `##` section of docs/reference/configuration.md and its zh-TW
 *     mirror links to a user-guide page (`user-guide/*.md`). The link is
 *     checked per section, not per key. A table-of-contents anchor does not
 *     count. The text before the first `##` is not a section.
 *
 * Check 2 fails the run when ENFORCE_CONFIG_KEY_COVERAGE is true.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfigSchema } from '@backstage/config-loader';
import { LineCounter, parseDocument } from 'yaml';

const ENFORCE_CONFIG_KEY_COVERAGE = true;

const PUBLIC_PACKAGES = [
  {
    name: '@kwkevinchan/ai-chat-harness',
    dir: 'packages/ai-chat-harness',
    reports: ['report.api.md', 'report-testing.api.md'],
  },
  {
    name: '@kwkevinchan/backstage-plugin-ai-chat-common',
    dir: 'plugins/ai-chat-common',
    reports: ['report.api.md'],
  },
  {
    name: '@kwkevinchan/backstage-plugin-ai-chat-node',
    dir: 'plugins/ai-chat-node',
    reports: ['report.api.md'],
  },
  {
    name: '@kwkevinchan/backstage-plugin-ai-chat-react',
    dir: 'plugins/ai-chat-react',
    reports: ['report.api.md', 'report-alpha.api.md'],
  },
  {
    name: '@kwkevinchan/backstage-plugin-ai-chat',
    dir: 'plugins/ai-chat',
    reports: ['report.api.md', 'report-alpha.api.md'],
  },
  {
    name: '@kwkevinchan/backstage-plugin-ai-chat-backend',
    dir: 'plugins/ai-chat-backend',
    reports: ['report.api.md'],
  },
  {
    name: '@kwkevinchan/backstage-plugin-ai-chat-backend-module-a2a',
    dir: 'plugins/ai-chat-backend-module-a2a',
    reports: ['report.api.md'],
  },
  {
    name: '@kwkevinchan/backstage-plugin-ai-chat-backend-module-workflow',
    dir: 'plugins/ai-chat-backend-module-workflow',
    reports: ['report.api.md'],
  },
  {
    name: '@kwkevinchan/backstage-plugin-ai-chat-backend-module-dify',
    dir: 'plugins/ai-chat-backend-module-dify',
    reports: ['report.api.md'],
  },
  {
    name: '@kwkevinchan/backstage-plugin-ai-chat-backend-module-knowledge',
    dir: 'plugins/ai-chat-backend-module-knowledge',
    reports: ['report.api.md'],
  },
  {
    name: '@kwkevinchan/backstage-plugin-ai-chat-backend-module-memory',
    dir: 'plugins/ai-chat-backend-module-memory',
    reports: ['report.api.md'],
  },
  {
    name: '@kwkevinchan/backstage-plugin-ai-chat-backend-module-temporal-delegation',
    dir: 'plugins/ai-chat-backend-module-temporal-delegation',
    reports: ['report.api.md'],
  },
  {
    name: '@kwkevinchan/backstage-plugin-auth-backend-module-keycloak-bearer-provider',
    dir: 'plugins/auth-backend-module-keycloak-bearer-provider',
    reports: ['report.api.md'],
  },
  {
    name: '@kwkevinchan/backstage-plugin-backend-module-action-scope-gateway',
    dir: 'plugins/backend-module-action-scope-gateway',
    reports: ['report.api.md'],
  },
];

const PLACEHOLDER_REFS = new Set(['path#symbol', '檔案#符號']);
const CODE_PATH_PREFIXES = ['plugins/', 'packages/', 'scripts/'];

function walkFiles(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, predicate, out);
    } else if (predicate(full)) {
      out.push(full);
    }
  }
  return out;
}

function toPosix(p) {
  return p.split(path.sep).join('/');
}

export function extractOpenApiRoutes(yamlText) {
  const routes = [];
  let curPath = null;
  for (const line of yamlText.split('\n')) {
    const pm = line.match(/^  (\/[^:]*):$/);
    if (pm) {
      curPath = pm[1];
      continue;
    }
    const mm = line.match(/^    (get|post|put|patch|delete):$/);
    if (mm && curPath) {
      routes.push(`${mm[1].toUpperCase()} ${curPath}`);
    }
  }
  return routes;
}

export function countApiReportExports(reportText) {
  return reportText.split('\n').filter(line => /^export /.test(line)).length;
}

function checkBilingualMirrors(rootDir, errors, options = {}) {
  const unmirrored = new Set(options.unmirrored ?? []);
  const docsRoot = path.join(rootDir, 'docs');
  const zhRoot = path.join(docsRoot, 'zh-TW');

  const enFiles = walkFiles(docsRoot, full => {
    const rel = toPosix(path.relative(docsRoot, full));
    return rel.endsWith('.md') && !rel.startsWith('zh-TW/');
  }).map(f => toPosix(path.relative(docsRoot, f)));

  const zhFiles = walkFiles(zhRoot, full => full.endsWith('.md')).map(f =>
    toPosix(path.relative(zhRoot, f)),
  );

  const enSet = new Set(enFiles);
  const zhSet = new Set(zhFiles);

  for (const rel of enFiles) {
    if (!zhSet.has(rel) && !unmirrored.has(rel)) {
      errors.push(
        `Missing zh-TW mirror for docs/${rel}: expected docs/zh-TW/${rel}`,
      );
    }
  }
  for (const rel of zhFiles) {
    if (!enSet.has(rel)) {
      errors.push(
        `Missing English mirror for docs/zh-TW/${rel}: expected docs/${rel}`,
      );
    }
  }

  // Check language switchers on mirrored pages
  for (const rel of enFiles) {
    const content = fs.readFileSync(path.join(docsRoot, rel), 'utf8');
    const head = content.split('\n').slice(0, 12).join('\n');
    if (!/English\s*\|\s*\[繁體中文\]\([^)]+\)/.test(head)) {
      errors.push(
        `docs/${rel}: missing top-of-file language switcher (English | [繁體中文](...))`,
      );
    }
  }
  for (const rel of zhFiles) {
    const content = fs.readFileSync(path.join(zhRoot, rel), 'utf8');
    const head = content.split('\n').slice(0, 12).join('\n');
    if (!/\[English\]\([^)]+\)\s*\|\s*繁體中文/.test(head)) {
      errors.push(
        `docs/zh-TW/${rel}: missing top-of-file language switcher ([English](...) | 繁體中文)`,
      );
    }
  }
}

function checkNoMermaidAndLinks(rootDir, errors, options = {}) {
  const mdFiles = [];
  for (const fixed of ['README.md', 'README.zh-TW.md']) {
    const full = path.join(rootDir, fixed);
    if (fs.existsSync(full)) mdFiles.push(full);
  }
  walkFiles(
    path.join(rootDir, 'docs'),
    full => {
      const rel = toPosix(path.relative(path.join(rootDir, 'docs'), full));
      return rel.endsWith('.md');
    },
    mdFiles,
  );

  const linkRe = /!?\[[^\]]*\]\(([^)]+)\)/g;

  for (const file of mdFiles) {
    const relFile = toPosix(path.relative(rootDir, file));
    const text = fs.readFileSync(file, 'utf8');

    if (/^```mermaid\b/m.test(text)) {
      errors.push(
        `${relFile}: Mermaid diagram block is forbidden; use editable .excalidraw.svg`,
      );
    }

    // Strip fenced code blocks before checking markdown links
    const withoutCode = text.replace(/```[\s\S]*?```/g, '');
    let match;
    while ((match = linkRe.exec(withoutCode)) !== null) {
      const rawTarget = match[1].trim().split(/\s+/)[0];
      if (
        !rawTarget ||
        rawTarget.startsWith('http://') ||
        rawTarget.startsWith('https://') ||
        rawTarget.startsWith('mailto:') ||
        rawTarget.startsWith('#')
      ) {
        continue;
      }
      const targetPath = rawTarget.split('#')[0];
      if (!targetPath) continue;
      const resolved = path.resolve(path.dirname(file), targetPath);
      if (!options.skipTargets && !fs.existsSync(resolved)) {
        errors.push(`${relFile}: broken relative link "${rawTarget}"`);
      }
    }

    // Check backticked path#symbol references
    if (!options.skipTargets) {
      checkCodeRefsInText(rootDir, relFile, text, errors);
    }
  }
}

function checkCodeRefsInText(rootDir, relFile, text, errors) {
  const refRe =
    /`((?:plugins|packages|scripts)\/[A-Za-z0-9_./-]+)#([A-Za-z_$][A-Za-z0-9_$]*)`/g;
  let match;
  while ((match = refRe.exec(text)) !== null) {
    const fullRef = `${match[1]}#${match[2]}`;
    if (PLACEHOLDER_REFS.has(fullRef)) continue;
    const codePath = match[1];
    const symbol = match[2];
    if (!CODE_PATH_PREFIXES.some(p => codePath.startsWith(p))) continue;
    const absCodePath = path.join(rootDir, codePath);
    if (!fs.existsSync(absCodePath)) {
      errors.push(
        `${relFile}: code reference "${fullRef}" points to missing file "${codePath}"`,
      );
      continue;
    }
    const source = fs.readFileSync(absCodePath, 'utf8');
    const symRe = new RegExp(
      `\\b${symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`,
    );
    if (!symRe.test(source)) {
      errors.push(`${relFile}: symbol "${symbol}" not found in "${codePath}"`);
    }
  }
}

function checkExcalidrawSvgs(rootDir, errors, options = {}) {
  const svgDirs = [
    path.join(rootDir, 'docs/images'),
    path.join(rootDir, 'docs/zh-TW/images'),
  ];
  for (const dir of svgDirs) {
    const svgs = walkFiles(dir, full => full.endsWith('.excalidraw.svg'));
    for (const file of svgs) {
      const relFile = toPosix(path.relative(rootDir, file));
      const text = fs.readFileSync(file, 'utf8');
      if (
        !text.includes('<!-- svg-source:excalidraw -->') ||
        !text.includes(
          '<!-- payload-type:application/vnd.excalidraw+json -->',
        ) ||
        !text.includes('<!-- payload-start -->') ||
        !text.includes('<!-- payload-end -->')
      ) {
        errors.push(`${relFile}: missing embedded Excalidraw scene metadata`);
      }
      // Also validate any path#symbol labels inside SVG <text> nodes
      if (options.skipTargets) continue;
      const textOnly = text.replace(
        /<!-- payload-start -->[\s\S]*?<!-- payload-end -->/g,
        '',
      );
      const svgRefRe =
        /((?:plugins|packages|scripts)\/[A-Za-z0-9_./-]+)#([A-Za-z_$][A-Za-z0-9_$]*)/g;
      let m;
      while ((m = svgRefRe.exec(textOnly)) !== null) {
        const abs = path.join(rootDir, m[1]);
        if (!fs.existsSync(abs)) {
          errors.push(
            `${relFile}: SVG ref "${m[1]}#${m[2]}" points to missing file`,
          );
        } else {
          const src = fs.readFileSync(abs, 'utf8');
          const symRe = new RegExp(
            `\\b${m[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`,
          );
          if (!symRe.test(src)) {
            errors.push(
              `${relFile}: SVG ref symbol "${m[2]}" not found in "${m[1]}"`,
            );
          }
        }
      }
    }
  }
}

function checkPackageReadmes(rootDir, errors) {
  for (const pkg of PUBLIC_PACKAGES) {
    const readmePath = path.join(rootDir, pkg.dir, 'README.md');
    const licensePath = path.join(rootDir, pkg.dir, 'LICENSE');
    if (!fs.existsSync(readmePath)) {
      errors.push(`${pkg.dir}/README.md: missing package README`);
    } else {
      const text = fs.readFileSync(readmePath, 'utf8');
      if (/\]\(\.\.\//.test(text)) {
        errors.push(
          `${pkg.dir}/README.md: contains relative "../" link (must use absolute GitHub URLs for npm)`,
        );
      }
    }
    if (!fs.existsSync(licensePath)) {
      errors.push(`${pkg.dir}/LICENSE: missing package LICENSE`);
    }
  }
}

function checkPublicInterfacesAlignment(rootDir, errors) {
  const openApiPath = path.join(
    rootDir,
    'plugins/ai-chat-backend/src/schema/openapi.yaml',
  );
  if (!fs.existsSync(openApiPath)) {
    errors.push('Missing plugins/ai-chat-backend/src/schema/openapi.yaml');
    return;
  }
  const openApiRoutes = extractOpenApiRoutes(
    fs.readFileSync(openApiPath, 'utf8'),
  );

  const expectedCounts = [];
  for (const pkg of PUBLIC_PACKAGES) {
    for (const report of pkg.reports) {
      const full = path.join(rootDir, pkg.dir, report);
      if (!fs.existsSync(full)) {
        errors.push(`Missing API report: ${pkg.dir}/${report}`);
        continue;
      }
      expectedCounts.push({
        pkg: pkg.name,
        report: `${pkg.dir}/${report}`,
        count: countApiReportExports(fs.readFileSync(full, 'utf8')),
      });
    }
  }

  for (const docRel of [
    'docs/public-interfaces.md',
    'docs/zh-TW/public-interfaces.md',
  ]) {
    const docFull = path.join(rootDir, docRel);
    if (!fs.existsSync(docFull)) {
      errors.push(`Missing ${docRel}`);
      continue;
    }
    const text = fs.readFileSync(docFull, 'utf8');

    // Verify each report export count appears accurately in the table
    for (const item of expectedCounts) {
      const rowRe = new RegExp(
        `\\|\\s*\`${item.report.replace(
          /[.*+?^${}()|[\]\\]/g,
          '\\$&',
        )}\`\\s*\\|\\s*${item.count}\\s*\\|`,
      );
      if (!rowRe.test(text)) {
        errors.push(
          `${docRel}: missing or mismatched export count for ${item.report} (expected ${item.count})`,
        );
      }
    }

    // Verify every OpenAPI route appears 1:1
    const docRouteRe =
      /\|\s*`(GET|POST|PUT|PATCH|DELETE)`\s*\|\s*`(\/[^`]+)`\s*\|/g;
    const docRoutes = [];
    let m;
    while ((m = docRouteRe.exec(text)) !== null) {
      docRoutes.push(`${m[1]} ${m[2]}`);
    }
    const openApiSet = new Set(openApiRoutes);
    const docSet = new Set(docRoutes);
    for (const r of openApiRoutes) {
      if (!docSet.has(r)) {
        errors.push(`${docRel}: missing OpenAPI route "${r}"`);
      }
    }
    for (const r of docRoutes) {
      if (!openApiSet.has(r)) {
        errors.push(
          `${docRel}: documented route "${r}" does not exist in openapi.yaml`,
        );
      }
    }
  }
}

const SKIP_CONFIG_MARKER = '<!-- check-docs: skip-config -->';
// Every config.d.ts in this repository. Transitive Backstage schemas that
// config-loader also loads are filtered out by these paths.
const CONFIG_SCHEMA_FILES = [
  'plugins/ai-chat/config.d.ts',
  'plugins/ai-chat-backend/config.d.ts',
  'plugins/ai-chat-backend-module-a2a/config.d.ts',
  'plugins/ai-chat-backend-module-knowledge/config.d.ts',
  'plugins/ai-chat-backend-module-memory/config.d.ts',
  'plugins/ai-chat-backend-module-temporal-delegation/config.d.ts',
  'plugins/auth-backend-module-keycloak-bearer-provider/config.d.ts',
  'plugins/backend-module-action-scope-gateway/config.d.ts',
];
const CONFIG_SCHEMA_PACKAGE_JSONS = CONFIG_SCHEMA_FILES.map(file =>
  file.replace(/config\.d\.ts$/, 'package.json'),
);
const OWNED_CONFIG_ROOTS = ['aiChat', 'auth', 'actionScopeGateway'];
const CONFIG_REFERENCE_DOCS = [
  'docs/reference/configuration.md',
  'docs/zh-TW/reference/configuration.md',
];

function stripRequired(node) {
  if (Array.isArray(node)) return node.map(stripRequired);
  if (node && typeof node === 'object') {
    const out = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === 'required' && Array.isArray(value)) continue;
      out[key] = stripRequired(value);
    }
    return out;
  }
  return node;
}

function schemaFileOf(schemaPath) {
  const normalized = String(schemaPath).replace(/\\/g, '/');
  return CONFIG_SCHEMA_FILES.find(
    rel => normalized.endsWith(`/${rel}`) || normalized.endsWith(rel),
  );
}

function mergeObjectProps(target, source) {
  const out = { ...target };
  for (const [key, val] of Object.entries(source ?? {})) {
    if (
      out[key]?.type === 'object' &&
      val?.type === 'object' &&
      out[key]?.properties &&
      val?.properties
    ) {
      out[key] = {
        ...out[key],
        ...val,
        properties: mergeObjectProps(out[key].properties, val.properties),
      };
    } else {
      out[key] = val;
    }
  }
  return out;
}

/**
 * Builds the config schema from the eight config.d.ts files through
 * config-loader, then drops every `required` list and rejects undeclared keys.
 * `aiChat` stays the merged AI Chat subtree. `root` also includes
 * `auth.providers.keycloak-bearer` and `actionScopeGateway`.
 */
export async function loadAiChatSchema(rootDir) {
  const collected = await loadConfigSchema({
    dependencies: [],
    packagePaths: CONFIG_SCHEMA_PACKAGE_JSONS.map(file =>
      path.join(rootDir, file),
    ),
  });
  const entries = collected
    .serialize()
    .schemas.filter(entry => schemaFileOf(entry.path));
  const found = new Set(entries.map(entry => schemaFileOf(entry.path)));
  const missing = CONFIG_SCHEMA_FILES.filter(file => !found.has(file));
  if (missing.length > 0) {
    throw new Error(
      `Missing config schema for ${missing.join(', ')}. Loaded paths: ${entries
        .map(entry => entry.path)
        .join(', ')}`,
    );
  }
  const aiChatEntries = entries.filter(
    entry => entry.value?.properties?.aiChat,
  );
  if (aiChatEntries.length === 0) {
    throw new Error(
      `No aiChat config schema found for ${CONFIG_SCHEMA_PACKAGE_JSONS.join(
        ', ',
      )}`,
    );
  }
  const own = aiChatEntries[0];
  // Each package declares its own keys under `aiChat`: deep-merge nested object key maps.
  const aiChat = stripRequired({
    ...own.value.properties.aiChat,
    properties: aiChatEntries.reduce(
      (acc, entry) =>
        mergeObjectProps(acc, entry.value.properties.aiChat.properties),
      {},
    ),
  });
  const otherProperties = {};
  for (const entry of entries) {
    for (const [key, value] of Object.entries(entry.value?.properties ?? {})) {
      if (key === 'aiChat') continue;
      const current = otherProperties[key];
      if (
        current?.type === 'object' &&
        value?.type === 'object' &&
        current.properties &&
        value.properties
      ) {
        otherProperties[key] = {
          ...current,
          ...value,
          properties: mergeObjectProps(current.properties, value.properties),
        };
      } else {
        otherProperties[key] = value;
      }
    }
  }
  const root = stripRequired({
    type: 'object',
    properties: { aiChat, ...otherProperties },
  });
  const strict = await loadConfigSchema({
    serialized: {
      backstageConfigSchemaVersion: 1,
      schemas: [
        {
          path: own.path,
          value: {
            $schema: own.value.$schema,
            type: 'object',
            properties: root.properties,
          },
        },
      ],
    },
    noUndeclaredProperties: true,
  });
  return {
    aiChat,
    root,
    validate: data => strict.process([{ data, context: 'docs' }]),
  };
}

/** Lists every key path of the schema. Map entries use `*` as the key. */
export function listConfigKeyPaths(aiChatSchema) {
  const out = [];
  const walk = (node, prefix) => {
    for (const [key, child] of Object.entries(node.properties ?? {})) {
      out.push(`${prefix}.${key}`);
      walk(child, `${prefix}.${key}`);
    }
    if (
      node.additionalProperties &&
      typeof node.additionalProperties === 'object'
    ) {
      out.push(`${prefix}.*`);
      walk(node.additionalProperties, `${prefix}.*`);
    }
  };
  walk(aiChatSchema, 'aiChat');
  return out;
}

function parseValidationMessage(message) {
  const problems = [];
  for (const part of message.split('; ')) {
    const m = part.match(
      /^(?:Config validation failed, )?Config (.*?) \{ (\w+)=(.*?) \} at (\/\S*)$/,
    );
    if (!m) continue;
    const [, text, param, value, pointer] = m;
    const segments = pointer.split('/').slice(1);
    if (param === 'additionalProperty') segments.push(value);
    problems.push({ text, param, segments });
  }
  return problems;
}

function dedentLines(lines) {
  const first = lines.find(l => l.trim() !== '');
  if (!first) return lines;
  const indent = first.match(/^[ \t]*/)[0];
  if (indent.length === 0) return lines;
  return lines.map(l => {
    if (l.startsWith(indent)) return l.slice(indent.length);
    return l.trim() === '' ? '' : l;
  });
}

function findConfigYamlBlocks(text) {
  const lines = text.split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*```ya?ml\s*$/.test(lines[i])) continue;
    const start = i + 1;
    let end = start;
    while (end < lines.length && !/^\s*```\s*$/.test(lines[end])) end++;
    const body = dedentLines(lines.slice(start, end));
    let prev = i - 1;
    while (prev >= 0 && lines[prev].trim() === '') prev--;
    const skipped = prev >= 0 && lines[prev].trim() === SKIP_CONFIG_MARKER;
    if (
      body.some(l => /^(?:aiChat|auth|actionScopeGateway):/.test(l)) &&
      !skipped
    ) {
      blocks.push({ firstLine: start + 1, body: body.join('\n') });
    }
    i = end;
  }
  return blocks;
}

function listConfigExampleFiles(rootDir) {
  const files = [];
  for (const name of fs.readdirSync(rootDir)) {
    if (/^README.*\.md$/.test(name)) files.push(path.join(rootDir, name));
  }
  walkFiles(path.join(rootDir, 'docs'), full => full.endsWith('.md'), files);
  const pluginsDir = path.join(rootDir, 'plugins');
  if (fs.existsSync(pluginsDir)) {
    for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
      const readme = path.join(pluginsDir, entry.name, 'README.md');
      if (entry.isDirectory() && fs.existsSync(readme)) files.push(readme);
    }
  }
  return files;
}

/** Validates the `aiChat:` YAML examples of the docs against the schema. */
export function checkConfigExamples(rootDir, schema) {
  const errors = [];
  for (const file of listConfigExampleFiles(rootDir)) {
    const relFile = toPosix(path.relative(rootDir, file));
    for (const block of findConfigYamlBlocks(fs.readFileSync(file, 'utf8'))) {
      const lineCounter = new LineCounter();
      const doc = parseDocument(block.body, { lineCounter });
      if (doc.errors.length > 0) {
        const pos = doc.errors[0].linePos?.[0];
        const line = block.firstLine + (pos ? pos.line - 1 : 0);
        errors.push(
          `${relFile}:${line}: invalid YAML: ${
            doc.errors[0].message.split('\n')[0]
          }`,
        );
        continue;
      }
      const data = doc.toJS();
      if (!data || typeof data !== 'object') continue;
      const payload = {};
      for (const root of OWNED_CONFIG_ROOTS) {
        if (Object.prototype.hasOwnProperty.call(data, root)) {
          payload[root] = data[root];
        }
      }
      if (Object.keys(payload).length === 0) continue;
      try {
        schema.validate(payload);
      } catch (error) {
        const problems = parseValidationMessage(String(error.message));
        if (problems.length === 0) {
          errors.push(`${relFile}:${block.firstLine}: ${error.message}`);
        }
        for (const { text, segments } of problems) {
          const node = doc.getIn(segments, true);
          const parent = doc.getIn(segments.slice(0, -1), true);
          let offset = node?.range?.[0];
          if (offset === undefined && parent?.items) {
            const pair = parent.items.find(
              item => String(item.key?.value) === segments[segments.length - 1],
            );
            offset = pair?.key?.range?.[0];
          }
          const line =
            offset === undefined
              ? block.firstLine
              : block.firstLine + lineCounter.linePos(offset).line - 1;
          errors.push(`${relFile}:${line}: ${segments.join('.')} ${text}`);
        }
      }
    }
  }
  return errors;
}

function resolveToSchemaPath(aiChatSchema, segments) {
  let node = aiChatSchema;
  const out = ['aiChat'];
  for (const segment of segments) {
    if (node.properties && segment in node.properties) {
      node = node.properties[segment];
      out.push(segment);
    } else if (
      node.additionalProperties &&
      typeof node.additionalProperties === 'object'
    ) {
      node = node.additionalProperties;
      out.push('*');
    } else {
      return null;
    }
  }
  return out.join('.');
}

/**
 * Lists every key path under the owned roots. `aiChat` itself is omitted, matching
 * `listConfigKeyPaths`. Other roots include the root name, because those keys live
 * outside `aiChat`.
 */
export function listRootConfigKeyPaths(rootSchema) {
  const out = [];
  const walk = (node, prefix) => {
    for (const [key, child] of Object.entries(node.properties ?? {})) {
      out.push(`${prefix}.${key}`);
      walk(child, `${prefix}.${key}`);
    }
    if (
      node.additionalProperties &&
      typeof node.additionalProperties === 'object'
    ) {
      out.push(`${prefix}.*`);
      walk(node.additionalProperties, `${prefix}.*`);
    }
  };
  for (const [key, child] of Object.entries(rootSchema.properties ?? {})) {
    if (key === 'aiChat') {
      out.push(...listConfigKeyPaths(child));
    } else {
      out.push(key);
      walk(child, key);
    }
  }
  return out;
}

function resolveRootPath(rootSchema, segments) {
  let node = rootSchema;
  const out = [];
  for (const segment of segments) {
    if (node.properties && segment in node.properties) {
      node = node.properties[segment];
      out.push(segment);
    } else if (
      node.additionalProperties &&
      typeof node.additionalProperties === 'object'
    ) {
      node = node.additionalProperties;
      out.push('*');
    } else {
      return null;
    }
  }
  return out.join('.');
}

/**
 * `auth.backstageTokenExpiration` and other Backstage auth siblings are not
 * declared by this repository. Only the Keycloak bearer subtree is in scope.
 */
function isOwnedConfigPath(segments) {
  const [root, second, third] = segments;
  if (root === 'aiChat' || root === 'actionScopeGateway') return true;
  if (root !== 'auth') return false;
  if (segments.length === 1) return true;
  if (second !== 'providers') return false;
  if (segments.length === 2) return true;
  return third === 'keycloak-bearer';
}

function normalizeMentionSegment(segment) {
  return /^[*<].*[>*]?$/.test(segment) ? '*' : segment;
}

/** Compares owned root key paths with the key paths a reference page mentions. */
export function compareRootConfigKeyCoverage(rootSchema, docText) {
  const schemaPaths = listRootConfigKeyPaths(rootSchema);
  const mentioned = new Set();
  const unknown = new Set();
  const note = segments => {
    if (!isOwnedConfigPath(segments)) return;
    const resolved = resolveRootPath(rootSchema, segments);
    if (resolved) mentioned.add(resolved);
    else unknown.add(segments.join('.'));
  };

  for (const match of docText.matchAll(
    /`(aiChat|auth|actionScopeGateway)((?:\.[A-Za-z0-9_*<>-]+)*)`/g,
  )) {
    const rest = match[2] ? match[2].split('.').slice(1) : [];
    note([match[1], ...rest].map(normalizeMentionSegment));
  }

  for (const block of findConfigYamlBlocks(docText)) {
    const data = parseDocument(block.body).toJS();
    const walk = (value, segments) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      for (const [key, child] of Object.entries(value)) {
        const next = [...segments, key];
        note(next);
        if (resolveRootPath(rootSchema, next)) walk(child, next);
      }
    };
    for (const root of OWNED_CONFIG_ROOTS) {
      if (data && typeof data === 'object' && root in data) {
        note([root]);
        walk(data[root], [root]);
      }
    }
  }

  return {
    missingInDocs: schemaPaths.filter(p => !mentioned.has(p)),
    unknownInDocs: [...unknown].sort(),
  };
}

/** Compares the schema key paths with the key paths a reference page mentions. */
export function compareConfigKeyCoverage(aiChatSchema, docText) {
  const schemaPaths = listConfigKeyPaths(aiChatSchema);
  const mentioned = new Set();
  const unknown = new Set();
  const note = segments => {
    const resolved = resolveToSchemaPath(aiChatSchema, segments);
    if (resolved) mentioned.add(resolved);
    else unknown.add(['aiChat', ...segments].join('.'));
  };

  for (const m of docText.matchAll(/`aiChat((?:\.[A-Za-z0-9_*<>-]+)*)`/g)) {
    const segments = m[1].split('.').slice(1);
    note(segments.map(s => (/^[*<].*[>*]?$/.test(s) ? '*' : s)));
  }

  for (const block of findConfigYamlBlocks(docText)) {
    const data = parseDocument(block.body).toJS();
    const walk = (value, segments) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      for (const [key, child] of Object.entries(value)) {
        note([...segments, key]);
        const resolved = resolveToSchemaPath(aiChatSchema, [...segments, key]);
        if (resolved) walk(child, [...segments, key]);
      }
    };
    walk(data?.aiChat, []);
  }

  return {
    missingInDocs: schemaPaths.filter(p => !mentioned.has(p)),
    unknownInDocs: [...unknown].sort(),
  };
}

export function checkConfigKeyCoverage(rootDir, schema) {
  const reports = [];
  for (const docRel of CONFIG_REFERENCE_DOCS) {
    const docFull = path.join(rootDir, docRel);
    if (!fs.existsSync(docFull)) {
      reports.push({
        docRel,
        missingInDocs: [],
        unknownInDocs: [],
        absent: true,
      });
      continue;
    }
    const text = fs.readFileSync(docFull, 'utf8');
    reports.push({
      docRel,
      ...(schema.root
        ? compareRootConfigKeyCoverage(schema.root, text)
        : compareConfigKeyCoverage(schema.aiChat, text)),
    });
  }
  return reports;
}

export const HTTP_API_DOCS = [
  'docs/reference/http-api.md',
  'docs/zh-TW/reference/http-api.md',
];

const MARKDOWN_ROUTE_RE =
  /\|\s*`(GET|POST|PUT|PATCH|DELETE)`\s*\|\s*`(\/[^`]+)`\s*\|/g;

/** Routes listed in a markdown table of method and path cells. */
export function extractMarkdownRoutes(text) {
  const routes = [];
  for (const match of text.matchAll(MARKDOWN_ROUTE_RE)) {
    routes.push(`${match[1]} ${match[2]}`);
  }
  return routes;
}

/** Routes present on one side of an OpenAPI-to-docs comparison. */
export function diffRoutes(openApiRoutes, docRoutes) {
  const openApiSet = new Set(openApiRoutes);
  const docSet = new Set(docRoutes);
  return {
    missing: openApiRoutes.filter(route => !docSet.has(route)),
    extra: docRoutes.filter(route => !openApiSet.has(route)),
  };
}

function checkHttpApiAlignment(rootDir, errors) {
  const openApiPath = path.join(
    rootDir,
    'plugins/ai-chat-backend/src/schema/openapi.yaml',
  );
  if (!fs.existsSync(openApiPath)) {
    errors.push('Missing plugins/ai-chat-backend/src/schema/openapi.yaml');
    return;
  }
  const openApiRoutes = extractOpenApiRoutes(
    fs.readFileSync(openApiPath, 'utf8'),
  );
  for (const docRel of HTTP_API_DOCS) {
    const docFull = path.join(rootDir, docRel);
    if (!fs.existsSync(docFull)) {
      errors.push(`Missing ${docRel}`);
      continue;
    }
    const diff = diffRoutes(
      openApiRoutes,
      extractMarkdownRoutes(fs.readFileSync(docFull, 'utf8')),
    );
    for (const route of diff.missing) {
      errors.push(`${docRel}: missing OpenAPI route "${route}"`);
    }
    for (const route of diff.extra) {
      errors.push(
        `${docRel}: documented route "${route}" does not exist in openapi.yaml`,
      );
    }
  }
}

const README_REPO_URL_RE =
  /https:\/\/github\.com\/kwkevinchan\/backstage-plugin-ai-chat\/(?:blob|tree)\/[^/]+\/([^)#?\s]+)/g;

function listReadmeFiles(rootDir) {
  const files = [];
  for (const name of ['README.md', 'README.zh-TW.md']) {
    const full = path.join(rootDir, name);
    if (fs.existsSync(full)) files.push(full);
  }
  for (const dirName of ['plugins', 'packages']) {
    const dir = path.join(rootDir, dirName);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const readme = path.join(dir, entry.name, 'README.md');
      if (fs.existsSync(readme)) files.push(readme);
    }
  }
  return files;
}

function checkReadmeRepositoryLinks(rootDir, errors) {
  for (const file of listReadmeFiles(rootDir)) {
    const relFile = toPosix(path.relative(rootDir, file));
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(README_REPO_URL_RE)) {
      let target = match[1];
      try {
        target = decodeURIComponent(match[1]);
      } catch {
        target = match[1];
      }
      if (!fs.existsSync(path.join(rootDir, target))) {
        errors.push(
          `${relFile}: repository URL points to missing file "${target}"`,
        );
      }
    }
  }
}

// A handbook link is a markdown link (not an image) whose path contains
// `user-guide/` and ends in `.md`. An in-page `#anchor` does not count.
const HANDBOOK_LINK_RE = /(?<!!)\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

export function sectionHasHandbookLink(sectionBody) {
  const withoutCode = sectionBody.replace(/```[\s\S]*?```/g, '');
  for (const match of withoutCode.matchAll(HANDBOOK_LINK_RE)) {
    const target = match[2].split('#')[0].split('?')[0];
    if (/(?:^|\/)user-guide\/[^/]+\.md$/.test(target)) return true;
  }
  return false;
}

export function listH2Sections(markdown) {
  const lines = markdown.split('\n');
  const sections = [];
  let current = null;
  for (const line of lines) {
    const heading = /^## (.+)$/.exec(line);
    if (heading) {
      if (current) sections.push(current);
      current = { title: heading[1].trim(), body: '' };
      continue;
    }
    if (current) current.body += `${line}\n`;
  }
  if (current) sections.push(current);
  return sections;
}

export function checkConfigReferenceHandbookLinks(rootDir) {
  const errors = [];
  for (const docRel of CONFIG_REFERENCE_DOCS) {
    const full = path.join(rootDir, docRel);
    if (!fs.existsSync(full)) {
      errors.push(`${docRel}: missing configuration reference`);
      continue;
    }
    const sections = listH2Sections(fs.readFileSync(full, 'utf8'));
    if (sections.length === 0) {
      errors.push(`${docRel}: no ## sections to link to a user guide`);
      continue;
    }
    for (const section of sections) {
      if (!sectionHasHandbookLink(section.body)) {
        errors.push(
          `${docRel}: section "${section.title}" has no user-guide handbook link`,
        );
      }
    }
  }
  return errors;
}

export function checkDocs(rootDir, options = {}) {
  const errors = [];
  checkBilingualMirrors(rootDir, errors, options);
  checkNoMermaidAndLinks(rootDir, errors, options);
  checkExcalidrawSvgs(rootDir, errors, options);
  checkPackageReadmes(rootDir, errors);
  checkPublicInterfacesAlignment(rootDir, errors);
  checkHttpApiAlignment(rootDir, errors);
  checkReadmeRepositoryLinks(rootDir, errors);
  errors.push(...checkConfigReferenceHandbookLinks(rootDir));
  return errors;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const rootDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
  );
  // TODO: remove these options before the `refactor` branch merges into
  // `main`. While files move, paths and symbols named in the docs do not
  // resolve, and `docs/spec.md` has no translation yet.
  const errors = checkDocs(rootDir, {
    skipTargets: true,
    unmirrored: ['spec.md'],
  });
  const schema = await loadAiChatSchema(rootDir);
  errors.push(...checkConfigExamples(rootDir, schema));
  for (const report of checkConfigKeyCoverage(rootDir, schema)) {
    if (report.absent) {
      errors.push(`Missing ${report.docRel}`);
      continue;
    }
    const total = report.missingInDocs.length + report.unknownInDocs.length;
    console.log(
      `check-docs: ${report.docRel}: ${report.missingInDocs.length} schema key(s) not mentioned, ${report.unknownInDocs.length} mentioned key(s) not in config.d.ts` +
        (ENFORCE_CONFIG_KEY_COVERAGE ? '' : ' (report only)'),
    );
    for (const key of report.missingInDocs)
      console.log(`  not in docs: ${key}`);
    for (const key of report.unknownInDocs)
      console.log(`  not in config.d.ts: ${key}`);
    if (ENFORCE_CONFIG_KEY_COVERAGE && total > 0) {
      errors.push(`${report.docRel}: ${total} configuration key mismatch(es)`);
    }
  }
  if (errors.length > 0) {
    for (const err of errors) {
      console.error(`check-docs FAIL: ${err}`);
    }
    console.error(`\ncheck-docs: ${errors.length} error(s) found`);
    process.exit(1);
  }
  console.log('check-docs: OK');
}
