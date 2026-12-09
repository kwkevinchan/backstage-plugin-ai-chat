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

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

function checkBilingualMirrors(rootDir, errors) {
  const docsRoot = path.join(rootDir, 'docs');
  const zhRoot = path.join(docsRoot, 'zh-TW');

  const enFiles = walkFiles(docsRoot, full => {
    const rel = toPosix(path.relative(docsRoot, full));
    return (
      rel.endsWith('.md') &&
      !rel.startsWith('zh-TW/') &&
      !rel.startsWith('design/')
    );
  }).map(f => toPosix(path.relative(docsRoot, f)));

  const zhFiles = walkFiles(zhRoot, full => full.endsWith('.md')).map(f =>
    toPosix(path.relative(zhRoot, f)),
  );

  const enSet = new Set(enFiles);
  const zhSet = new Set(zhFiles);

  for (const rel of enFiles) {
    if (!zhSet.has(rel)) {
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

function checkNoMermaidAndLinks(rootDir, errors) {
  const mdFiles = [];
  for (const fixed of ['README.md', 'README.zh-TW.md']) {
    const full = path.join(rootDir, fixed);
    if (fs.existsSync(full)) mdFiles.push(full);
  }
  walkFiles(
    path.join(rootDir, 'docs'),
    full => {
      const rel = toPosix(path.relative(path.join(rootDir, 'docs'), full));
      return rel.endsWith('.md') && !rel.startsWith('design/');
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
      if (!fs.existsSync(resolved)) {
        errors.push(`${relFile}: broken relative link "${rawTarget}"`);
      }
    }

    // Check backticked path#symbol references
    checkCodeRefsInText(rootDir, relFile, text, errors);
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

function checkExcalidrawSvgs(rootDir, errors) {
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

export function checkDocs(rootDir) {
  const errors = [];
  checkBilingualMirrors(rootDir, errors);
  checkNoMermaidAndLinks(rootDir, errors);
  checkExcalidrawSvgs(rootDir, errors);
  checkPackageReadmes(rootDir, errors);
  checkPublicInterfacesAlignment(rootDir, errors);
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
  const errors = checkDocs(rootDir);
  if (errors.length > 0) {
    for (const err of errors) {
      console.error(`check-docs FAIL: ${err}`);
    }
    console.error(`\ncheck-docs: ${errors.length} error(s) found`);
    process.exit(1);
  }
  console.log('check-docs: OK');
}
