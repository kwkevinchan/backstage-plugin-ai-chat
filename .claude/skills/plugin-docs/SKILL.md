---
name: plugin-docs
description: >
  Create, update, and verify bilingual (EN + zh-TW) documentation for
  backstage-plugin-ai-chat following its layered documentation architecture,
  ASD-STE100 style rules, glossary conventions, npm README absolute-link rules,
  editable Excalidraw SVG standards, equal-density optional module code tours,
  and automated repository checks.
---

# `plugin-docs`: Bilingual Documentation Architecture & Verification

Use this skill when adding features or packages, updating documentation for a
release, auditing documentation drift, or creating code-tour pages and diagrams
in `backstage-plugin-ai-chat`.

All prose written or updated with this skill must also follow
[`../asd-ste100-docs/SKILL.md`](../asd-ste100-docs/SKILL.md).

## 1. Public Repository Boundaries (Mandatory)

Every file committed to this repository is public:

- **No local paths or personal data**: never write local home paths, hostnames,
  or personal emails.
- **No internal process chatter**: describe software behavior, never agent
  workflows, private issue trackers, or review back-and-forth.
- **Neutral technical tone**: apply `asd-ste100-docs` for both English and
  Traditional Chinese (`zh-TW`), and align all terms with `docs/glossary.md`
  and `docs/zh-TW/glossary.md`.

## 2. Layered Bilingual Architecture (EN `docs/` + `docs/zh-TW/`)

Every English documentation page under `docs/` (excluding legacy notes under
`docs/design/`) has a mirrored Traditional Chinese counterpart under
`docs/zh-TW/` with top-of-file language switcher links
(`English | [繁體中文](...)` and `[English](...) | 繁體中文`).

### 2.1 Entry & Concept Guides (`Plain` STE mode)

- Root `README.md` and `README.zh-TW.md`: concise 9-package install table,
  quick start, and links into `docs/` and `docs/zh-TW/`.
- `docs/README.md` and `docs/zh-TW/README.md`: full documentation index.
- `docs/walkthrough.md` and `docs/zh-TW/walkthrough.md`: end-to-end local
  walkthrough with `1920 × 1080` light-theme screenshots.

### 2.2 Task-Oriented User Guide (`Strict` STE mode)

- Location: `docs/user-guide/` and `docs/zh-TW/user-guide/`.
- One task per numbered page (`00-` .. `07-`), linked in a continuous
  Previous/Next chain (`Previous: ... | Next: ... | Back to [User Guide](README.md)`
  and `zh-TW` `上一篇：... ｜ 下一篇：... ｜ 回到[使用手冊索引](README.md)`).
- Fixed five-section template:
  - English: `## Goal`, `## Prerequisites`, `## Steps`, `## Result`,
    `## Troubleshooting`
  - Traditional Chinese: `## 你要做的事`, `## 前提`, `## 步驟`, `## 結果`,
    `## 出問題時`
- Screenshots: capture locally at **1920 × 1080** in light theme (never pull
  from CI artifacts).

### 2.3 Reference & Contracts (`Strict` STE mode)

- `docs/reference/configuration.md` (and `zh-TW`): align every key with
  `plugins/ai-chat-backend/config.d.ts` and optional module configuration
  schemas (key name, default, and security constraints).
- `docs/reference/permissions.md` (and `zh-TW`): all permissions
  (`ai-chat.session.read`, `ai-chat.run.cancel`, `ai-chat.toolset.use`) and
  Permission Policy examples.
- `docs/reference/security.md` (and `zh-TW`): threat model, approval gate,
  PII and `toolOutput` redaction, SSRF protection, and the O-01 error boundary.
- `docs/public-interfaces.md` (at `docs/` root, EN + `zh-TW`):
  - Export counts per package must match actual `^export ` counts in
    `report*.api.md`.
  - HTTP route table must match `plugins/ai-chat-backend/src/schema/openapi.yaml`
    1:1.

### 2.4 Architecture & Observability (`Plain` STE mode)

- `docs/architecture.md` (and `zh-TW`): package layer map and request flows.
- `docs/observability.md` (and `zh-TW`): OpenTelemetry `ai_chat.*` metrics,
  Auditor `eventId` catalog, and warning/error log messages.

### 2.5 Contributor Code Tour & Equal Module Density (`Plain` STE mode)

- Location: `docs/code-tour/` and `docs/zh-TW/code-tour/`.
- **Equal-density rule**: optional external `AgentRuntime` modules (`a2a`,
  `workflow-webhook`, `dify`) must have the same depth of code-tour
  documentation as core plugin flows. Keep `05-modules-overview.md` as the
  Hub-and-Spoke overview and give each module its own dedicated code-tour page
  (`06-module-a2a.md`, `07-module-workflow.md`, `08-module-dify.md`).
- Every code-tour page uses the seven-section template: `Question`, `Summary`,
  `Narrative`, `Diagram`, `Step-by-step`, `Rules`, and `Related`, with
  `Covered paths`, `Reference commit`, and `Reading depth` metadata.
- Every `path#symbol` reference in markdown and SVGs must resolve against real
  source files (checked by `yarn check:docs`).

### 2.6 Editable Excalidraw SVG Diagrams (Mandatory for All Diagrams)

- Every architecture and code-tour diagram must be an **editable
  `.excalidraw.svg`** file (`docs/images/` for EN, `docs/zh-TW/images/` for
  `zh-TW`). **Do not use Mermaid** or non-editable static SVGs.
- Embed full `application/vnd.excalidraw+json` scene metadata so the SVG opens
  cleanly in Excalidraw.
- Prevent arrows from crossing text boxes. Label boxes with `path#symbol` and
  number arrows to match `Step-by-step`.

### 2.7 Glossary & Published Package npm READMEs (`Strict` STE mode)

- Add every new domain term to `docs/glossary.md` and `docs/zh-TW/glossary.md`
  before using it elsewhere.
- **No relative `../` links in package `README.md` files**: npm package pages
  cannot resolve links outside the package directory. Use absolute GitHub URLs
  (`https://github.com/kwkevinchan/backstage-plugin-ai-chat/blob/main/...`).
- Every publishable package must include `README.md` and `LICENSE`.

## 3. Mandatory Verification Commands

Run before opening or updating any documentation PR:

```bash
yarn prettier:check
yarn check:docs:selftest && yarn check:docs
node scripts/check-boundaries.mjs --tracked
```
