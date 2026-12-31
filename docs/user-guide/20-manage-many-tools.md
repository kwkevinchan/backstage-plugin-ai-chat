English | [繁體中文](../zh-TW/user-guide/20-manage-many-tools.md)

# 20 — Manage Many Tools and Bind Tools to Skills

## Goal

Keep prompt token usage low and tool parameter accuracy high when AI Chat connects to dozens or hundreds of Backstage actions and MCP server tools, without sacrificing native JSON Schema validation or approval rules.

**When to use**

- You connect multiple Backstage action plugins or large MCP servers (GitHub, Jira, Kubernetes, internal platforms).
- You want a Skill to deliver both its operating procedure and the domain tools it needs in a single step.
- You want to pin a small set of high-frequency tools natively, or revert a specific model to sending all tools on every step.

**When not to use**

- You want to restrict who can call a tool or whether it asks for approval. Progressive tool loading only controls _when_ a tool's schema is sent; permissions, `aiChat.toolsets`, `aiChat.policy`, and approval cards always apply.

## How Progressive Tool Loading Works

By default (`aiChat.toolLoading.alwaysLoad: []`), AI Chat splits offered tools into three layers:

1. **Always-loaded native tools**: fixed built-ins (`update_plan`, `load_skill` when skills are available, `propose_delegation` and `list_delegation_workspaces` when delegation is active, `read_current_page` when page snapshots are enabled, `load_tools` when the directory is non-empty) plus any offered tools matching `aiChat.toolLoading.alwaysLoad`.
2. **Skill-bound domain tools (recommended for recurring workflows)**: a Skill can declare `tools` patterns (in `SKILL.md` frontmatter, Catalog `AiResource` `spec.tools`, or `addSkill()`). Calling `load_skill` returns the procedure and reveals all matching offered tools directly in native `tools` on the next step (up to `maxLoadedTools`). Any source whose on-demand tools are completely covered by active skills collapses into a single `prefer load_skill(...)` line in the tool directory.
3. **On-demand tool directory and search (`load_tools`)**: all remaining offered tools appear in a compact directory in the system prefix (capped at 2,000 tokens with automatic 3-level degradation). Calling `load_tools({ query, limit })` runs an in-memory BM25 keyword search across tool IDs, titles, descriptions, and parameter schemas (supporting English identifier splitting and CJK) and returns matching summaries in `matches` without activating them. Calling `load_tools({ ids })` activates exact tool IDs, unique short names, or small sources (`<= 10` tools) directly into native `tools`; large sources (`> 10` tools) return a listing so the model can pick only the tools it needs.

Dynamically revealed tools stay active for the rest of the conversation (including across summaries and retries), are bounded by both `maxLoadedTools` (default `40`) and a 30% schema token cap with LRU eviction (reported honestly via `overflowTools` and `note` when limits are reached), and reset to a clean state when a session is forked.

## Steps

### 1. Bind domain tools to a Skill

Add a `tools` array (up to 50 patterns, same glob syntax as `toolsets.actions`) to a directory `SKILL.md` frontmatter:

```markdown
---
name: k8s-ops
description: Inspect and troubleshoot Kubernetes clusters, pods, and deployments.
tools:
  - 'k8s:*'
  - 'catalog:get-catalog-entity'
---

1. Check pod status and recent restarts before proposing any change.
2. Read logs and events to identify the root cause.
```

For Backstage Catalog `AiResource` skills (which fetch `SKILL.md` lazily), declare `spec.tools` on the entity YAML so AI Chat can display the tool count before the skill is loaded:

```yaml
apiVersion: backstage.io/v1alpha1
kind: AiResource
metadata:
  name: k8s-ops
spec:
  type: skill
  description: Inspect and troubleshoot Kubernetes clusters, pods, and deployments.
  tools:
    - 'k8s:*'
    - 'catalog:get-catalog-entity'
```

If a Skill's `tools` patterns match more than `maxLoadedTools` tools, `load_skill` returns the matched IDs in `overflowTools` instead of loading all of them at once, letting the model pick the needed tools via `load_tools`.

### 2. Optional: Pin high-frequency tools or add hints

With `alwaysLoad` omitted, all non-built-in tools start in the directory (zero configuration). On smaller installations without skills, pinning a handful of frequently used read-only tools avoids an extra `load_tools` step on the first turn:

```yaml
aiChat:
  toolLoading:
    alwaysLoad:
      - 'catalog:get-catalog-entity'
      - 'ai-chat:knowledge.search'
      - 'ai-chat:knowledge.read_section'
      - 'temporal:list-workflows'
      - 'temporal:get-workflow'
    hints:
      acme: 'Internal deployment platform: re-run or roll back deployments'
      'acme:op_17': 'Restart a service in the target environment'
    maxLoadedTools: 40
```

- `alwaysLoad` patterns and `hints` keys that match no known tool log a startup/discovery warning once per process (checked before toolset and permission filtering; unavailable MCP servers are skipped).
- Per-model overrides in `aiChat.llm.toolLoading` or `aiChat.models.<id>.toolLoading` replace global `alwaysLoad` completely (they are not merged).

### 3. Escape hatch: send all tools natively (0.5.0 behavior)

To disable the on-demand directory globally or for a specific model, set `alwaysLoad: ['*']`:

```yaml
aiChat:
  toolLoading:
    alwaysLoad: ['*']
```

Or for one model only:

```yaml
aiChat:
  models:
    small-model:
      model: small-chat
      baseUrl: https://llm.example.com/v1
      toolLoading:
        alwaysLoad: ['*']
```

Setting `aiChat.policy.load_tools: deny` also falls back to sending all offered tools natively so tools never become unreachable. Setting `aiChat.policy.load_tools: ask` is ignored with a startup warning because `load_tools` is a read-only discovery tool.

### 4. Optional: Customize the directory header and notice

Use `aiChat.prompts.toolDirectoryUsage` (1–4000 characters) and `aiChat.prompts.toolDirectoryNotice` (`true`, custom string, or `false`) to adjust or disable the directory header text. See [Built-in Prompts Reference](../reference/built-in-prompts.md).

## Result

- In the **Toolsets** panel, a summary line shows how many tools are loaded on demand (`N tools. The assistant loads a tool only when it needs it.`) and updates automatically when you toggle toolsets or switch models.
- In the conversation timeline, `load_tools` appears as a standard built-in tool row (`Loaded 2 tools: Create issue, List issues`, `Listed tools of k8s`, or `Searched tools (3 matches)`), and `load_skill` displays `(+N tools)` when it activates bound tools.
- Approval cards, write quotas, audit logs, custom tool result components, and **What the model saw** work unchanged.

---

Previous: [19 — Delegate Work to a Code Agent](19-delegate-work.md) | Back to [User Guide](README.md)
